const Task = require('../models/Task');
const Activity = require('../models/Activity');
const Notification = require('../models/Notification');
const User = require('../models/User');
const Workspace = require('../models/Workspace');
const tenantContext = require('../tenancy/context');
const logger = require('../config/logger');

const forEachActiveWorkspace = async (callback) => {
  const workspaces = await Workspace.find({ status: 'ACTIVE' }).select('_id').lean();
  for (const workspace of workspaces) {
    await tenantContext.runAsWorkspace(workspace._id, () => callback(workspace._id));
  }
};

const runFollowupJob = async () => forEachActiveWorkspace(async () => {
  const now = new Date();
  const end = new Date(now.getTime() + 15 * 60 * 1000);

  const tasks = await Task.find({
    status: 'PENDING',
    dueDate: { $gte: now, $lte: end },
  }).select('_id title assignedTo');

  for (const task of tasks) {
    if (!task.assignedTo || !(await User.exists({ _id: task.assignedTo }))) continue;
    await Notification.create({
      user: task.assignedTo,
      title: 'Upcoming follow-up',
      message: `Task "${task.title}" is due soon.`,
      type: 'TASK_REMINDER',
      entityType: 'Task',
      entityId: task._id,
    });
  }

  if (tasks.length) logger.info(`Created ${tasks.length} follow-up reminder(s).`);
});

// Calendar/activity reminders: one notification per activity when reminderAt passes.
const runActivityReminders = async () => forEachActiveWorkspace(async () => {
  const due = await Activity.find({
    isDeleted: false,
    reminderEnabled: true,
    reminderSent: { $ne: true },
    reminderAt: { $lte: new Date() },
    status: { $nin: ['COMPLETED', 'CANCELLED'] },
  }).select('_id subject scheduledAt assignedTo').limit(200);

  let sent = 0;

  for (const activity of due) {
    if (!activity.assignedTo || !(await User.exists({ _id: activity.assignedTo }))) continue;
    // Claim first so overlapping runs never notify twice.
    const claimed = await Activity.updateOne(
      { _id: activity._id, reminderSent: { $ne: true } },
      { $set: { reminderSent: true } },
    );
    if (!claimed.modifiedCount) continue;

    await Notification.create({
      user: activity.assignedTo,
      title: 'Upcoming activity',
      message: `"${activity.subject}" is scheduled for ${
        activity.scheduledAt ? activity.scheduledAt.toISOString() : 'soon'
      }.`,
      type: 'ACTIVITY_REMINDER',
      entityType: 'Activity',
      entityId: activity._id,
    });
    sent += 1;
  }

  if (sent) logger.info(`Created ${sent} activity reminder(s).`);
});

module.exports = { runFollowupJob, runActivityReminders };
