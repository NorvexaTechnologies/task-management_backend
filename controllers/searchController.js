/**
 * Search Controller
 * Handles global search across projects, tasks, and users
 */

import Project from '../models/Project.js';
import Task from '../models/Task.js';
import Employee from '../models/Employee.js';
import Manager from '../models/Manager.js';
import catchAsync from '../utils/catchAsync.js';

/**
 * @desc    Global search
 * @route   GET /api/search
 * @access  Private
 */
export const globalSearch = catchAsync(async (req, res, next) => {
    const { query } = req.query;

    if (!query || query.trim().length === 0) {
        return res.status(200).json({
            success: true,
            results: {
                projects: [],
                tasks: [],
                people: []
            }
        });
    }

    const searchRegex = new RegExp(query, 'i');
    const role = req.user.role;
    const userId = req.user._id;

    // --- Search Projects ---
    let projectQuery = { projectName: searchRegex };
    if (role === 'manager') {
        projectQuery.createdBy = userId;
    } else if (role === 'employee') {
        projectQuery.assignedEmployees = userId;
    }
    const projects = await Project.find(projectQuery)
        .limit(5)
        .select('projectName status');

    // --- Search Tasks ---
    let taskQuery = { taskName: searchRegex };
    if (role === 'manager') {
        // Tasks in manager's projects
        const managerProjects = await Project.find({ createdBy: userId }).select('_id');
        const projectIds = managerProjects.map(p => p._id);
        taskQuery.project = { $in: projectIds };
    } else if (role === 'employee') {
        taskQuery.assignedEmployee = userId;
    }
    const tasks = await Task.find(taskQuery)
        .limit(5)
        .select('taskName status project')
        .populate('project', 'projectName');

    // --- Search People (Admin/Manager only can see others, Employees see teammates/manager) ---
    let people = [];
    if (role === 'admin' || role === 'manager') {
        const employees = await Employee.find({ name: searchRegex }).limit(5).select('name role email');
        const managers = await Manager.find({ name: searchRegex }).limit(2).select('name role email');
        people = [...employees, ...managers];
    } else if (role === 'employee') {
        // Employee sees teammates in same projects and their managers
        const myProjects = await Project.find({ assignedEmployees: userId }).select('_id assignedEmployees createdBy');
        const teaserIds = new Set();
        myProjects.forEach(p => {
            p.assignedEmployees.forEach(id => teaserIds.add(id.toString()));
            teaserIds.add(p.createdBy.toString());
        });

        const employees = await Employee.find({
            _id: { $in: Array.from(teaserIds) },
            name: searchRegex
        }).limit(5).select('name role email');

        const managers = await Manager.find({
            _id: { $in: Array.from(teaserIds) },
            name: searchRegex
        }).limit(2).select('name role email');

        people = [...employees, ...managers];
    }

    res.status(200).json({
        success: true,
        results: {
            projects,
            tasks,
            people: people.slice(0, 5) // Limit to 5 total people
        }
    });
});
