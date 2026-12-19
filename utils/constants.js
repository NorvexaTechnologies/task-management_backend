/**
 * Notification Constants
 * Centralized list of notification types and their corresponding routes
 */

export const NOTIFICATION_TYPES = {
    ATTENDANCE: 'attendance',
    TASK: 'task',
    TASK_ASSIGNED: 'task_assigned',
    TASK_UPDATED: 'task_updated',
    TASK_COMPLETED: 'task_completed',
    PROJECT_CREATED: 'project_created',
    PROJECT_UPDATED: 'project_updated',
    SERVICE_REQUEST: 'service_request',
    SERVICE_REQUEST_UPDATED: 'service_request_updated',
    EMPLOYEE_CREATED: 'employee_created',
    MANAGER_CREATED: 'manager_created',
    GENERAL: 'general',
};

export const NOTIFICATION_ROUTES = {
    ATTENDANCE_DETAILS: 'attendance_details',
    TASK_DETAILS: 'task_details',
    SERVICE_REQUEST_DETAILS: 'service_request_details',
    PROJECT_DETAILS: 'project_details',
    GENERAL_NOTIFICATION: 'general_notification',
};
