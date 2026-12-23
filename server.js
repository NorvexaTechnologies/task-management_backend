/**
 * Task Flow Backend Server
 * Main entry point for the API
 * Production-ready for Render deployment
 */

import './config/loadEnv.js';
import express from 'express';
import cors from 'cors';
import connectDB from './config/db.js';
import adminAuthRoutes from './routes/adminAuthRoutes.js';
import managerRoutes from './routes/managerRoutes.js';
import employeeRoutes from './routes/employeeRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import authRoutes from './routes/authRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import serviceRequestRoutes from './routes/serviceRequestRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
import employeeServiceRequestRoutes from './routes/employeeServiceRequestRoutes.js';
import taskExtensionRoutes from './routes/taskExtensionRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { notifyAdminDashboardChanged } from './services/dashboardEvents.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Express app
const app = express();

// Connect to MongoDB
// Connect to MongoDB
connectDB();

// Initialize Scheduler
import { initScheduler } from './services/schedulerService.js';
initScheduler();

// ===== MIDDLEWARE =====

// ✅ PROFESSIONAL CORS CONFIG
const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : ['https://task-management-infynix.vercel.app'];

const corsOptions = {
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps or curl requests)
        if (!origin) return callback(null, true);

        // Allow any localhost port (localhost:4200, localhost:3000, etc.)
        const isLocalhost = /^http:\/\/localhost(:\d+)?$/.test(origin);

        if (isLocalhost || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }

        callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Parse JSON request bodies
app.use(express.json());

// Parse URL-encoded request bodies
app.use(express.urlencoded({ extended: true }));

// Broadcast an invalidation after successful writes so connected clients can
// reload dashboard counts and status lists.
app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    res.once('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
            notifyAdminDashboardChanged();
        }
    });
    next();
});

// Serve static files from uploads directory with proper MIME types for audio/video
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.webm')) {
            res.setHeader('Content-Type', 'audio/webm');
        } else if (filePath.endsWith('.m4a') || filePath.endsWith('.mp4')) {
            res.setHeader('Content-Type', 'audio/mp4');
        } else if (filePath.endsWith('.aac')) {
            res.setHeader('Content-Type', 'audio/aac');
        } else if (filePath.endsWith('.ogg')) {
            res.setHeader('Content-Type', 'audio/ogg');
        } else if (filePath.endsWith('.mp3')) {
            res.setHeader('Content-Type', 'audio/mpeg');
        } else if (filePath.endsWith('.wav')) {
            res.setHeader('Content-Type', 'audio/wav');
        } else if (filePath.endsWith('.pdf')) {
            res.setHeader('Content-Type', 'application/pdf');
        } else if (filePath.endsWith('.docx')) {
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        } else if (filePath.endsWith('.doc')) {
            res.setHeader('Content-Type', 'application/msword');
        } else if (filePath.endsWith('.xlsx')) {
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else if (filePath.endsWith('.xls')) {
            res.setHeader('Content-Type', 'application/vnd.ms-excel');
        }
    }
}));

// ===== ROUTES =====

// Root endpoint
app.get('/', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Task Flow API Server',
        version: '1.0.0',
        endpoints: {
            health: '/api/health',
            auth: '/api/auth',
            admin: '/api/admin',
            managers: '/api/managers',
            employees: '/api/employees',
            projects: '/api/projects',
            tasks: '/api/tasks',
        },
    });
});

// Unified Auth Routes
app.use('/api/auth', authRoutes);

// Admin Routes
app.use('/api/admin', adminAuthRoutes);

// Manager Routes
app.use('/api/managers', managerRoutes);

// Employee Routes
app.use('/api/employees', employeeRoutes);

// Attendance Routes
app.use('/api/attendance', attendanceRoutes);

// Team Routes
app.use('/api/teams', teamRoutes);

// Project Routes
app.use('/api/projects', projectRoutes);

// Task Extension Routes
app.use('/api/tasks/extensions', taskExtensionRoutes);

// Task Routes
app.use('/api/tasks', taskRoutes);

// Notification Routes
app.use('/api/notifications', notificationRoutes);

// Dashboard Routes
app.use('/api/dashboard', dashboardRoutes);

// Report Routes
app.use('/api/admin/reports', reportRoutes);
app.use('/api/manager/reports', reportRoutes);

// Service Request Routes
app.use('/api/service-requests', serviceRequestRoutes);

// Employee Service Request Routes
app.use('/api/employee-service-requests', employeeServiceRequestRoutes);

// Search Routes
import searchRoutes from './routes/searchRoutes.js';
app.use('/api/search', searchRoutes);

// Geocode Proxy Routes
import geocodeRoutes from './routes/geocodeRoutes.js';
app.use('/api/geocode', geocodeRoutes);

// Health check
app.get('/api/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Task Flow API is running',
        environment: process.env.NODE_ENV || 'development',
        timestamp: new Date().toISOString(),
    });
});

import AppError from './utils/AppError.js';
import { globalErrorHandler } from './middleware/errorMiddleware.js';

// ... (after all routes)

// 404 Handler
app.all('*', (req, res, next) => {
    next(new AppError(`Can't find ${req.originalUrl} on this server!`, 404));
});

// Global Error Handler
app.use(globalErrorHandler);

// ===== START SERVER =====

const PORT = process.env.PORT || 5000;

const BASE_URL =
    process.env.NODE_ENV === 'production'
        ? 'https://task-flow-backend-1.onrender.com'
        : `http://localhost:${PORT}`;

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`📍 API Base URL: ${BASE_URL}/api`);
});
