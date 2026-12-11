'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const User = require('../models/User');
const Workspace = require('../models/Workspace');
const Role = require('../models/Role');
const auth = require('../services/auth.service');
const controller = require('./user.controller');

const WS = '64b000000000000000000001';
const ids = { caller: '64b0000000000000000000a1', target: '64b0000000000000000000b2' };
const role = (name, extra = {}) => ({ _id: `${name}-id`, name, isActive: true, permissions: [], ...extra });
const chain = (value) => { const q = { select: () => q, populate: () => q, session: () => q, then: (ok, fail) => Promise.resolve(value).then(ok, fail) }; return q; };

let calls; let filters; let revoked; let tx; let activeSuperAdmins;
beforeEach(() => {
  calls = { updated: 0, deleted: 0 };
  filters = {}; revoked = 0;
  auth.revokeUserTokens = async () => { revoked += 1; };
  User.findOneAndUpdate = (filter) => { calls.updated += 1; filters.update = filter; return chain({ _id: ids.target }); };
  User.deleteOne = async (filter, options) => { calls.deleted += 1; filters.delete = filter; filters.deleteOptions = options; return { deletedCount: 1 }; };
  // Fake session: records transaction use; tx.fail simulates a failed/aborted transaction.
  tx = { started: 0, ended: 0, locks: [], counts: [], fail: null, inTx: false };
  activeSuperAdmins = { [WS]: 1 };
  mongoose.startSession = async () => { tx.started += 1; return { withTransaction: async (fn) => { tx.inTx = true; try { await fn(); if (tx.fail) throw tx.fail; } finally { tx.inTx = false; } }, endSession: async () => { tx.ended += 1; } }; };
  Workspace.updateOne = async (filter, update, options) => { tx.locks.push({ filter, update, session: !!options?.session, inTx: tx.inTx }); return { matchedCount: 1 }; };
  User.countDocuments = (filter) => { tx.counts.push(filter); return chain(activeSuperAdmins[filter.workspace] || 0); };
  Role.findById = async (id) => role(String(id).replace(/-id$/, ''));
});

const targetWithRole = (name, extra = {}) => { User.findOne = () => chain({ _id: ids.target, role: role(name), ...extra }); };

// Resolves with { status, error } once the handler responds or calls next(err).
const run = (handler, { callerRole, id = ids.target, body = {} }) => new Promise((resolve) => {
  const req = { params: { id }, body, user: { _id: ids.caller, workspace: WS, role: role(callerRole, { permissions: ['USERS:UPDATE', 'USERS:DELETE'] }) } };
  const res = { status(code) { this.code = code; return this; }, json() { resolve({ status: this.code }); return this; } };
  handler(req, res, (error) => resolve({ status: error?.statusCode, error }));
});

for (const protectedRole of ['ADMIN', 'SUPER_ADMIN']) {
  for (const callerRole of ['ADMIN', 'MANAGER']) {
    test(`${callerRole} cannot demote, deactivate or delete a ${protectedRole}`, async () => {
      targetWithRole(protectedRole);
      for (const body of [{ role: 'SALES-id' }, { isActive: false }, { name: 'x' }]) {
        const result = await run(controller.update, { callerRole, body });
        assert.equal(result.status, 403);
        assert.equal(result.error.code, 'USER_MANAGEMENT_DENIED');
      }
      assert.equal((await run(controller.remove, { callerRole })).status, 403);
      assert.deepEqual(calls, { updated: 0, deleted: 0 });
    });
  }
}

test('SUPER_ADMIN can still manage ADMIN accounts', async () => {
  targetWithRole('ADMIN');
  assert.equal((await run(controller.update, { callerRole: 'SUPER_ADMIN', body: { isActive: false } })).status, 200);
  assert.equal((await run(controller.remove, { callerRole: 'SUPER_ADMIN' })).status, 200);
  assert.deepEqual(calls, { updated: 1, deleted: 1 });
});

test('non-protected users remain manageable by USERS holders', async () => {
  targetWithRole('SALES');
  assert.equal((await run(controller.update, { callerRole: 'MANAGER', body: { isActive: false } })).status, 200);
  assert.equal((await run(controller.remove, { callerRole: 'MANAGER' })).status, 200);
});

test('non-SUPER_ADMIN cannot escalate a user to ADMIN via request body', async () => {
  targetWithRole('SALES');
  const result = await run(controller.update, { callerRole: 'ADMIN', body: { role: 'ADMIN-id' } });
  assert.equal(result.status, 403);
  assert.equal(calls.updated, 0);
});

test('ADMIN can edit own profile but not deactivate self', async () => {
  targetWithRole('ADMIN');
  assert.equal((await run(controller.update, { callerRole: 'ADMIN', id: ids.caller, body: { name: 'Me' } })).status, 200);
  assert.equal((await run(controller.update, { callerRole: 'ADMIN', id: ids.caller, body: { isActive: false } })).status, 400);
});

