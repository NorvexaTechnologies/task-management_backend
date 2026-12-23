/**
 * Task Controller
 * Handles CRUD operations for tasks
 */

import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import Task from '../models/Task.js';
import Project from '../models/Project.js';
import Employee from '../models/Employee.js';
import Manager from '../models/Manager.js';
import Team from '../models/Team.js';
import { createNotification } from './notificationController.js';
import { getPaginationParams, getPaginationMeta } from '../utils/pagination.js';
import { fileURLToPath } from 'url';
import catchAsync from '../utils/catchAsync.js';
import AppError from '../utils/AppError.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configure storage for task progress photos
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = 'uploads/tasks';
        console.log(`[Multer] Saving file to: ${dir}`);
        if (!fs.existsSync(dir)) {
            console.log(`[Multer] Creating directory: ${dir}`);
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const uniqueName = `task-${req.params.id}-${Date.now()}${path.extname(file.originalname)}`;
        console.log(`[Multer] Generated filename: ${uniqueName}`);
        cb(null, uniqueName);
    }
});

// Export the raw Multer instance - following Attendance pattern
export const uploadTaskPhotos = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
    fileFilter: (req, file, cb) => {
        console.log(`[Multer Filter] Checking file:`, file.originalname, file.mimetype);
        const imageTypes = /jpeg|jpg|png|webp/;
        const audioTypes = /m4a|mp4|aac|webm|wav|mpeg|mp3|ogg/;
        const docTypes = /pdf|doc|docx|xls|xlsx|vnd\.openxmlformats|vnd\.ms-excel|msword/;

        const ext = path.extname(file.originalname).toLowerCase();
        const isImage = imageTypes.test(file.mimetype) || imageTypes.test(ext);
        const isAudio = audioTypes.test(file.mimetype) || audioTypes.test(ext);
        const isDocument = docTypes.test(file.mimetype) || docTypes.test(ext);

        console.log(`[Multer Filter] Is Image: ${isImage}, Is Audio: ${isAudio}, Is Document: ${isDocument}`);

        if (isImage || isAudio || isDocument) {
            console.log(`[Multer Filter] File accepted: ${file.originalname}`);
            return cb(null, true);
        }
        console.log(`[Multer Filter] File rejected: ${file.originalname} - invalid type`);
        cb(new Error('Only images, audio, PDF, Word, and Excel files are allowed!'));
    }
});

// Configure storage for task attachments (photos, PDFs, docs, spreadsheets)
const attachmentStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = 'uploads/tasks';
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const uniqueName = `attachment-${Date.now()}-${Math.round(Math.random() * 1E6)}${path.extname(file.originalname)}`;
        cb(null, uniqueName);
    }
});

export const uploadTaskAttachments = multer({
    storage: attachmentStorage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|webp|gif|pdf|doc|docx|xls|xlsx|vnd\.openxmlformats|vnd\.ms-excel|msword/;
        const extMatch = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimeMatch = allowedTypes.test(file.mimetype);
        if (extMatch || mimeMatch) {
            return cb(null, true);
        }
        cb(new Error('Only images, PDF, Word, and Excel files are allowed!'));
    }
});

/**
 * @desc    Create new task
 * @route   POST /api/tasks
 * @access  Private (Manager only)
 */
