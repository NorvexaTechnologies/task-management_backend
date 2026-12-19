/**
 * Search Routes
 */

import express from 'express';
import { globalSearch } from '../controllers/searchController.js';
import { protectAny } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * @route   GET /api/search
 * @desc    Global search
 * @access  Private
 */
router.get('/', protectAny, globalSearch);

export default router;