test('missing target in workspace returns 404 without update', async () => {
  User.findOne = () => chain(null);
  assert.equal((await run(controller.update, { callerRole: 'SUPER_ADMIN', body: { name: 'x' } })).status, 404);
  assert.equal(calls.updated, 0);
});

test('update and delete writes are conditioned on workspace and the checked role', async () => {
  targetWithRole('SALES');
  assert.equal((await run(controller.update, { callerRole: 'MANAGER', body: { name: 'x' } })).status, 200);
  assert.deepEqual(filters.update, { _id: ids.target, workspace: WS, role: 'SALES-id' });
  assert.equal((await run(controller.remove, { callerRole: 'MANAGER' })).status, 200);
  assert.deepEqual(filters.delete, { _id: ids.target, workspace: WS, role: 'SALES-id' });
  assert.equal(revoked, 1);
});

test('update returns 409 when the target role changes between check and write', async () => {
  targetWithRole('SALES');
  User.findOneAndUpdate = () => chain(null); // role no longer matches the checked role
  const result = await run(controller.update, { callerRole: 'MANAGER', body: { isActive: false } });
  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'USER_CONFLICT');
  assert.equal(revoked, 0);
});

test('delete returns 409 when the target role changes between check and write', async () => {
  targetWithRole('SALES');
  User.deleteOne = async () => ({ deletedCount: 0 }); // role no longer matches the checked role
  const result = await run(controller.remove, { callerRole: 'MANAGER' });
  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'USER_CONFLICT');
  assert.equal(revoked, 0);
});

// ---- Last active SUPER_ADMIN protection ----
const SA = { callerRole: 'SUPER_ADMIN' };
const removals = {
  demotion: () => run(controller.update, { ...SA, body: { role: 'SALES-id' } }),
  deactivation: () => run(controller.update, { ...SA, body: { isActive: false } }),
  deletion: () => run(controller.remove, SA),
};

for (const [name, attempt] of Object.entries(removals)) {
  test(`${name} of the last active SUPER_ADMIN returns 409 without writing or revoking`, async () => {
    targetWithRole('SUPER_ADMIN');
    const result = await attempt();
    assert.equal(result.status, 409);
    assert.equal(result.error.code, 'LAST_SUPER_ADMIN');
    assert.equal(calls.updated + calls.deleted, 0);
    assert.equal(revoked, 0);
    assert.deepEqual(tx.locks.map((l) => [l.filter, l.session, l.inTx]), [[{ _id: WS }, true, true]]);
    assert.deepEqual(tx.counts, [{ workspace: WS, role: 'SUPER_ADMIN-id', isActive: true }]);
    assert.equal(tx.ended, tx.started);
  });

  test(`${name} of a SUPER_ADMIN succeeds when another active SUPER_ADMIN remains`, async () => {
    targetWithRole('SUPER_ADMIN');
    activeSuperAdmins[WS] = 2;
    assert.equal((await attempt()).status, 200);
    assert.equal(calls.updated + calls.deleted, 1);
    assert.equal(tx.started, 1);
    assert.equal(revoked, name === 'demotion' ? 0 : 1);
  });

  test(`${name} counts only the caller's workspace`, async () => {
    targetWithRole('SUPER_ADMIN');
    activeSuperAdmins = { [WS]: 1, '64b000000000000000000002': 5 }; // other workspace has many
    assert.equal((await attempt()).status, 409);
    assert.ok(tx.counts.every((f) => f.workspace === WS));
  });
}

test('delete passes the transaction session and revokes tokens only after commit', async () => {
  targetWithRole('SUPER_ADMIN');
  activeSuperAdmins[WS] = 2;
  let revokedDuringTx = false;
  auth.revokeUserTokens = async () => { revoked += 1; revokedDuringTx = tx.inTx; };
  assert.equal((await run(controller.remove, SA)).status, 200);
  assert.ok(filters.deleteOptions?.session);
  assert.equal(revokedDuringTx, false);
});

for (const [name, attempt] of Object.entries(removals)) {
  test(`${name}: transaction failure propagates and skips token revocation`, async () => {
    targetWithRole('SUPER_ADMIN');
    activeSuperAdmins[WS] = 2;
    tx.fail = Object.assign(new Error('commit failed'), { statusCode: 500 });
    const result = await attempt();
    assert.equal(result.status, 500);
    assert.equal(revoked, 0);
    assert.equal(tx.ended, 1);
  });
}

test('operations that keep SUPER_ADMIN status skip the transaction', async () => {
  targetWithRole('SUPER_ADMIN');
  assert.equal((await run(controller.update, { ...SA, body: { name: 'Renamed' } })).status, 200);
  assert.equal((await run(controller.update, { ...SA, body: { role: 'SUPER_ADMIN-id' } })).status, 200);
  targetWithRole('SUPER_ADMIN', { isActive: false });
  assert.equal((await run(controller.remove, SA)).status, 200); // inactive SUPER_ADMIN is not an active admin
  targetWithRole('SALES');
  assert.equal((await run(controller.update, { callerRole: 'MANAGER', body: { isActive: false } })).status, 200);
  assert.equal(tx.started, 0);
});
