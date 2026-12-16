'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Task = require('../models/Task');
const controller = require('./task.controller');

const ID = '64b0000000000000000000c1';
const USER_ID = '64b0000000000000000000c2';

let task;

const query = (value) => {
  const q = {
    populate: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const run = (body = {}) => new Promise((resolve) => {
  const req = {
    params: { id: ID },
    body,
    user: { _id: USER_ID, workspace: 'w1' },
  };

  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      resolve({ status: this.code || 200, payload });
      return this;
    },
  };

  controller.update(req, res, (error) => {
    resolve({ status: error?.statusCode, error });
  });
});

beforeEach(() => {
  task = {
    _id: ID,
    title: 'Reminder regression test',
    description: '',
    status: 'COMPLETED',
    priority: 'MEDIUM',
    startAt: null,
    dueAt: null,
    reminderEnabled: true,
    reminderAt: new Date('2026-12-16T10:00:00.000Z'),
    assignedTo: null,
    lead: null,
    company: null,
    contact: null,
    opportunity: null,
    dueReminderSentAt: new Date('2026-12-15T10:00:00.000Z'),
    reminderSentAt: new Date('2026-12-15T10:00:00.000Z'),
    completedAt: new Date('2026-12-15T10:00:00.000Z'),
    cancelledAt: null,
    async save() {
      return this;
    },
  };

  Task.findOne = () => Promise.resolve(task);
  Task.findById = () => query(task);
});

test('status change resets custom and due-soon task reminder claims', async () => {
  const result = await run({ status: 'PENDING' });

  assert.equal(result.status, 200);
  assert.equal(task.status, 'PENDING');
  assert.equal(task.reminderSentAt, null);
  assert.equal(task.dueReminderSentAt, null);
  assert.equal(task.completedAt, null);
});

test('unrelated task update preserves existing reminder claims when status is unchanged', async () => {
  const result = await run({ title: 'Updated title' });

  assert.equal(result.status, 200);
  assert.equal(task.title, 'Updated title');
  assert.equal(task.status, 'COMPLETED');
  assert.ok(task.reminderSentAt instanceof Date);
  assert.ok(task.dueReminderSentAt instanceof Date);
});
