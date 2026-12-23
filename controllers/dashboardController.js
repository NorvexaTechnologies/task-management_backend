/**
 * Dashboard Controller
 * Provides statistics for Admin, Manager, and Employee dashboards
 */

import Employee from '../models/Employee.js';
import Manager from '../models/Manager.js';
import Project from '../models/Project.js';
import Task from '../models/Task.js';
import ServiceRequest from '../models/ServiceRequest.js';
import Team from '../models/Team.js';
import { addAdminDashboardClient } from '../services/dashboardEvents.js';

export const streamAdminDashboardEvents = (req, res) => {
    res.status(200);
    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('event: connected\ndata: {}\n\n');
    addAdminDashboardClient(res);
    const heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 25000);
    res.on('close', () => clearInterval(heartbeat));
};

export const streamDashboardEvents = (req, res) => {
    res.status(200);
    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('event: connected\ndata: {}\n\n');
    addAdminDashboardClient(res);
    const heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 25000);
    res.on('close', () => clearInterval(heartbeat));
};

/**
 * @desc    Get admin dashboard statistics
 * @route   GET /api/dashboard/admin
 * @access  Private (Admin only)
 */
export const getAdminDashboardStats = async (req, res) => {
    try {
        // Get counts
        const totalEmployees = await Employee.countDocuments();
        const totalManagers = await Manager.countDocuments();
        const totalProjects = await Project.countDocuments();
        const totalTeams = await Team.countDocuments();
        const pendingServiceRequestsCount = await ServiceRequest.countDocuments({
            status: 'Pending'
        });

        // Get recent service requests (last 10)
        const recentServiceRequests = await ServiceRequest.find()
            .populate('managerId', 'name email')
            .sort({ createdAt: -1 })
            .limit(10);

        res.status(200).json({
            success: true,
            stats: {
                totalEmployees,
                totalManagers,
                totalProjects,
                totalTeams,
                pendingServiceRequestsCount,
            },
            recentServiceRequests,
        });
    } catch (error) {
        console.error('Get Admin Dashboard Stats Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Get manager dashboard statistics
 * @route   GET /api/dashboard/manager
 * @access  Private (Manager only)
 */
export const getManagerDashboardStats = async (req, res) => {
    try {
        const start = Date.now();
        console.log(`\n--- [Dashboard] Starting stats fetch for Manager: ${req.user._id} ---`);

        // Get manager's projects
        const managerProjects = await Project.find({ createdBy: req.user._id }).select('_id status');
        const projectIds = managerProjects.map(p => p._id);
        console.log(`[Dashboard] Found ${managerProjects.length} projects in ${Date.now() - start}ms`);

        // Count ongoing projects (status not completed)
        const ongoingStart = Date.now();
        const ongoingProjects = await Project.countDocuments({
            createdBy: req.user._id,
            status: { $ne: 'Completed' }
        });
        console.log(`[Dashboard] Ongoing count: ${ongoingProjects} in ${Date.now() - ongoingStart}ms`);

        // Count completed projects
        const completedStart = Date.now();
        const completedProjects = await Project.countDocuments({
            createdBy: req.user._id,
            status: 'Completed'
        });
        console.log(`[Dashboard] Completed count: ${completedProjects} in ${Date.now() - completedStart}ms`);

        // Count pending tasks in manager's projects
        const tasksStart = Date.now();
        const pendingTasks = await Task.countDocuments({
            project: { $in: projectIds },
            status: 'Pending'
        });
        console.log(`[Dashboard] Pending tasks count: ${pendingTasks} in ${Date.now() - tasksStart}ms`);

        // Get total projects
        const totalProjects = managerProjects.length;

        const totalTime = Date.now() - start;
        console.log(`--- [Dashboard] Total Stats Fetch Time: ${totalTime}ms ---\n`);

        res.status(200).json({
            success: true,
            stats: {
                ongoingProjects: ongoingProjects,
                completedProjects,
                pendingTasks,
                totalProjects,
            },
        });
    } catch (error) {
        console.error('Get Manager Dashboard Stats Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Get employee dashboard statistics
 * @route   GET /api/dashboard/employee
 * @access  Private (Employee only)
 */
export const getEmployeeDashboardStats = async (req, res) => {
    try {
        const allMyTasks = await Task.find({ assignedEmployee: req.user._id });
        console.log(`[DashboardDebug] Total tasks for user: ${allMyTasks.length}`);

        // Standardize status reporting by checking all task statuses
        const myTasks = allMyTasks.length;
        const completedTasks = allMyTasks.filter(t => t.status === 'Completed').length;
        const inProgressTasks = allMyTasks.filter(t => t.status === 'In Progress').length;
        const pendingTasks = allMyTasks.filter(t => t.status === 'Pending').length;

        // Count rejected tasks case-insensitively just in case
        const rejectedTasks = allMyTasks.filter(t =>
            t.status === 'Rejected' || (t.status && t.status.toLowerCase() === 'rejected')
        ).length;

        console.log(`[DashboardDebug] Calculated stats - Completed: ${completedTasks}, Rejected: ${rejectedTasks}`);

        res.status(200).json({
            success: true,
            stats: {
                myTasks,
                completedTasks,
                inProgressTasks,
                pendingTasks,
                rejectedTasks,
            },
        });
    } catch (error) {
        console.error('Get Employee Dashboard Stats Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};
