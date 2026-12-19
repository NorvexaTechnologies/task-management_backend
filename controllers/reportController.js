import Task from '../models/Task.js';
import Project from '../models/Project.js';
import Attendance from '../models/Attendance.js';
import Employee from '../models/Employee.js';
import AppError from '../utils/AppError.js';
import catchAsync from '../utils/catchAsync.js';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Helper to fetch report data
 */
const fetchReportData = async (employeeId, type, date) => {
    const employee = await Employee.findById(employeeId).select('name email designation contactNumber');
    if (!employee) throw new AppError('Employee not found.', 404);

    let reportData = { employee, type, date };

    if (type === 'daily') {
        const dayStart = new Date(date);
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(date);
        dayEnd.setHours(23, 59, 59, 999);

        // Change findOne to find to get ALL sessions for the day
        const [attendances, tasks] = await Promise.all([
            Attendance.find({ employeeId, date }).sort({ clockInTime: 1 }),
            Task.find({
                assignedEmployee: employeeId,
                $or: [
                    { updatedAt: { $gte: dayStart, $lte: dayEnd } },
                    { status: { $in: ['Pending', 'In Progress'] } }
                ]
            }).populate('project', 'projectName')
        ]);

        const projectMap = {};
        tasks.forEach(task => {
            if (task.project) {
                const projectId = task.project._id.toString();
                if (!projectMap[projectId]) {
                    projectMap[projectId] = { projectName: task.project.projectName, tasks: [] };
                }
                projectMap[projectId].tasks.push({
                    taskName: task.taskName,
                    status: task.status,
                    progress: task.status === 'Completed' ? 100 : (task.pendingApproval ? 90 : 50)
                });
            }
        });

        // Consolidate multiple attendance sessions
        let totalHours = 0;
        let firstIn = null;
        let lastOut = null;
        let status = 'Absent';

        if (attendances.length > 0) {
            status = attendances[0].status || 'Present';
            firstIn = attendances[0].clockInTime;

            attendances.forEach(att => {
                if (att.clockInTime && att.clockOutTime) {
                    totalHours += (new Date(att.clockOutTime) - new Date(att.clockInTime)) / (1000 * 60 * 60);
                }
                // Update lastOut with the latest available clockOutTime
                if (att.clockOutTime) {
                    if (!lastOut || new Date(att.clockOutTime) > new Date(lastOut)) {
                        lastOut = att.clockOutTime;
                    }
                }
            });
        }

        reportData.attendance = {
            sessions: attendances,
            summary: {
                count: attendances.length,
                firstIn,
                lastOut,
                totalHours: totalHours.toFixed(2),
                status
            }
        };
        reportData.tasks = tasks.map(t => ({
            id: t._id,
            taskName: t.taskName,
            status: t.status,
            project: t.project ? t.project.projectName : 'No Project'
        }));
        reportData.projects = Object.values(projectMap);
    } else {
        const [year, month] = date.split('-').map(Number);
        const monthStart = new Date(year, month - 1, 1);
        const monthEnd = new Date(year, month, 0, 23, 59, 59, 999);

        const [attendances, tasks] = await Promise.all([
            Attendance.find({
                employeeId,
                date: { $gte: `${date}-01`, $lte: `${date}-31` }
            }),
            Task.find({
                assignedEmployee: employeeId,
                $or: [
                    { updatedAt: { $gte: monthStart, $lte: monthEnd } },
                    { status: { $in: ['Pending', 'In Progress', 'Rejected'] } }
                ]
            }).populate('project', 'projectName')
        ]);

        let totalHours = 0;
        const uniqueWorkingDays = new Set();

        attendances.forEach(att => {
            if (att.date) uniqueWorkingDays.add(att.date);
            if (att.clockInTime && att.clockOutTime) {
                totalHours += (new Date(att.clockOutTime) - new Date(att.clockInTime)) / (1000 * 60 * 60);
            }
        });

        const projectIds = [...new Set(tasks.map(t => t.project?._id?.toString()).filter(Boolean))];

        reportData.tasks = tasks.map(t => ({
            id: t._id,
            taskName: t.taskName,
            status: t.status,
            project: t.project ? t.project.projectName : 'No Project',
            updatedAt: t.updatedAt
        }));

        reportData.attendances = attendances;
        reportData.summary = {
            totalTasks: tasks.length,
            completedTasks: tasks.filter(t => t.status === 'Completed').length,
            rejectedTasks: tasks.filter(t => t.status === 'Rejected').length,
            totalProjects: projectIds.length,
            totalWorkingDays: uniqueWorkingDays.size, // Fixed: count unique days
            totalHoursWorked: totalHours.toFixed(2),
            attendanceSummary: {
                present: attendances.filter(a => a.status === 'Present').length,
                absent: attendances.filter(a => a.status === 'Absent').length,
                onLeave: attendances.filter(a => a.status === 'On Leave').length
            }
        };
    }
    return reportData;
};

