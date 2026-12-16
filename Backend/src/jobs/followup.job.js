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

  // Due-soon reminders: only pending, non-deleted tasks.
  const dueTasks = await Task.find({
    isDeleted: false,
    status: 'PENDING',
    dueAt: { $gte: now, $lte: end },
    $or: [
      { dueReminderSentAt: null },
      { dueReminderSentAt: { $exists: false } },
    ],
  }).select('_id title assignedTo dueAt');

  let dueSent = 0;

  for (const task of dueTasks) {
    if (!task.assignedTo || !(await User.exists({ _id: task.assignedTo }))) continue;

    const claimedAt = new Date();
    const claimed = await Task.updateOne(
      {
        _id: task._id,
        isDeleted: false,
        status: 'PENDING',
        assignedTo: task.assignedTo,
        dueAt: task.dueAt,
        dueReminderSentAt: null,
      },
      { $set: { dueReminderSentAt: claimedAt } },
    );

    if (!claimed.modifiedCount) continue;

    try {
      await Notification.create({
        user: task.assignedTo,
        title: 'Upcoming follow-up',
        message: `Task "${task.title}" is due soon.`,
        type: 'TASK_REMINDER',
        entityType: 'Task',
        entityId: task._id,
      });
      dueSent += 1;
    } catch (error) {
      await Task.updateOne(
        { _id: task._id, dueReminderSentAt: claimedAt },
        { $set: { dueReminderSentAt: null } },
      );
      throw error;
    }
  }

  // Custom reminders: independently claimed from due-soon reminders.
  const reminderTasks = await Task.find({
    isDeleted: false,
    reminderEnabled: true,
    reminderAt: { $lte: now },
    status: { $nin: ['COMPLETED', 'CANCELLED'] },
    $or: [
      { reminderSentAt: null },
      { reminderSentAt: { $exists: false } },
    ],
  }).select('_id title assignedTo reminderAt').limit(200);

  let customSent = 0;

  for (const task of reminderTasks) {
    if (!task.assignedTo || !(await User.exists({ _id: task.assignedTo }))) continue;

    const claimedAt = new Date();
    const claimed = await Task.updateOne(
      {
        _id: task._id,
        isDeleted: false,
        assignedTo: task.assignedTo,
        reminderEnabled: true,
        reminderAt: task.reminderAt,
        status: { $nin: ['COMPLETED', 'CANCELLED'] },
        reminderSentAt: null,
      },
      { $set: { reminderSentAt: claimedAt } },
    );

    if (!claimed.modifiedCount) continue;

    try {
      await Notification.create({
        user: task.assignedTo,
        title: 'Task reminder',
        message: `Reminder: "${task.title}" is due.`,
        type: 'TASK_REMINDER',
        entityType: 'Task',
        entityId: task._id,
      });
      customSent += 1;
    } catch (error) {
      await Task.updateOne(
        { _id: task._id, reminderSentAt: claimedAt },
        { $set: { reminderSentAt: null } },
      );
      throw error;
    }
  }

  if (dueSent || customSent) {
    logger.info(
      `Created ${dueSent} due-soon and ${customSent} custom task reminder(s).`
    );
  }
});

// Calendar/activity reminders: one notification per activity when reminderAt passes.
const runActivityReminders = async () => forEachActiveWorkspace(async () => {
  const now = new Date();
  const due = await Activity.find({
    isDeleted: false,
    reminderEnabled: true,
    reminderSent: { $ne: true },
    reminderAt: { $lte: now },
    status: { $nin: ['COMPLETED', 'CANCELLED'] },
  }).select('_id subject scheduledAt assignedTo reminderAt reminderClaimedAt').limit(200);

  let sent = 0;

  for (const activity of due) {
    if (!activity.assignedTo || !(await User.exists({ _id: activity.assignedTo }))) continue;
    // Claim first so overlapping runs never notify twice.
    const claimedAt = new Date();
    const claimed = await Activity.updateOne(
      {
        _id: activity._id,
        isDeleted: false,
        reminderEnabled: true,
        reminderSent: { $ne: true },
        reminderAt: activity.reminderAt,
        reminderClaimedAt: activity.reminderClaimedAt ?? null,
        assignedTo: activity.assignedTo,
        status: { $nin: ['COMPLETED', 'CANCELLED'] },
      },
      {
        $set: {
          reminderSent: true,
          reminderClaimedAt: claimedAt,
        },
      },
    );
    if (!claimed.modifiedCount) continue;

    try {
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
    } catch (error) {
      await Activity.updateOne(
        {
          _id: activity._id,
          reminderSent: true,
          reminderClaimedAt: claimedAt,
        },
        {
          $set: {
            reminderSent: false,
            reminderClaimedAt: null,
          },
        },
      );
      throw error;
    }
  }

  if (sent) logger.info(`Created ${sent} activity reminder(s).`);
});

module.exports = { runFollowupJob, runActivityReminders };
