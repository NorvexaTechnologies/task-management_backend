import cron from 'node-cron';
import Task from '../models/Task.js';
import { createNotification } from '../controllers/notificationController.js';

/**
 * Initialize the scheduler to run background jobs
 */
export const initScheduler = () => {
    console.log('[Scheduler] Initializing background jobs...');

    // Run every minute
    cron.schedule('* * * * *', async () => {
        try {
            const now = new Date();
            console.log(`[Scheduler] Checking for deadline reminders at ${now.toISOString()}...`);

            // Find tasks that are candidates for deadline reminders.
            // We only read them here — we do NOT rely on this query alone to prevent duplicates.
            const tasks = await Task.find({
                status: { $nin: ['Completed', 'Rejected'] },
                deadline: { $ne: null },
                deadlineWarningSent: false
            }).populate('assignedEmployee', 'name').populate('createdBy', 'name');

            if (tasks.length > 0) {
                console.log(`[Scheduler] Found ${tasks.length} task(s) to check.`);
            }

            let reminderCount = 0;

            for (const task of tasks) {
                if (!task.deadline) continue;

                // IST offset in milliseconds: +5 hours 30 minutes
                const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

                // Step 1: Get the correct IST calendar date from the MongoDB deadline.
                const deadlineUTC = new Date(task.deadline);
                const deadlineInIST = new Date(deadlineUTC.getTime() + IST_OFFSET_MS);
                const istYear = deadlineInIST.getUTCFullYear();
                const istMonth = deadlineInIST.getUTCMonth();
                const istDay = deadlineInIST.getUTCDate();

                let istHours, istMinutes;

                // Step 2: Parse the deadline time (IST)
                if (task.deadlineTime && task.deadlineTime.trim()) {
                    try {
                        const timeStr = task.deadlineTime.trim();
                        const hasAMPM = /[AaPp][Mm]/.test(timeStr);

                        if (hasAMPM) {
                            const [time, period] = timeStr.split(' ');
                            let [h, m] = time.split(':').map(Number);
                            if (period.toUpperCase() === 'PM' && h < 12) h += 12;
                            if (period.toUpperCase() === 'AM' && h === 12) h = 0;
                            istHours = h;
                            istMinutes = m;
                        } else {
                            const [h, m] = timeStr.split(':').map(Number);
                            istHours = h;
                            istMinutes = m;
                        }
                    } catch (e) {
                        console.error(`[Scheduler] Error parsing time "${task.deadlineTime}" for task "${task.taskName}":`, e);
                        istHours = 17;
                        istMinutes = 0;
                    }
                } else {
                    istHours = 17;
                    istMinutes = 0;
                }

                // Step 3: Build the full deadline as a UTC Date.
                const deadlineIST_ms = Date.UTC(istYear, istMonth, istDay, istHours, istMinutes, 0, 0);
                const deadlineFinalUTC = new Date(deadlineIST_ms - IST_OFFSET_MS);

                const timeDiff = deadlineFinalUTC.getTime() - now.getTime();
                const minutesDiff = Math.floor(timeDiff / (1000 * 60));

                // Debug log
                console.log(`[Scheduler] Task "${task.taskName}": deadline=${task.deadline.toISOString()}, deadlineTime="${task.deadlineTime || 'none'}", IST date=${istYear}-${String(istMonth + 1).padStart(2, '0')}-${String(istDay).padStart(2, '0')} ${String(istHours).padStart(2, '0')}:${String(istMinutes).padStart(2, '0')}, finalUTC=${deadlineFinalUTC.toISOString()}, minutesDiff=${minutesDiff}`);

                // Check if within 10 minute window (0 to 10 minutes inclusive)
                if (minutesDiff >= 0 && minutesDiff <= 10) {
                    // ─── ATOMIC CLAIM: Prevent duplicate notifications ───
                    // Use findOneAndUpdate with deadlineWarningSent:false as a FILTER.
                    // Only ONE cron execution can "win" this atomic update.
                    // If another cron tick already claimed it, this returns null.
                    const claimed = await Task.findOneAndUpdate(
                        { _id: task._id, deadlineWarningSent: false },
                        { $set: { deadlineWarningSent: true } },
                        { new: true }
                    );

                    if (!claimed) {
                        // Another cron tick already claimed this task — skip it
                        console.log(`[Scheduler] ⏭️ Task "${task.taskName}" already claimed by another tick, skipping.`);
                        continue;
                    }

                    console.log(`[Scheduler] ✅ Sending reminder for task "${task.taskName}" (Due in ${minutesDiff} mins)`);

                    // Notify Employee
                    await createNotification({
                        userId: task.assignedEmployee._id,
                        userType: 'Employee',
                        title: 'Deadline Approaching',
                        message: `Reminder: The deadline for task "${task.taskName}" is approaching at ${task.deadlineTime || '5:00 PM'}.`,
                        type: 'task',
                        relatedId: task._id
                    });

                    // Notify Manager
                    await createNotification({
                        userId: task.createdBy._id,
                        userType: 'Manager',
                        title: 'Task Deadline Approaching',
                        message: `Reminder: The deadline for task "${task.taskName}" assigned to ${task.assignedEmployee.name} is approaching at ${task.deadlineTime || '5:00 PM'}.`,
                        type: 'task',
                        relatedId: task._id
                    });

                    reminderCount++;
                }
            }

            if (reminderCount > 0) {
                console.log(`[Scheduler] Sent ${reminderCount} deadline reminders.`);
            }

        } catch (error) {
            console.error('[Scheduler] Error in deadline check job:', error);
        }
    });

    console.log('[Scheduler] Background jobs initialized.');
};