/**
 * Fetch employee report data with filters
 * GET /api/admin/reports/employee
 */
export const getEmployeeReport = catchAsync(async (req, res, next) => {
    const { employeeId, type, date } = req.query;

    if (!employeeId || !type || !date) {
        return next(new AppError('Missing params', 400));
    }

    const data = await fetchReportData(employeeId, type, date);
    res.status(200).json({ success: true, data });
});

// ========== PDF Generation ==========

const MARGIN = 40;

const C = {
    primary: '#7C3AED',
    primaryLight: '#EDE9FE',
    dark: '#1A202C',
    medium: '#4A5568',
    light: '#A0AEC0',
    border: '#E2E8F0',
    white: '#FFFFFF',
    green: '#16A34A',
    red: '#DC2626',
    amber: '#D97706',
    blue: '#2563EB',
    rowAlt: '#FAFBFC',
    headerBg: '#F1F5F9',
    rowBorder: '#EDF2F7',
};

/** Check if a new page is needed and add one if so. Returns the Y position. */
function ensureSpace(doc, y, needed) {
    if (y + needed > doc.page.height - 50) {
        doc.addPage();
        return 50;
    }
    return y;
}

/** Draw a filled rectangle (no radius) */
function fillRect(doc, x, y, w, h, color) {
    doc.save().rect(x, y, w, h).fill(color).restore();
}

/** Draw a rounded filled rectangle */
function fillRoundedRect(doc, x, y, w, h, r, color) {
    doc.save().roundedRect(x, y, w, h, r).fill(color).restore();
}

/** Draw a horizontal line */
function hLine(doc, x1, x2, y, color, width) {
    doc.save().moveTo(x1, y).lineTo(x2, y).strokeColor(color || C.border).lineWidth(width || 0.8).stroke().restore();
}

/**
 * Safe text writer — resets doc.y after every call to prevent
 * PDFKit from auto-creating extra blank pages.
 */
function writeText(doc, text, x, y, opts = {}) {
    doc.text(text, x, y, { lineBreak: false, ...opts });
    doc.y = MARGIN;
}

/** Draw section heading with purple accent bar */
function sectionHeading(doc, text, y) {
    fillRect(doc, MARGIN, y, 4, 18, C.primary);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(C.dark);
    writeText(doc, text, MARGIN + 14, y + 2);
    return y + 30;
}

/** Draw a professional table */
function drawTable(doc, headers, rows, startY, colWidths) {
    const tableLeft = MARGIN;
    const tableWidth = colWidths.reduce((a, b) => a + b, 0);
    const headerH = 28;
    const rowH = 26;
    const cellPad = 8;
    let y = startY;

    const renderHeader = (yPos) => {
        fillRect(doc, tableLeft, yPos, tableWidth, headerH, C.headerBg);
        hLine(doc, tableLeft, tableLeft + tableWidth, yPos + headerH, C.border, 0.5);
        let cx = tableLeft;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.light);
        headers.forEach((h, i) => {
            writeText(doc, h.toUpperCase(), cx + cellPad, yPos + 9, {
                width: colWidths[i] - cellPad * 2,
                ellipsis: true,
            });
            cx += colWidths[i];
        });
        return yPos + headerH;
    };

    y = ensureSpace(doc, y, headerH + rowH);
    y = renderHeader(y);

    rows.forEach((row, idx) => {
        y = ensureSpace(doc, y, rowH);
        if (y < 55) y = renderHeader(y);

        if (idx % 2 === 1) {
            fillRect(doc, tableLeft, y, tableWidth, rowH, C.rowAlt);
        }

        let cx = tableLeft;
        doc.font('Helvetica').fontSize(9.5).fillColor(C.medium);
        row.forEach((cell, i) => {
            const val = cell != null ? String(cell) : 'N/A';
            writeText(doc, val, cx + cellPad, y + 7, {
                width: colWidths[i] - cellPad * 2,
                ellipsis: true,
            });
            cx += colWidths[i];
        });

        hLine(doc, tableLeft, tableLeft + tableWidth, y + rowH, C.rowBorder, 0.3);
        y += rowH;
    });

    return y + 8;
}

