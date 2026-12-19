import mongoose from 'mongoose';
import Attendance from '../models/Attendance.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import Team from '../models/Team.js';
import Employee from '../models/Employee.js';
import Manager from '../models/Manager.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import { createNotification } from './notificationController.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Configure storage for attendance photos
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, '..', 'uploads', 'attendance');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, `${req.user.id}-${Date.now()}${path.extname(file.originalname)}`);
    }
});

export const upload = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: (req, file, cb) => {
        const filetypes = /jpeg|jpg|png|webp/;
        const mimetype = filetypes.test(file.mimetype);
        const extname = filetypes.test(path.extname(file.originalname).toLowerCase());

        if (mimetype && extname) {
            return cb(null, true);
        }
        cb(new Error('Only images (jpeg, jpg, png, webp) are allowed!'));
    }
});

/**
 * @desc    Clock In
 * @route   POST /api/attendance/clock-in
 * @access  Private (Employee)
 */
export const clockIn = async (req, res) => {
    try {
        console.log('Clock-in attempt by user:', req.user?.id);
        console.log('Request body:', req.body);
        console.log('Request file:', req.file);

        const { location } = req.body;
        const employeeId = req.params.employeeId || req.user.id;
        if (employeeId.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'You can only clock in for your own account.' });
        }
        const today = new Date().toISOString().split('T')[0];

        // Check if there is an active (not clocked out) session FOR TODAY
        const activeAttendance = await Attendance.findOne({
            employeeId,
            date: today,
            clockOutTime: { $exists: false }
        });

        if (activeAttendance) {
            console.log('User already had active session for today. Returning existing session.');
            return res.status(200).json({
                success: true,
                message: 'You are already clocked in',
                data: activeAttendance
            });
        }

        let parsedLocation = null;
        if (location) {
            try {
                parsedLocation = typeof location === 'string' ? JSON.parse(location) : location;
            } catch (parseError) {
                console.error('Location Parse Error:', parseError);
                // If it's not JSON, maybe it's already an object or just a string
                parsedLocation = { address: location };
            }
        }

        const photoUrl = req.file ? `/uploads/attendance/${req.file.filename}` : null;

        const attendance = await Attendance.create({
            employeeId,
            clockInTime: new Date(),
            location: parsedLocation,
            photoUrl,
            date: today,
            status: 'Present'
        });

        // Send notification to manager
        try {
            console.log('Searching team for employee:', employeeId);
            const team = await Team.findOne({ employeeIds: new mongoose.Types.ObjectId(employeeId) }).populate('managerId');
            console.log('Team lookup result:', team ? `Found team ${team.name}, manager ${team.managerId?.name} ` : 'No team found');

            if (team && team.managerId) {
                const employee = await Employee.findById(employeeId).select('name');
                const empName = employee ? employee.name : 'An employee';
                console.log('Sending clock-in notification for:', empName);

                const attendanceNotification = await createNotification({
                    userId: team.managerId._id,
                    userType: 'Manager',
                    title: 'Employee Clocked In',
                    message: `${empName} has clocked in at ${new Date(attendance.clockInTime).toLocaleTimeString()} `,
                    type: NOTIFICATION_TYPES.ATTENDANCE,
                    relatedId: attendance._id
                });
                console.log('Clock-in notification created successfully via Team:', attendanceNotification);
            } else {
                console.log('No manager found via team, searching direct assignments...');
                const directManager = await Manager.findOne({ employees: new mongoose.Types.ObjectId(employeeId) });

                if (directManager) {
                    const employee = await Employee.findById(employeeId).select('name');
                    const empName = employee ? employee.name : 'An employee';

                    const directNotification = await createNotification({
                        userId: directManager._id,
                        userType: 'Manager',
                        title: 'Employee Clocked In',
                        message: `${empName} has clocked in at ${new Date(attendance.clockInTime).toLocaleTimeString()}`,
                        type: NOTIFICATION_TYPES.ATTENDANCE,
                        relatedId: attendance._id
                    });
                    console.log('Clock-in notification created successfully via Direct Assignment:', directNotification);
                } else {
                    console.log('Notification NOT sent: No team or direct manager found');
                }
            }
        } catch (notifError) {
            console.error('Clock-in Notification Error:', notifError);
        }

        res.status(201).json({
            success: true,
            message: 'Clocked in successfully',
            data: attendance
        });
    } catch (error) {
        console.error('Clock In ERROR:', error);
        res.status(500).json({
            success: false,
            message: error.message || 'Server error during clock-in'
        });
    }
};

