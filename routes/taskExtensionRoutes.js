import express from 'express';
import {
    createExtensionRequest,
    getPendingRequests,
    processExtensionRequest
} from '../controllers/taskExtensionController.js';
import { protectEmployee, protectAny, requireAdminOrManager } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * @route   POST /api/tasks/extensions/request
 * @desc    Employee requests more time for a task
 * @access  Private (Employee only)
 */
router.post('/request', protectEmployee, createExtensionRequest);

/**
 * @route   GET /api/tasks/extensions/pending
 * @desc    Admin fetches all pending requests
 * @access  Private (Admin only)
 */
router.get('/pending', protectAny, requireAdminOrManager, getPendingRequests);

/**
 * @route   PATCH /api/tasks/extensions/:id/process
 * @desc    Admin approves/rejects request
 * @access  Private (Admin only)
 */
router.patch('/:id/process', protectAny, requireAdminOrManager, processExtensionRequest);

export default router;
