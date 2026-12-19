/**
 * Manager Controller
 * Handles CRUD operations and authentication for managers
 */

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Manager from '../models/Manager.js';
import Team from '../models/Team.js';
import { getPaginationParams, getPaginationMeta } from '../utils/pagination.js';
import catchAsync from '../utils/catchAsync.js';
import AppError from '../utils/AppError.js';

/**
 * @desc    Create new manager
 * @route   POST /api/managers
 * @access  Private (Admin only)
 */
export const createManager = catchAsync(async (req, res, next) => {
    const { name, email, password, company, contactNumber } = req.body;

    // Validate required fields
    if (!name || !email || !password || !company || !contactNumber) {
        return next(new AppError('Please provide all required fields', 400));
    }

    // Check if manager already exists
    const existingManager = await Manager.findOne({ email: email.toLowerCase().trim() });
    if (existingManager) {
        return next(new AppError('Manager with this email already exists', 400));
    }

    // Create manager (password will be hashed by pre-save middleware)
    const manager = await Manager.create({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password,
        company: company.trim(),
        contactNumber: contactNumber.trim(),
    });

    res.status(201).json({
        success: true,
        message: 'Manager created successfully',
        manager: {
            id: manager._id,
            name: manager.name,
            email: manager.email,
            company: manager.company,
            contactNumber: manager.contactNumber,
            role: manager.role,
        },
    });
});

/**
 * @desc    Get all managers
 * @route   GET /api/managers
 * @access  Private (Admin only)
 */
export const getAllManagers = catchAsync(async (req, res, next) => {
    const { page, limit, skip } = getPaginationParams(req.query);

    const totalCount = await Manager.countDocuments();
    const managers = await Manager.find()
        .select('-password')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

    // Lazy migration: Update managers missing plainPassword
    const managersToUpdate = managers.filter(mgr => !mgr.plainPassword || mgr.plainPassword === '');
    if (managersToUpdate.length > 0) {
        for (const mgr of managersToUpdate) {
            mgr.password = '123456';
            await mgr.save();
        }
        // Re-fetch to get updated values
        const updatedManagers = await Manager.find()
            .select('-password')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);

        return res.status(200).json({
            success: true,
            count: updatedManagers.length,
            managers: updatedManagers.map(m => m.toObject()),
            pagination: getPaginationMeta(page, limit, totalCount),
        });
    }

    // Augment managers with employees from their managed teams
    const augmentedManagers = await Promise.all(managers.map(async (mgr) => {
        const mgrObj = mgr.toObject({ virtuals: true });

        // 1. Get direct assignments
        let combinedEmployeeIds = mgrObj.employees ? [...mgrObj.employees] : [];

        // 2. Get team assignments
        const managerTeams = await Team.find({ managerId: mgr._id });
        if (managerTeams && managerTeams.length > 0) {
            managerTeams.forEach(team => {
                if (team.employeeIds && team.employeeIds.length > 0) {
                    combinedEmployeeIds.push(...team.employeeIds);
                }
            });
        }

        // 3. De-duplicate and set back to employees for UI consistency
        mgrObj.employees = [...new Set(combinedEmployeeIds.map(id => id.toString()))];
        mgrObj.id = mgr._id.toString(); // Ensure id is string for frontend

        return mgrObj;
    }));

    res.status(200).json({
        success: true,
        count: augmentedManagers.length,
        managers: augmentedManagers,
        pagination: getPaginationMeta(page, limit, totalCount),
    });
});

/**
 * @desc    Get single manager by ID
 * @route   GET /api/managers/:id
 * @access  Private (Admin only)
 */
export const getManagerById = catchAsync(async (req, res, next) => {
    const manager = await Manager.findById(req.params.id).select('-password');

    if (!manager) {
        return next(new AppError('Manager not found', 404));
    }

    res.status(200).json({
        success: true,
        manager,
    });
});

/**
 * @desc    Update manager
 * @route   PUT /api/managers/:id
 * @access  Private (Admin only)
 */