/**
 * @desc    Clock Out
 * @route   PUT /api/attendance/clock-out
 * @access  Private (Employee)
 */
export const clockOut = async (req, res) => {
    try {
        const { location } = req.body;
        const employeeId = req.params.employeeId || req.user.id;
        if (employeeId.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'You can only clock out for your own account.' });
        }

        // Find the most recent active session
        const attendance = await Attendance.findOne({
            employeeId,
            clockOutTime: { $exists: false }
        }).sort({ clockInTime: -1 });

        if (!attendance) {
            return res.status(404).json({
                success: false,
                message: 'No active clock-in session found. Please clock in first.'
            });
        }

        let parsedLocation = null;
        if (location) {
            try {
                parsedLocation = typeof location === 'string' ? JSON.parse(location) : location;
            } catch (parseError) {
                console.error('Checkout Location Parse Error:', parseError);
                parsedLocation = { address: location };
            }
        }

        const checkoutPhoto = req.file ? `/uploads/attendance/${req.file.filename}` : null;

        attendance.clockOutTime = new Date();
        attendance.checkoutPhoto = checkoutPhoto;
        attendance.checkoutLocation = parsedLocation;
        await attendance.save();

        // Send notification to manager
        try {
            console.log('Searching team for employee clock-out:', employeeId);
            const team = await Team.findOne({ employeeIds: new mongoose.Types.ObjectId(employeeId) }).populate('managerId');

            if (team && team.managerId) {
                const employee = await Employee.findById(employeeId).select('name');
                const empName = employee ? employee.name : 'An employee';
                const clockoutNotification = await createNotification({
                    userId: team.managerId._id,
                    userType: 'Manager',
                    title: 'Employee Clocked Out',
                    message: `${empName} has clocked out at ${new Date(attendance.clockOutTime).toLocaleTimeString()}`,
                    type: NOTIFICATION_TYPES.ATTENDANCE,
                    relatedId: attendance._id
                });
                console.log('Clock-out notification sent via Team for:', empName, clockoutNotification);
            } else {
                console.log('No manager found via team for checkout, searching direct assignments...');
                const directManager = await Manager.findOne({ employees: new mongoose.Types.ObjectId(employeeId) });

                if (directManager) {
                    const employee = await Employee.findById(employeeId).select('name');
                    const empName = employee ? employee.name : 'An employee';

                    const directClockoutNotification = await createNotification({
                        userId: directManager._id,
                        userType: 'Manager',
                        title: 'Employee Clocked Out',
                        message: `${empName} has clocked out at ${new Date(attendance.clockOutTime).toLocaleTimeString()}`,
                        type: NOTIFICATION_TYPES.ATTENDANCE,
                        relatedId: attendance._id
                    });
                    console.log('Clock-out notification sent via Direct Assignment for:', empName, directClockoutNotification);
                }
            }
        } catch (notifError) {
            console.error('Checkout Notification Error:', notifError);
        }

        res.status(200).json({
            success: true,
            message: 'Clocked out successfully',
            data: attendance
        });
    } catch (error) {
        console.error('Clock Out Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error during clock-out'
        });
    }
};

/**
 * @desc    Get Today's Attendance Status
 * @route   GET /api/attendance/today
 * @access  Private (Employee)
 */