export const createTask = catchAsync(async (req, res, next) => {
    // Safety check: Ensure req.user exists (should be set by protectManager middleware)
    if (!req.user || !req.user._id) {
        return next(new AppError('Not authorized. Please login as a Manager.', 401));
    }

    const { projectId } = req.params;
    const { taskName, description, assignedEmployee, deadline, priority, deadlineTime } = req.body;

    // Validate required fields
    if (!taskName || (typeof taskName === 'string' && !taskName.trim())) {
        return next(new AppError('Task name is required', 400));
    }

    if (!assignedEmployee) {
        return next(new AppError('Assigned employee is required', 400));
    }

    if (deadline) {
        const parsedDeadline = new Date(deadline);
        if (Number.isNaN(parsedDeadline.getTime())) {
            return next(new AppError('Invalid task deadline', 400));
        }
        if (parsedDeadline.getTime() <= Date.now()) {
            return next(new AppError('Task deadline must be in the future', 400));
        }
    }

    // Validate ObjectId formats
    if (!mongoose.Types.ObjectId.isValid(assignedEmployee)) {
        return next(new AppError('Invalid employee ID format', 400));
    }

    if (!mongoose.Types.ObjectId.isValid(projectId)) {
        return next(new AppError('Invalid project ID format', 400));
    }

    // Verify project exists and belongs to the manager
    const projectDoc = await Project.findById(projectId);
    if (!projectDoc) {
        return next(new AppError('Project not found', 404));
    }

    // Check if manager owns the project
    if (projectDoc.createdBy.toString() !== req.user._id.toString()) {
        return next(new AppError('Access denied. You can only create tasks for your own projects.', 403));
    }

    // Verify employee exists
    const employee = await Employee.findById(assignedEmployee);
    if (!employee) {
        return next(new AppError('Employee not found', 404));
    }

    // Check if employee is assigned to the project
    const isAssignedToProject = projectDoc.assignedEmployees.some(
        emp => emp.toString() === assignedEmployee
    );
    if (!isAssignedToProject) {
        return next(new AppError('Employee must be assigned to the project first', 400));
    }

    // Process uploaded attachments
    const attachments = [];
    if (req.files && Array.isArray(req.files)) {
        req.files.forEach(file => {
            attachments.push({
                fileName: file.originalname,
                filePath: `/uploads/tasks/${file.filename}`,
                fileType: file.mimetype,
                uploadedAt: new Date()
            });
        });
    }

    // Create task
    const task = await Task.create({
        taskName: String(taskName).trim(),
        description: description ? String(description).trim() : '',
        assignedEmployee,
        deadline: deadline || null,
        priority: priority || 'Medium',
        deadlineTime: deadlineTime || '',
        attachments,
        project: projectId,
        createdBy: req.user._id,
    });

    // Populate for response
    await task.populate('assignedEmployee', 'name email designation');
    await task.populate('project', 'projectName');
    await task.populate('createdBy', 'name email');

    // Create notification for assigned employee
    const taskNotification = await createNotification({
        userId: assignedEmployee,
        userType: 'Employee',
        title: 'New Task Assigned',
        message: `You have been assigned a new task: ${task.taskName}`,
        type: NOTIFICATION_TYPES.TASK_ASSIGNED,
        relatedId: task._id
    });
    console.log("Notification created for Task Assignment:", taskNotification);

    res.status(201).json({
        success: true,
        message: 'Task created successfully',
        task,
    });
});

/**
 * @desc    Get tasks by project
 * @route   GET /api/tasks/project/:projectId
 * @access  Private (Manager - all project tasks, Employee - assigned tasks only)
 */
export const getTasksByProject = catchAsync(async (req, res, next) => {
    const { projectId } = req.params;

    // Verify project exists
    const project = await Project.findById(projectId);
    if (!project) {
        return next(new AppError('Project not found', 404));
    }

    let tasks;

    if (req.user.role === 'manager') {
        // Manager can only see tasks from their own projects
        if (project.createdBy.toString() !== req.user._id.toString()) {
            return next(new AppError('Access denied. You can only view tasks from your own projects.', 403));
        }
        tasks = await Task.find({ project: projectId })
            .populate('assignedEmployee', 'name email designation')
            .populate('project')
            .populate('createdBy', 'name email')
            .sort({ createdAt: -1 });
    } else if (req.user.role === 'employee') {
        // Employee can only see tasks assigned to them
        const isAssigned = project.assignedEmployees.some(
            emp => emp.toString() === req.user._id.toString()
        );
        if (!isAssigned) {
            return next(new AppError('Access denied. You are not assigned to this project.', 403));
        }
        tasks = await Task.find({ project: projectId, assignedEmployee: req.user._id })
            .populate('assignedEmployee', 'name email designation')
            .populate('project')
            .populate('createdBy', 'name email')
            .sort({ createdAt: -1 });
    } else if (req.user.role === 'admin') {
        // Admin can see all tasks in any project
        tasks = await Task.find({ project: projectId })
            .populate('assignedEmployee', 'name email designation')
            .populate('project')
            .populate('createdBy', 'name email')
            .sort({ createdAt: -1 });
    } else {
        return next(new AppError('Access denied.', 403));
    }

    res.status(200).json({
        success: true,
        count: tasks.length,
        tasks,
    });
});

/**
 * @desc    Get single task by ID
 * @route   GET /api/tasks/:id
 * @access  Private (Manager/Employee with appropriate access)
 */