export const updateManager = async (req, res) => {
    try {
        const { name, email, password, company, contactNumber } = req.body;

        const manager = await Manager.findById(req.params.id);

        if (!manager) {
            return res.status(404).json({
                success: false,
                message: 'Manager not found',
            });
        }

        // Check if new email already exists (excluding current manager)
        if (email && email.toLowerCase().trim() !== manager.email) {
            const existingManager = await Manager.findOne({ email: email.toLowerCase().trim() });
            if (existingManager) {
                return res.status(400).json({
                    success: false,
                    message: 'Email already in use',
                });
            }
        }

        // Update fields
        if (name) manager.name = name.trim();
        if (email) manager.email = email.toLowerCase().trim();
        if (company) manager.company = company.trim();
        if (contactNumber) manager.contactNumber = contactNumber.trim();
        if (password) manager.password = password; // Will be hashed by pre-save middleware

        await manager.save();

        res.status(200).json({
            success: true,
            message: 'Manager updated successfully',
            manager: {
                id: manager._id,
                name: manager.name,
                email: manager.email,
                company: manager.company,
                contactNumber: manager.contactNumber,
                role: manager.role,
            },
        });
    } catch (error) {
        console.error('Update Manager Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Delete manager
 * @route   DELETE /api/managers/:id
 * @access  Private (Admin only)
 */
export const deleteManager = async (req, res) => {
    try {
        const manager = await Manager.findById(req.params.id);

        if (!manager) {
            return res.status(404).json({
                success: false,
                message: 'Manager not found',
            });
        }

        await Manager.findByIdAndDelete(req.params.id);

        res.status(200).json({
            success: true,
            message: 'Manager deleted successfully',
        });
    } catch (error) {
        console.error('Delete Manager Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Assign employees to a manager
 * @route   PUT /api/managers/:id/assign
 * @access  Private (Admin only)
 */
export const assignEmployees = async (req, res) => {
    try {
        const { id } = req.params;
        const { employeeIds } = req.body;

        if (!Array.isArray(employeeIds)) {
            return res.status(400).json({
                success: false,
                message: 'employeeIds must be an array',
            });
        }

        const manager = await Manager.findById(id);
        if (!manager) {
            return res.status(404).json({
                success: false,
                message: 'Manager not found',
            });
        }

        // --- Exclusivity Logic ---
        if (employeeIds && employeeIds.length > 0) {
            // 1. Remove these employees from any other manager's direct list
            await Manager.updateMany(
                { _id: { $ne: id } },
                { $pull: { employees: { $in: employeeIds } } }
            );

            // 2. Remove these employees from ALL teams (since they are now direct assignments for this manager)
            // Note: If the business rule is they can be in a team OR direct, 
            // but the goal is "one manager", removing from teams is safest for routing.
            await Team.updateMany(
                {},
                { $pull: { employeeIds: { $in: employeeIds } } }
            );
        }

        manager.employees = employeeIds;
        await manager.save();

        res.status(200).json({
            success: true,
            message: 'Employees assigned successfully and other assignments cleared',
            manager,
        });
    } catch (error) {
        console.error('Assign Employees Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Manager Login
 * @route   POST /api/managers/login
 * @access  Public
 */
export const loginManager = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Validate input
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Please provide email and password',
            });
        }

        // Find manager by email
        const manager = await Manager.findOne({ email: email.toLowerCase().trim() });

        if (!manager) {
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        // Compare password
        const isPasswordValid = await manager.matchPassword(password);

        if (!isPasswordValid) {
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        // Generate JWT token
        const token = jwt.sign(
            { id: manager._id, role: 'manager' },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '15d' }
        );

        res.status(200).json({
            success: true,
            message: 'Login successful',
            token,
            manager: {
                id: manager._id,
                name: manager.name,
                email: manager.email,
                company: manager.company,
                contactNumber: manager.contactNumber,
                role: manager.role,
            },
        });
    } catch (error) {
        console.error('Manager Login Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};

/**
 * @desc    Get current logged-in manager profile
 * @route   GET /api/managers/profile
 * @access  Private (Manager only)
 */
export const getManagerProfile = async (req, res) => {
    try {
        const manager = await Manager.findById(req.user.id).select('-password');

        if (!manager) {
            return res.status(404).json({
                success: false,
                message: 'Manager not found',
            });
        }

        res.status(200).json({
            success: true,
            manager,
        });
    } catch (error) {
        console.error('Get Profile Error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error. Please try again later.',
        });
    }
};