export const getTodayStatus = async (req, res) => {
    try {
        const employeeId = req.params.employeeId || req.user.id;

        if (req.user.role === 'employee' && employeeId.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'You can only view your own attendance.' });
        }
        if (req.user.role !== 'employee' && req.user.role !== 'manager' && req.user.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Access denied.' });
        }
        if (req.user.role === 'manager') {
            const manager = await Manager.findById(req.user._id).select('employees');
            const isAssigned = manager?.employees.some(id => id.toString() === employeeId.toString());
            const isOnTeam = await Team.exists({ managerId: req.user._id, employeeIds: employeeId });
            if (!isAssigned && !isOnTeam) {
                return res.status(403).json({ success: false, message: 'You can only view attendance for your team.' });
            }
        }

        // Get all sessions for today
        const today = new Date().toISOString().split('T')[0];
        const attendance = await Attendance.find({ employeeId, date: today }).sort({ clockInTime: 1 });

        res.status(200).json({
            success: true,
            count: attendance.length,
            data: attendance
        });
    } catch (error) {
        console.error('Get Today Status Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error fetching today status'
        });
    }
};

/**
 * @desc    Get Employee Attendance History (For Manager)
 * @route   GET /api/attendance/history/:employeeId
 * @query   month (optional) - YYYY-MM format for monthly data
 * @query   date  (optional) - YYYY-MM-DD format for a specific day
 * @access  Private (Manager/Admin)
 */
export const getEmployeeHistory = async (req, res) => {
    try {
        const { employeeId } = req.params;
        const { month, date } = req.query;

        if (req.user.role === 'employee' && employeeId.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'You can only view your own attendance.' });
        }
        if (!['employee', 'manager', 'admin'].includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Access denied.' });
        }
        if (req.user.role === 'manager') {
            const manager = await Manager.findById(req.user._id).select('employees');
            const isAssigned = manager?.employees.some(id => id.toString() === employeeId.toString());
            const isOnTeam = await Team.exists({ managerId: req.user._id, employeeIds: employeeId });
            if (!isAssigned && !isOnTeam) {
                return res.status(403).json({ success: false, message: 'You can only view attendance for your team.' });
            }
        }

        let query = { employeeId };

        if (month) {
            // month format: "YYYY-MM" → get all records for that month
            query.date = { $gte: `${month}-01`, $lte: `${month}-31` };
        } else if (date) {
            // date format: "YYYY-MM-DD" → get records for that specific day
            query.date = date;
        }

        let historyRecords;

        if (!month && !date) {
            // Default: return last 7 days for backward compatibility
            const allHistory = await Attendance.find(query).sort({ date: -1, clockInTime: -1 });
            const now = new Date();
            historyRecords = allHistory.filter(record => {
                const clockInTime = new Date(record.clockInTime);
                const diffInHours = (now - clockInTime) / (1000 * 60 * 60);
                return diffInHours <= 168;
            });
        } else {
            historyRecords = await Attendance.find(query).sort({ date: -1, clockInTime: -1 });
        }

        const refinedHistory = historyRecords.map(record =>
            record.toObject ? record.toObject() : record
        );

        res.status(200).json({
            success: true,
            count: refinedHistory.length,
            data: refinedHistory
        });
    } catch (error) {
        console.error('Get History Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error fetching history'
        });
    }
};

/**
 * @desc    Get Today's Summary (For Manager/Admin)
 * @route   GET /api/attendance/reports/summary-today
 * @access  Private (Manager/Admin)
 */
export const getTodaySummary = async (req, res) => {
    try {
        if (!['manager', 'admin'].includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Admin or manager access required.' });
        }
        const today = new Date().toISOString().split('T')[0];

        let employeeFilter = {};
        if (req.user.role === 'manager') {
            const manager = await Manager.findById(req.user._id).select('employees');
            const teams = await Team.find({ managerId: req.user._id }).select('employeeIds');
            const employeeIds = new Set([...(manager?.employees || []).map(id => id.toString())]);
            teams.forEach(team => team.employeeIds.forEach(id => employeeIds.add(id.toString())));
            employeeFilter = { employeeId: { $in: [...employeeIds] } };
        }

        // Find all sessions for today
        const sessions = await Attendance.find({ date: today, ...employeeFilter })
            .populate('employeeId', 'name designation')
            .sort({ clockInTime: -1 });

        const summary = {
            totalSessions: sessions.length,
            currentlyClockedIn: sessions.filter(s => !s.clockOutTime).length,
            data: sessions
        };

        res.status(200).json({
            success: true,
            data: summary
        });
    } catch (error) {
        console.error('Get Today Summary Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error fetching daily summary'
        });
    }
};