/** Draw a stat card box */
function statCard(doc, x, y, w, h, label, value, accentColor) {
    fillRoundedRect(doc, x, y, w, h, 5, C.white);
    doc.save().roundedRect(x, y, w, h, 5).strokeColor(C.border).lineWidth(0.5).stroke().restore();
    fillRect(doc, x + 1, y + 6, 3, h - 12, accentColor);

    doc.font('Helvetica').fontSize(8.5).fillColor(C.light);
    writeText(doc, label, x + 12, y + 10, { width: w - 20 });

    doc.font('Helvetica-Bold').fontSize(16).fillColor(C.dark);
    writeText(doc, String(value), x + 12, y + 26, { width: w - 20 });
}

/**
 * Build PDF into a buffer, then send as a complete atomic response.
 * No streaming — fixes both extra pages and download blocking.
 */
/**
 * Build PDF, save to disk, then return a download link.
 */
function generatePDF(data, res, req) {
    const reportsDir = 'uploads/reports';
    if (!fs.existsSync(reportsDir)) {
        fs.mkdirSync(reportsDir, { recursive: true });
    }

    const safeName = data.employee.name.replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `${safeName}_Report_${data.date}_${Date.now()}.pdf`;
    const filePath = path.join(reportsDir, fileName);

    const doc = new PDFDocument({
        size: 'A4',
        margins: { top: MARGIN, bottom: 0, left: MARGIN, right: MARGIN },
        info: {
            Title: `Employee Report - ${data.employee.name}`,
            Author: 'Task Flow',
        },
    });

    // Pipe PDF to file
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    stream.on('finish', () => {
        const protocol = req.protocol;
        const host = req.get('host');
        const downloadUrl = `${protocol}://${host}/uploads/reports/${fileName}`;

        res.status(200).json({
            success: true,
            message: 'PDF generated successfully',
            downloadUrl
        });
    });

    stream.on('error', (err) => {
        console.error('[PDF] Write error:', err);
        if (!res.headersSent) {
            res.status(500).json({ success: false, error: 'PDF generation failed' });
        }
    });

    try {
        const PW = doc.page.width;
        const CW = PW - MARGIN * 2;
        let y = MARGIN;

        // ===== TOP ACCENT BAR =====
        fillRect(doc, 0, 0, PW, 5, C.primary);

        // ===== HEADER =====
        y = 20;
        doc.font('Helvetica-Bold').fontSize(18).fillColor(C.primary);
        writeText(doc, 'TASK FLOW', MARGIN, y);

        doc.font('Helvetica').fontSize(8.5).fillColor(C.light);
        writeText(doc, 'Employee Performance Report', MARGIN, y + 22);

        const badge = data.type === 'daily' ? 'DAILY REPORT' : 'MONTHLY REPORT';
        const bw = 100;
        fillRoundedRect(doc, PW - MARGIN - bw, y + 2, bw, 22, 11, C.primaryLight);
        doc.font('Helvetica-Bold').fontSize(8).fillColor(C.primary);
        writeText(doc, badge, PW - MARGIN - bw, y + 9, { width: bw, align: 'center' });

        y = 56;
        hLine(doc, MARGIN, PW - MARGIN, y, C.border, 0.8);
        y += 14;

        // ===== EMPLOYEE INFO =====
        doc.font('Helvetica-Bold').fontSize(14).fillColor(C.dark);
        writeText(doc, data.employee.name, MARGIN, y);
        y += 20;

        doc.font('Helvetica').fontSize(9.5).fillColor(C.medium);
        if (data.employee.designation) {
            writeText(doc, `Designation:  ${data.employee.designation}`, MARGIN, y);
            y += 15;
        }
        if (data.employee.email) {
            writeText(doc, `Email:  ${data.employee.email}`, MARGIN, y);
            y += 15;
        }

        const formattedDate = data.type === 'daily'
            ? new Date(data.date).toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
            : new Date(data.date + '-01').toLocaleDateString('en-IN', { year: 'numeric', month: 'long' });
        writeText(doc, `Report Period:  ${formattedDate}`, MARGIN, y);
        y += 20;

        hLine(doc, MARGIN, PW - MARGIN, y, C.border, 0.8);
        y += 18;

        // ===== DAILY REPORT =====
        if (data.type === 'daily') {

            y = sectionHeading(doc, 'Attendance Details', y);

            if (data.attendance && (data.attendance.summary || data.attendance.clockInTime)) {
                const summary = data.attendance.summary;
                const sessions = data.attendance.sessions || [];

                if (summary) {
                    const firstIn = summary.firstIn
                        ? new Date(summary.firstIn).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                        : 'N/A';
                    const lastOut = summary.lastOut
                        ? new Date(summary.lastOut).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                        : 'N/A';
                    const totalHours = summary.totalHours || '0.00';

                    const attRows = [
                        ['First Clock In', firstIn],
                        ['Last Clock Out', lastOut],
                        ['Total Hours', `${totalHours} hrs`],
                        ['Status', summary.status || 'Present'],
                        ['Total Sessions', String(summary.count || 1)]
                    ];

                    y = drawTable(doc, ['Attendance Summary', 'Value'], attRows, y, [Math.round(CW * 0.45), Math.round(CW * 0.55)]);

                    if (sessions.length > 1) {
                        y = ensureSpace(doc, y, 40);
                        doc.font('Helvetica-Bold').fontSize(10).fillColor(C.dark);
                        writeText(doc, 'Session Breakdown', MARGIN + 14, y);
                        y += 20;

                        const breakdownRows = sessions.map((s, i) => {
                            const cin = s.clockInTime ? new Date(s.clockInTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '-';
                            const cout = s.clockOutTime ? new Date(s.clockOutTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Active';
                            let dur = '-';
                            if (s.clockInTime && s.clockOutTime) {
                                dur = ((new Date(s.clockOutTime) - new Date(s.clockInTime)) / (1000 * 60 * 60)).toFixed(2) + 'h';
                            }
                            return [`Session ${i + 1}`, cin, cout, dur];
                        });

                        y = drawTable(doc, ['ID', 'In', 'Out', 'Hours'], breakdownRows, y, [Math.round(CW * 0.2), Math.round(CW * 0.28), Math.round(CW * 0.28), Math.round(CW * 0.24)]);
                    }
                } else {
                    // Fallback for old data structure if any
                    const clockIn = data.attendance.clockInTime
                        ? new Date(data.attendance.clockInTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                        : 'N/A';
                    const clockOut = data.attendance.clockOutTime
                        ? new Date(data.attendance.clockOutTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                        : 'N/A';
                    const location = data.attendance.location?.address || 'N/A';

                    const attRows = [
                        ['Clock In', clockIn],
                        ['Clock Out', clockOut],
                        ['Location', location],
                    ];
                    if (data.attendance.status) attRows.push(['Status', data.attendance.status]);

                    y = drawTable(doc, ['Detail', 'Value'], attRows, y, [Math.round(CW * 0.38), Math.round(CW * 0.62)]);
                }
            } else {
                doc.font('Helvetica').fontSize(9.5).fillColor(C.light);
                writeText(doc, 'No attendance record found for this day.', MARGIN + 14, y);
                y += 22;
            }

            y += 8;

            y = ensureSpace(doc, y, 80);
            y = sectionHeading(doc, 'Task Status', y);

            if (data.tasks && data.tasks.length > 0) {
                const c1 = Math.round(CW * 0.42);
                const c2 = Math.round(CW * 0.34);
                const c3 = CW - c1 - c2;
                y = drawTable(doc, ['Task Name', 'Project', 'Status'], data.tasks.map(t => [t.taskName, t.project, t.status]), y, [c1, c2, c3]);
            } else {
                doc.font('Helvetica').fontSize(9.5).fillColor(C.light);
                writeText(doc, 'No tasks found for this day.', MARGIN + 14, y);
                y += 22;
            }

            y += 8;

            if (data.projects && data.projects.length > 0) {
                y = ensureSpace(doc, y, 80);
                y = sectionHeading(doc, 'Project Progress', y);

                data.projects.forEach(project => {
                    y = ensureSpace(doc, y, 50);
                    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(C.dark);
                    writeText(doc, project.projectName, MARGIN + 14, y);
                    y += 16;

                    project.tasks.forEach(task => {
                        y = ensureSpace(doc, y, 30);
                        doc.font('Helvetica').fontSize(8.5).fillColor(C.medium);
                        writeText(doc, `${task.taskName}`, MARGIN + 20, y);
                        writeText(doc, `${task.progress}%`, MARGIN + CW - 40, y, { width: 40, align: 'right' });
                        y += 13;

                        const barW = CW - 40;
                        fillRoundedRect(doc, MARGIN + 20, y, barW, 7, 3, '#EDF2F7');
                        if (task.progress > 0) {
                            const fill = Math.min((task.progress / 100) * barW, barW);
                            fillRoundedRect(doc, MARGIN + 20, y, fill, 7, 3, C.primary);
                        }
                        y += 16;
                    });
                    y += 6;
                });
            }

        } else {
            // ===== MONTHLY REPORT =====

            y = sectionHeading(doc, 'Monthly Summary', y);

            const summary = data.summary || {};
            const att = summary.attendanceSummary || {};

            const cardGap = 12;
            const cardW = Math.floor((CW - cardGap * 2) / 3);
            const cardH = 48;

            y = ensureSpace(doc, y, cardH + 10);
            statCard(doc, MARGIN, y, cardW, cardH, 'Total Tasks', summary.totalTasks || 0, C.blue);
            statCard(doc, MARGIN + cardW + cardGap, y, cardW, cardH, 'Completed', summary.completedTasks || 0, C.green);
            statCard(doc, MARGIN + (cardW + cardGap) * 2, y, cardW, cardH, 'Rejected', summary.rejectedTasks || 0, C.red);
            y += cardH + cardGap;

            y = ensureSpace(doc, y, cardH + 10);
            statCard(doc, MARGIN, y, cardW, cardH, 'Days Present', att.present || 0, C.green);
            statCard(doc, MARGIN + cardW + cardGap, y, cardW, cardH, 'Days Absent', att.absent || 0, C.red);
            statCard(doc, MARGIN + (cardW + cardGap) * 2, y, cardW, cardH, 'On Leave', att.onLeave || 0, C.amber);
            y += cardH + cardGap;

            y = ensureSpace(doc, y, cardH + 10);
            statCard(doc, MARGIN, y, cardW, cardH, 'Total Hours', `${summary.totalHoursWorked || 0}h`, C.primary);
            statCard(doc, MARGIN + cardW + cardGap, y, cardW, cardH, 'Projects Worked', summary.totalProjects || 0, C.blue);
            statCard(doc, MARGIN + (cardW + cardGap) * 2, y, cardW, cardH, 'Working Days', summary.totalWorkingDays || 0, C.green);
            y += cardH + 20;

            if (data.tasks && data.tasks.length > 0) {
                y = ensureSpace(doc, y, 80);
                y = sectionHeading(doc, 'Task Details', y);

                const c1 = Math.round(CW * 0.15);
                const c2 = Math.round(CW * 0.35);
                const c3 = Math.round(CW * 0.28);
                const c4 = CW - c1 - c2 - c3;

                const taskRows = data.tasks.map(t => {
                    const d = t.updatedAt
                        ? new Date(t.updatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
                        : '-';
                    return [d, t.taskName, t.project, t.status];
                });
                y = drawTable(doc, ['Date', 'Task Name', 'Project', 'Status'], taskRows, y, [c1, c2, c3, c4]);
            } else {
                doc.font('Helvetica').fontSize(9.5).fillColor(C.light);
                writeText(doc, 'No tasks found for this month.', MARGIN + 14, y);
                y += 22;
            }
        }

        // ===== FOOTER =====
        const fy = doc.page.height - 36;
        hLine(doc, MARGIN, PW - MARGIN, fy, C.border, 0.5);

        doc.font('Helvetica').fontSize(7.5).fillColor(C.light);
        writeText(doc, `Generated on ${new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })}`, MARGIN, fy + 6);
        writeText(doc, 'Task Flow Reports', PW - MARGIN - 80, fy + 6, { width: 80, align: 'right' });

    } catch (err) {
        console.error('[PDF] Generation error:', err);
    }

    doc.end();
}

/**
 * Download report in PDF or Excel format
 * GET /api/admin/reports/download
 */
export const downloadReport = catchAsync(async (req, res, next) => {
    const { employeeId, type, date, format } = req.query;
    if (!employeeId || !type || !date || !format) return next(new AppError('Missing params', 400));

    const data = await fetchReportData(employeeId, type, date);

    if (format === 'excel') {
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Report');

        worksheet.columns = [
            { header: 'Employee', key: 'name', width: 20 },
            { header: 'Type', key: 'type', width: 10 },
            { header: 'Date', key: 'date', width: 15 },
            { header: 'Detail', key: 'detail', width: 50 },
            { header: 'Value', key: 'value', width: 20 }
        ];

        worksheet.addRow({ name: data.employee.name, type, date, detail: 'Email', value: data.employee.email });
        worksheet.addRow({});

        if (type === 'daily') {
            worksheet.addRow({ detail: 'Attendance Summary' });
            const summary = data.attendance?.summary;
            if (summary) {
                const clockIn = summary.firstIn ? new Date(summary.firstIn).toLocaleTimeString('en-IN') : 'N/A';
                const clockOut = summary.lastOut ? new Date(summary.lastOut).toLocaleTimeString('en-IN') : 'N/A';
                worksheet.addRow({ detail: 'First Clock In', value: clockIn });
                worksheet.addRow({ detail: 'Last Clock Out', value: clockOut });
                worksheet.addRow({ detail: 'Total Hours', value: `${summary.totalHours} hrs` });
                worksheet.addRow({ detail: 'Status', value: summary.status });

                if (data.attendance.sessions && data.attendance.sessions.length > 1) {
                    worksheet.addRow({});
                    worksheet.addRow({ detail: 'Session Breakdown' });
                    data.attendance.sessions.forEach((s, i) => {
                        const cin = s.clockInTime ? new Date(s.clockInTime).toLocaleTimeString('en-IN') : '-';
                        const cout = s.clockOutTime ? new Date(s.clockOutTime).toLocaleTimeString('en-IN') : 'Active';
                        worksheet.addRow({ detail: `Session ${i + 1}`, value: `${cin} - ${cout}` });
                    });
                }
            } else {
                worksheet.addRow({ detail: 'Clock In', value: data.attendance?.clockInTime || 'N/A' });
                worksheet.addRow({ detail: 'Clock Out', value: data.attendance?.clockOutTime || 'N/A' });
            }
            worksheet.addRow({});
            worksheet.addRow({ detail: 'Tasks' });
            data.tasks.forEach(t => worksheet.addRow({ detail: t.taskName, value: t.status }));
        } else {
            worksheet.addRow({ detail: 'Monthly Summary' });
            worksheet.addRow({ detail: 'Total Tasks', value: data.summary.totalTasks });
            worksheet.addRow({ detail: 'Completed Tasks', value: data.summary.completedTasks });
            worksheet.addRow({ detail: 'Rejected Tasks', value: data.summary.rejectedTasks });
            worksheet.addRow({ detail: 'Projects Worked', value: data.summary.totalProjects });
            worksheet.addRow({ detail: 'Working Days', value: data.summary.totalWorkingDays });
            worksheet.addRow({ detail: 'Total Hours', value: data.summary.totalHoursWorked });
        }

        const safeName = data.employee.name.replace(/[^a-zA-Z0-9]/g, '_');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=${safeName}_Report_${date}.xlsx`);
        await workbook.xlsx.write(res);
        res.end();
    } else {
        generatePDF(data, res, req);
    }
});
