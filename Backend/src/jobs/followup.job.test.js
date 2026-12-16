'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

require('../app');

const Workspace = require('../models/Workspace');
const Task = require('../models/Task');
const Activity = require('../models/Activity');
const User = require('../models/User');
const Notification = require('../models/Notification');
const logger = require('../config/logger');
const tenantContext = require('../tenancy/context');
const { runFollowupJob, runActivityReminders } = require('./followup.job');

const workspaceId = 'workspace-test-1';
const userId = 'user-test-1';
const taskId = 'task-test-1';
const activityId = 'activity-test-1';

const queryResult = (rows) => ({
  select() { return this; },
  limit() { return Promise.resolve(rows); },
  lean() { return Promise.resolve(rows); },
  then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
});

const setup = (t, { tasks = [], activities = [], claimResult = { modifiedCount: 1 }, create } = {}) => {
  const notifications = [];
  const taskFinds = [];
  const activityFinds = [];
  const taskUpdates = [];
  const activityUpdates = [];
  const contexts = [];

  t.mock.method(Workspace, 'find', () => queryResult([{ _id: workspaceId }]));

  t.mock.method(Task, 'find', (filter) => {
    contexts.push(tenantContext.current()?.workspace);
    taskFinds.push(filter);
    const rows = Object.hasOwn(filter, 'dueAt')
      ? tasks.filter((item) => item.kind === 'due')
      : tasks.filter((item) => item.kind === 'custom');
    return queryResult(rows);
  });

  t.mock.method(Task, 'updateOne', async (filter, update) => {
    contexts.push(tenantContext.current()?.workspace);
    taskUpdates.push({ filter, update });
    return typeof claimResult === 'function' ? claimResult(filter, update) : claimResult;
  });

  t.mock.method(Activity, 'find', (filter) => {
    contexts.push(tenantContext.current()?.workspace);
    activityFinds.push(filter);
    return queryResult(activities);
  });

  t.mock.method(Activity, 'updateOne', async (filter, update) => {
    contexts.push(tenantContext.current()?.workspace);
    activityUpdates.push({ filter, update });
    return claimResult;
  });

  t.mock.method(User, 'exists', async () => true);

  t.mock.method(Notification, 'create', async (notification) => {
    contexts.push(tenantContext.current()?.workspace);
    if (create) return create(notification);
    notifications.push(notification);
    return notification;
  });

  t.mock.method(logger, 'info', () => {});

  return {
    notifications,
    taskFinds,
    activityFinds,
    taskUpdates,
    activityUpdates,
    contexts,
  };
};

test('due-soon and custom task reminders create notifications in the active workspace', async (t) => {
  const dueTask = {
    kind: 'due',
    _id: taskId,
    title: 'Due task',
    assignedTo: userId,
    dueAt: new Date(Date.now() + 60_000),
  };
  const customTask = {
    kind: 'custom',
    _id: 'custom-task-1',
    title: 'Custom task',
    assignedTo: userId,
    reminderAt: new Date(Date.now() - 60_000),
  };

  const result = setup(t, { tasks: [dueTask, customTask] });
  await runFollowupJob();

  assert.equal(result.notifications.length, 2);
  assert.deepEqual(
    result.notifications.map((item) => item.type),
    ['TASK_REMINDER', 'TASK_REMINDER'],
  );
  assert.equal(result.taskUpdates.length, 2);
  assert.ok(result.taskFinds[0].dueAt);
  assert.ok(result.taskFinds[1].reminderAt);
  assert.ok(result.contexts.every((id) => id === workspaceId));
});

test('task reminder claim prevents duplicate notification when another run already claimed it', async (t) => {
  const task = {
    kind: 'due',
    _id: taskId,
    title: 'Already claimed',
    assignedTo: userId,
    dueAt: new Date(Date.now() + 60_000),
  };

  const result = setup(t, {
    tasks: [task],
    claimResult: { modifiedCount: 0 },
  });

  await runFollowupJob();

  assert.equal(result.taskUpdates.length, 1);
  assert.equal(result.notifications.length, 0);
});

test('failed task notification rolls back only its reminder claim and propagates the error', async (t) => {
  const task = {
    kind: 'due',
    _id: taskId,
    title: 'Notification failure',
    assignedTo: userId,
    dueAt: new Date(Date.now() + 60_000),
  };
  const failure = new Error('notification store unavailable');
  const result = setup(t, {
    tasks: [task],
    create: async () => { throw failure; },
  });

  await assert.rejects(runFollowupJob(), failure);

  assert.equal(result.taskUpdates.length, 2);
  assert.equal(result.taskUpdates[1].filter.dueReminderSentAt instanceof Date, true);
  assert.equal(result.taskUpdates[1].update.$set.dueReminderSentAt, null);
});

test('activity reminder is claimed once and notified in the active workspace', async (t) => {
  const activity = {
    _id: activityId,
    subject: 'Calendar activity',
    scheduledAt: new Date(),
    assignedTo: userId,
    reminderAt: new Date(Date.now() - 60_000),
    reminderClaimedAt: null,
  };
  const result = setup(t, { activities: [activity] });

  await runActivityReminders();

  assert.equal(result.activityFinds.length, 1);
  assert.equal(result.activityFinds[0].reminderEnabled, true);
  assert.deepEqual(result.activityFinds[0].status, { $nin: ['COMPLETED', 'CANCELLED'] });
  assert.equal(result.activityUpdates.length, 1);
  assert.equal(result.activityUpdates[0].filter.reminderClaimedAt, null);
  assert.equal(result.activityUpdates[0].update.$set.reminderSent, true);
  assert.equal(result.notifications.length, 1);
  assert.equal(result.notifications[0].type, 'ACTIVITY_REMINDER');
  assert.ok(result.contexts.every((id) => id === workspaceId));
});

test('failed activity notification rolls back its matching claim and propagates the error', async (t) => {
  const activity = {
    _id: activityId,
    subject: 'Activity failure',
    assignedTo: userId,
    reminderAt: new Date(Date.now() - 60_000),
    reminderClaimedAt: null,
  };
  const failure = new Error('activity notification failed');
  const result = setup(t, {
    activities: [activity],
    create: async () => { throw failure; },
  });

  await assert.rejects(runActivityReminders(), failure);

  assert.equal(result.activityUpdates.length, 2);
  assert.equal(result.activityUpdates[1].filter.reminderClaimedAt instanceof Date, true);
  assert.equal(result.activityUpdates[1].update.$set.reminderSent, false);
  assert.equal(result.activityUpdates[1].update.$set.reminderClaimedAt, null);
});
