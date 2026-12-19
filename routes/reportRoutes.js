import express from 'express';
import { getEmployeeReport, downloadReport } from '../controllers/reportController.js';
import { protectAny } from '../middleware/authMiddleware.js';

const router = express.Router();

// Fetch employee report data with filters
router.get('/employee', protectAny, getEmployeeReport);

// Download report in PDF or Excel format
router.get('/download', protectAny, downloadReport);

export default router;
