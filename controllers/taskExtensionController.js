import TaskExtensionRequest from '../models/TaskExtensionRequest.js';
import Task from '../models/Task.js';
import { createNotification } from './notificationController.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import catchAsync from '../utils/catchAsync.js';
import AppError from '../utils/AppError.js';

/**
 * @desc    Create a new extension request
 * @route   POST /api/tasks/extensions/request
 * @access  Private (Employee only)
 */
export const createExtensionRequest = catchAsync(async (req, res, next) => {
    const { taskId, requestedDeadline, reason, requestTime, requestedTime } = req.body;

    if (!taskId || !requestedDeadline || !reason) {
        return next(new AppError('Please provide taskId, requestedDeadline, and reason', 400));
    }

    const task = await Task.findById(taskId);
    if (!task) {
        return next(new AppError('Task not found', 404));
    }

    // Ensure only the assigned employee can request extension
    if (task.assignedEmployee.toString() !== req.user._id.toString()) {
        return next(new AppError('You are not authorized to request extension for this task', 403));
    }

    // Check if there is already a pending request for this task
    const existingRequest = await TaskExtensionRequest.findOne({
        task: taskId,
        status: 'pending'
    });

    if (existingRequest) {
        return next(new AppError('There is already a pending extension request for this task', 400));
    }

    const extensionRequest = await TaskExtensionRequest.create({
        task: taskId,
        employee: req.user._id,
        currentDeadline: task.deadline,
        requestedDeadline,
        reason,
        requestTime,
        requestedTime
    });

    // Notify Manager (the one who created the task)
    // Fix: Use the requestedDeadline string directly if possible, or force UTC parsing to avoid server timezone shifts
    const dateStr = new Date(requestedDeadline).toLocaleDateString('en-US', { timeZone: 'UTC' });

    await createNotification({
        userId: task.createdBy,
        userType: 'Manager',
        title: 'Task Extension Requested',
        message: `Employee ${req.user.name} requested an extension for task: ${task.taskName}. From: ${new Date(task.deadline).toLocaleDateString('en-US', { timeZone: 'UTC' })} To: ${dateStr} ${requestedTime || ''}.`,
        type: NOTIFICATION_TYPES.TASK_UPDATED,
        relatedId: task._id
    });

    res.status(201).json({
        success: true,
        data: extensionRequest
    });
});

/**
 * @desc    Get all pending extension requests
 * @route   GET /api/tasks/extensions/pending
 * @access  Private (Admin only)
 */
export const getPendingRequests = catchAsync(async (req, res, next) => {
    console.log('[Extension] getPendingRequests called');
    console.log('[Extension] Query params:', req.query);
    console.log('[Extension] User role:', req.user.role);

    const filter = { status: 'pending' };

    if (req.user.role === 'manager') {
        const managedTasks = await Task.find({ createdBy: req.user._id }).select('_id');
        filter.task = { $in: managedTasks.map(task => task._id) };
    }

    // Support filtering by project for manager portal
    if (req.query.project) {
        console.log('[Extension] Filtering by project:', req.query.project);
        // Find tasks belonging to this project first
        const tasks = await Task.find({ project: req.query.project }).select('_id');
        console.log('[Extension] Found tasks count:', tasks.length);
        const projectTaskIds = tasks.map(t => t._id);
        filter.task = filter.task
            ? { $in: projectTaskIds.filter(id => filter.task.$in.some(ownedId => ownedId.equals(id))) }
            : { $in: projectTaskIds };
    }

    console.log('[Extension] Request filter:', JSON.stringify(filter));

    const requests = await TaskExtensionRequest.find(filter)
        .populate('task', 'taskName deadline deadlineTime project')
        .populate('employee', 'name email');

    console.log('[Extension] Requests found:', requests.length);

    res.status(200).json({
        success: true,
        results: requests.length,
        data: requests
    });
});

/**
 * @desc    Process extension request (Approve/Reject)
 * @route   PATCH /api/tasks/extensions/:id/process
 * @access  Private (Admin only)
 */
export const processExtensionRequest = catchAsync(async (req, res, next) => {
    const { status, adminNote } = req.body;

    if (!['approved', 'rejected'].includes(status)) {
        return next(new AppError('Status must be approved or rejected', 400));
    }

    if (status === 'rejected' && (!adminNote || !adminNote.trim())) {
        return next(new AppError('A reason is mandatory for rejection', 400));
    }

    const extensionRequest = await TaskExtensionRequest.findById(req.params.id);
    if (!extensionRequest) {
        return next(new AppError('Extension request not found', 404));
    }

    if (req.user.role === 'manager') {
        const task = await Task.findById(extensionRequest.task).select('createdBy');
        if (!task || task.createdBy.toString() !== req.user._id.toString()) {
            return next(new AppError('You can only process requests for your own tasks', 403));
        }
    }

    if (extensionRequest.status !== 'pending') {
        return next(new AppError('This request has already been processed', 400));
    }

    extensionRequest.status = status;
    extensionRequest.adminNote = adminNote;
    await extensionRequest.save();

    if (status === 'approved') {
        const updateData = {
            deadline: extensionRequest.requestedDeadline,
            deadlineWarningSent: false  // Reset so scheduler sends warning for the new deadline
        };

        if (extensionRequest.requestedTime) {
            updateData.deadlineTime = extensionRequest.requestedTime;
        }

        // Update task deadline and time
        await Task.findByIdAndUpdate(extensionRequest.task, updateData);
    }

    // Notify Employee
    const task = await Task.findById(extensionRequest.task);
    const resultTitle = status === 'approved' ? 'Extension Approved' : 'Extension Rejected';

    // Fix: Use UTC date to match the input date string exactly
    const dateStr = new Date(extensionRequest.requestedDeadline).toLocaleDateString('en-US', { timeZone: 'UTC' });

    const resultMessage = status === 'approved'
        ? `Your extension request for task "${task.taskName}" has been approved! The new deadline is ${dateStr} ${extensionRequest.requestedTime || ''}.`
        : `Your extension request for task "${task.taskName}" was rejected. Reason: ${adminNote}`;

    await createNotification({
        userId: extensionRequest.employee,
        userType: 'Employee',
        title: resultTitle,
        message: resultMessage,
        type: NOTIFICATION_TYPES.TASK,
        relatedId: task._id
    });

    res.status(200).json({
        success: true,
        data: extensionRequest
    });
});
