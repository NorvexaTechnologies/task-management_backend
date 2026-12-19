import mongoose from 'mongoose';

const taskExtensionRequestSchema = new mongoose.Schema(
    {
        task: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Task',
            required: [true, 'Task ID is required'],
        },
        employee: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Employee',
            required: [true, 'Employee ID is required'],
        },
        currentDeadline: {
            type: Date,
            required: [true, 'Current deadline is required'],
        },
        requestedDeadline: {
            type: Date,
            required: [true, 'Requested deadline is required'],
        },
        reason: {
            type: String,
            required: [true, 'Reason is required'],
            trim: true,
        },
        status: {
            type: String,
            enum: ['pending', 'approved', 'rejected'],
            default: 'pending',
        },
        adminNote: {
            type: String,
            trim: true,
        },
        requestDate: {
            type: Date,
            default: Date.now,
        },
        requestTime: {
            type: String,
        },
        requestedTime: {
            type: String,
        },
    },
    {
        timestamps: true,
        collection: 'taskExtensionRequests',
    }
);

// Indexes for performance
taskExtensionRequestSchema.index({ task: 1 });
taskExtensionRequestSchema.index({ employee: 1 });
taskExtensionRequestSchema.index({ status: 1 });

const TaskExtensionRequest = mongoose.model('TaskExtensionRequest', taskExtensionRequestSchema);

export default TaskExtensionRequest;