export const getTaskById = catchAsync(async (req, res, next) => {
    const task = await Task.findById(req.params.id)
        .populate('assignedEmployee', 'name email designation')
        .populate('project', 'projectName createdBy assignedEmployees')
        .populate('createdBy', 'name email');

    if (!task) {
        return next(new AppError('Task not found', 404));
    }

    // Role-based access check
    if (req.user.role === 'admin') {
        // Admin can view any task
    } else if (req.user.role === 'manager') {
        // Manager can only view tasks they created
        if (task.createdBy._id.toString() !== req.user._id.toString()) {
            return next(new AppError('Access denied. You can only view tasks you created.', 403));
        }
    } else if (req.user.role === 'employee') {
        // Employee can only view tasks assigned to them
        if (task.assignedEmployee._id.toString() !== req.user._id.toString()) {
            return next(new AppError('Access denied. You can only view tasks assigned to you.', 403));
        }
    } else {
        return next(new AppError('Access denied.', 403));
    }

    res.status(200).json({
        success: true,
        task,
    });
});

/**
 * @desc    Update task
 * @route   PUT /api/tasks/:id
 * @access  Private (Manager - full edit, Employee - status only)
 */
export const updateTask = async (req, res) => {
    try {
        const { taskName, description, assignedEmployee, status, deadline, project, priority, deadlineTime } = req.body;

        const task = await Task.findById(req.params.id);

        if (!task) {
            return res.status(404).json({
                success: false,
                message: 'Task not found',
            });
        }

        if (req.user.role === 'manager') {
            // Manager can only update tasks they created
            if (task.createdBy.toString() !== req.user._id.toString()) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. You can only update tasks you created.',
                });
            }

            // Validate assigned employee if changing
            if (assignedEmployee && assignedEmployee !== task.assignedEmployee.toString()) {
                const projectDoc = await Project.findById(task.project);
                const isAssignedToProject = projectDoc.assignedEmployees.some(
                    emp => emp.toString() === assignedEmployee
                );
                if (!isAssignedToProject) {
                    return res.status(400).json({
                        success: false,
                        message: 'Employee must be assigned to the project first',
                    });
                }
            }

            // Manager can update all fields
            if (taskName) task.taskName = taskName.trim();
            if (description !== undefined) task.description = description?.trim();
            if (assignedEmployee) task.assignedEmployee = assignedEmployee;
            if (status) task.status = status;
            if (deadline !== undefined) task.deadline = deadline;
            if (priority) task.priority = priority;
            if (deadlineTime !== undefined) task.deadlineTime = deadlineTime;
            // Reset deadline warning if deadline or time changed so scheduler can re-notify
            if (deadline !== undefined || deadlineTime !== undefined) {
                task.deadlineWarningSent = false;
            }
            // Note: project change is not allowed after creation

        } else if (req.user.role === 'employee') {
            // Employee can only update tasks assigned to them
            if (task.assignedEmployee.toString() !== req.user._id.toString()) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. You can only update tasks assigned to you.',
                });
            }

            // Employee can only update status
            if (taskName || description !== undefined || assignedEmployee || deadline !== undefined || project) {
                return res.status(403).json({
                    success: false,
                    message: 'Employees can only update task status.',
                });
            }

            if (!status) {
                return res.status(400).json({
                    success: false,
                    message: 'Status is required',
                });
            }

            // Validate status value
            if (!['Pending', 'In Progress', 'Completed', 'Rejected'].includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid status. Must be Pending, In Progress, or Completed.',
                });
            }

            task.status = status;
        } else {
            return res.status(403).json({
                success: false,
                message: 'Access denied.',
            });
        }

        await task.save();

        // If status changed to Completed and the updater is the Employee, notify the Manager
        if (status === 'Completed' && req.user.role === 'employee') {
            const statusNotification = await createNotification({
                userId: task.createdBy,
                userType: 'Manager',
                title: 'Task Completed',
                message: `Employee ${req.user.name} has completed the task: ${task.taskName}`,
                type: NOTIFICATION_TYPES.TASK_COMPLETED,
                relatedId: task._id
            });
            console.log("Notification created for Task Completion:", statusNotification);
        }

        // Populate for response
        await task.populate('assignedEmployee', 'name email designation');
        await task.populate('project', 'projectName');
        await task.populate('createdBy', 'name email');

        res.status(200).json({
            success: true,
            message: 'Task updated successfully',
            task,
        });
    } catch (error) {
        console.error('Update Task Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Delete task
 * @route   DELETE /api/tasks/:id
 * @access  Private (Manager only - own tasks)
 */
export const deleteTask = async (req, res) => {
    try {
        const task = await Task.findById(req.params.id);

        if (!task) {
            return res.status(404).json({
                success: false,
                message: 'Task not found',
            });
        }

        // Only the manager who created the task can delete it
        if (task.createdBy.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                success: false,
                message: 'Access denied. You can only delete tasks you created.',
            });
        }

        await Task.findByIdAndDelete(req.params.id);

        res.status(200).json({
            success: true,
            message: 'Task deleted successfully',
        });
    } catch (error) {
        console.error('Delete Task Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Get all tasks for employee (across all projects)
 * @route   GET /api/tasks/my-tasks
 * @route   GET /api/tasks/employee/:employeeId
 * @access  Private (Employee only or Admin/Manager)
 */
export const getMyTasks = async (req, res) => {
    try {
        const { page, limit, skip } = getPaginationParams(req.query);
        let targetEmployeeId = req.params.employeeId || req.user._id;

        // Validation: Verify targetEmployeeId is a valid ObjectId
        if (!mongoose.Types.ObjectId.isValid(targetEmployeeId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid employee ID format',
            });
        }

        // Authorization checks
        if (req.user.role === 'employee') {
            // Employees can only view their own tasks
            if (targetEmployeeId.toString() !== req.user._id.toString()) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. You can only view your own tasks.',
                });
            }
        } else if (req.user.role === 'manager') {
            const manager = await Manager.findById(req.user._id).select('employees');
            const teams = await Team.find({ managerId: req.user._id }).select('employeeIds');
            const managedEmployeeIds = new Set([
                ...(manager?.employees || []).map(id => id.toString()),
                ...teams.flatMap(team => team.employeeIds.map(id => id.toString())),
            ]);
            if (!managedEmployeeIds.has(targetEmployeeId.toString())) {
                return res.status(403).json({
                    success: false,
                    message: 'Managers can only view tasks for their team.',
                });
            }
        }
        // Admin has full access

        const query = { assignedEmployee: targetEmployeeId };
        const totalCount = await Task.countDocuments(query);
        const tasks = await Task.find(query)
            .populate('assignedEmployee', 'name email designation')
            .populate('project')
            .populate('createdBy', 'name email')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);

        if (tasks.length > 0) {
            console.log('[DEBUG] First task project details:', JSON.stringify(tasks[0].project, null, 2));
        }
        // Calculate task status counts for dashboard view
        const myTasks = tasks.length;
        const completedTasks = tasks.filter(t => t.status === 'Completed').length;
        const inProgressTasks = tasks.filter(t => t.status === 'In Progress').length;
        const pendingTasks = tasks.filter(t => t.status === 'Pending').length;
        const rejectedTasks = tasks.filter(t => t.status === 'Rejected').length;



        res.status(200).json({
            success: true,
            count: tasks.length,
            tasks,
            pagination: getPaginationMeta(page, limit, totalCount),
            stats: {
                total: myTasks,
                completed: completedTasks,
                inProgress: inProgressTasks,
                pending: pendingTasks,
                rejected: rejectedTasks
            }
        });
    } catch (error) {
        console.error('Get My Tasks Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Get all tasks (Admin - all, Manager - team tasks, Employee - own tasks)
 * @route   GET /api/tasks
 * @access  Private
 */
export const getTasks = async (req, res) => {
    try {
        const { page, limit, skip } = getPaginationParams(req.query);
        const { project, priority, status, deadline } = req.query;
        let query = {};

        // Role-based filtering
        if (req.user.role === 'manager') {
            const manager = await Manager.findById(req.user._id);
            const teamMemberIds = manager?.employees || [];
            // Show tasks assigned to team members OR tasks created by the manager
            query = {
                $or: [
                    { createdBy: req.user._id },
                    { assignedEmployee: { $in: teamMemberIds } }
                ]
            };
        } else if (req.user.role === 'employee') {
            query = { assignedEmployee: req.user._id };
        }
        // Admin sees all (empty query initially)

        // Apply additional filters
        if (project && mongoose.Types.ObjectId.isValid(project)) {
            query.project = project;
        }
        if (priority && ['Low', 'Medium', 'High'].includes(priority)) {
            query.priority = priority;
        }
        if (status && ['Pending', 'In Progress', 'Completed', 'Rejected'].includes(status)) {
            query.status = status;
        }
        if (deadline) {
            // Support simple deadline filters: 'overdue', 'today', 'upcoming'
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);

            if (deadline === 'overdue') {
                query.deadline = { $lt: today, $ne: null };
                // Only add status constraint if user hasn't selected a specific status
                if (!status) {
                    query.status = { $ne: 'Completed' };
                }
            } else if (deadline === 'today') {
                query.deadline = { $gte: today, $lt: tomorrow };
            } else if (deadline === 'upcoming') {
                query.deadline = { $gte: tomorrow };
            }
        }

        const totalCount = await Task.countDocuments(query);
        const tasks = await Task.find(query)
            .populate('assignedEmployee', 'name email designation')
            .populate('project')
            .populate('createdBy', 'name email')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);

        if (tasks.length > 0) {
            console.log('[DEBUG] First task project details:', JSON.stringify(tasks[0].project, null, 2));
        }



        res.status(200).json({
            success: true,
            count: tasks.length,
            tasks,
            pagination: getPaginationMeta(page, limit, totalCount),

        });
    } catch (error) {
        console.error('Get Tasks Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Submit task progress update (Employee)
 * @route   POST /api/tasks/:id/progress
 * @access  Private (Employee)
 */
export const updateTaskProgress = async (req, res) => {
    try {
        const task = await Task.findById(req.params.id);
        if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

        if (task.assignedEmployee.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized' });
        }

        console.log(`[TaskUpdate] Request received for task ${req.params.id}`);
        console.log(`[TaskUpdate] Files:`, req.files ? req.files.length : 0);

        if (req.files && Array.isArray(req.files)) {
            req.files.forEach((f, i) => {
                console.log(`[TaskUpdate] File ${i}: name=${f.originalname}, size=${f.size}`);
            });
        }

        console.log(`[TaskUpdate] Notes:`, req.body.notes);

        const photos = [];
        const voiceNotes = [];
        const documents = [];

        if (req.files && Array.isArray(req.files)) {
            req.files.forEach(file => {
                const filePath = `/uploads/tasks/${file.filename}`;
                if (file.mimetype.startsWith('image/')) {
                    photos.push(filePath);
                } else if (file.mimetype.startsWith('audio/')) {
                    voiceNotes.push(filePath);
                } else {
                    // PDF, Word, Excel documents
                    documents.push({
                        fileName: file.originalname,
                        filePath: filePath,
                        fileType: file.mimetype
                    });
                }
            });
        }

        const { notes } = req.body;

        task.progressUpdates.push({
            photos,
            voiceNote: voiceNotes[0] || null,
            voiceNotes,
            documents,
            notes,
            submittedAt: new Date(),
            approvalStatus: 'pending'
        });
        task.status = 'In Progress';
        task.pendingApproval = true;

        await task.save();

        console.log('[TaskUpdate] Task saved successfully with progress update');

        // Notify Manager
        try {
            const progressNotification = await createNotification({
                userId: task.createdBy,
                userType: 'Manager',
                title: 'Task Approval Requested',
                message: `Employee ${req.user.name} has submitted progress for task: ${task.taskName}`,
                type: NOTIFICATION_TYPES.TASK_UPDATED, // Enum-safe value
                relatedId: task._id
            });
            console.log('[TaskUpdate] Notification sent to manager:', progressNotification);
        } catch (notifErr) {
            console.error('[TaskUpdate] Notification failed (non-fatal):', notifErr.message);
        }

        res.status(200).json({ success: true, message: 'Progress submitted for approval', task });
    } catch (error) {
        console.error('Update Progress Error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

/**
 * @desc    Approve or Reject task progress (Manager)
 * @route   PUT /api/tasks/:id/approve
 * @access  Private (Manager)
 */
export const approveTaskProgress = async (req, res) => {
    try {
        const { status, approvalNote } = req.body; // status: 'approved' or 'rejected'
        const task = await Task.findById(req.params.id);
        if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

        if (task.createdBy.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized' });
        }

        const latestUpdate = task.progressUpdates[task.progressUpdates.length - 1];
        if (!latestUpdate) return res.status(400).json({ success: false, message: 'No updates to approve' });

        latestUpdate.approvalStatus = status;
        latestUpdate.approvalNote = approvalNote;
        latestUpdate.approvedAt = new Date();

        if (status === 'approved') {
            task.status = 'Completed';
            task.pendingApproval = false;
        } else {
            task.status = 'Rejected';
            task.pendingApproval = false;
        }

        await task.save();

        // Calculate Project Progress
        const projectTasks = await Task.find({ project: task.project });
        const completedTasks = projectTasks.filter(t => t.status === 'Completed').length;
        const totalTasks = projectTasks.length;
        const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

        await Project.findByIdAndUpdate(task.project, { progress: progressPercentage });

        // Notify Employee
        const approvalNotification = await createNotification({
            userId: task.assignedEmployee,
            userType: 'Employee',
            title: `Task ${status === 'approved' ? 'Approved' : 'Rejected'}`,
            message: `Your update for task "${task.taskName}" has been ${status}. ${approvalNote || ''}`,
            type: NOTIFICATION_TYPES.TASK,
            relatedId: task._id
        });
        console.log("Notification created for Task Approval/Rejection:", approvalNotification);

        res.status(200).json({ success: true, message: `Task ${status} successfully`, task });
    } catch (error) {
        console.error('Approve Error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};
