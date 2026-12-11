'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const controller = require('./invoice.controller');

const ID = '64b0000000000000000000c1';
const chain = (value) => { const q = { select: () => q, populate: () => q, sort: () => q, lean: () => q, session: () => q, then: (ok, fail) => Promise.resolve(value).then(ok, fail) }; return q; };

let tx; let writes;
const invoiceDoc = (fields = {}) => ({
  _id: ID, status: 'SENT', amountPaid: 0, grandTotal: 1000, currency: 'INR', company: 'co', contact: 'ct', owner: 'ow',
  async populate() { return this; }, async save() { writes.saves += 1; return this; }, $session(s) { this.boundSession = s; },
  ...fields,
});

beforeEach(() => {
  writes = { saves: 0, payments: [], updates: [] };
  tx = { started: 0, ended: 0, inTx: false };
  mongoose.startSession = async () => { tx.started += 1; return { withTransaction: async (fn) => { tx.inTx = true; try { await fn(); } finally { tx.inTx = false; } }, endSession: async () => { tx.ended += 1; } }; };
  Payment.findOne = () => chain(null); // payment-number lookup
  Payment.create = async (docs, options) => { writes.payments.push({ docs, session: !!options?.session, inTx: tx.inTx }); return docs; };
  Invoice.findOneAndUpdate = async (filter, update, options) => {
    writes.updates.push({ filter, update, session: !!options?.session });
    return invoiceDoc({ amountPaid: update.$set.amountPaid });
  };
});

const run = (handler, { id = ID, body = {} }) => new Promise((resolve) => {
  const req = { params: { id }, body, user: { _id: 'u1', workspace: 'w1' } };
  const res = { status(code) { this.code = code; return this; }, json(payload) { resolve({ status: this.code || 200, payload }); return this; } };
  handler(req, res, (error) => resolve({ status: error?.statusCode, error }));
});

// ---- C2: PATCH /invoices/:id/payment ----
test('higher amountPaid records the difference as a COMPLETED payment in one transaction', async () => {
  Invoice.findById = () => chain(invoiceDoc({ amountPaid: 200 }));
  const result = await run(controller.payment, { body: { amountPaid: 1000 } });
  assert.equal(result.status, 200);
  assert.deepEqual(writes.updates[0].filter, { _id: ID, status: { $ne: 'CANCELLED' }, amountPaid: 200 });
  assert.deepEqual(writes.updates[0].update, { $set: { amountPaid: 1000 } });
  assert.equal(writes.updates[0].session, true);
  const [payment] = writes.payments[0].docs;
  assert.equal(payment.amount, 800);
  assert.equal(payment.status, 'COMPLETED');
  assert.equal(payment.invoice, ID);
  assert.match(payment.paymentNumber, /^PAY-\d{4}-\d{5}$/);
  assert.equal(writes.payments[0].inTx, true);
  assert.equal(result.payload.data.status, 'PAID');
  assert.ok(result.payload.data.boundSession, 'status save is bound to the transaction session');
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('equal amountPaid changes nothing', async () => {
  Invoice.findById = () => chain(invoiceDoc({ amountPaid: 300 }));
  assert.equal((await run(controller.payment, { body: { amountPaid: 300 } })).status, 200);
  assert.deepEqual([tx.started, writes.payments.length, writes.updates.length, writes.saves], [0, 0, 0, 0]);
});

test('lower amountPaid returns 409 USE_PAYMENT_CANCEL without writing', async () => {
  Invoice.findById = () => chain(invoiceDoc({ amountPaid: 300 }));
  const result = await run(controller.payment, { body: { amountPaid: 100 } });
  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'USE_PAYMENT_CANCEL');
  assert.deepEqual([tx.started, writes.payments.length, writes.saves], [0, 0, 0]);
});

test('concurrent change to amountPaid returns 409 and records no payment', async () => {
  Invoice.findById = () => chain(invoiceDoc({ amountPaid: 200 }));
  Invoice.findOneAndUpdate = async () => null;
  const result = await run(controller.payment, { body: { amountPaid: 500 } });
  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'INVOICE_CONFLICT');
  assert.equal(writes.payments.length, 0);
  assert.equal(tx.ended, tx.started);
});

test('duplicate payment number retries the whole transaction', async () => {
  Invoice.findById = () => chain(invoiceDoc());
  let failures = 1;
  Payment.create = async (docs, options) => {
    if (failures-- > 0) throw Object.assign(new Error('dup'), { code: 11000, keyPattern: { paymentNumber: 1 } });
    writes.payments.push({ docs, session: !!options?.session });
    return docs;
  };
  assert.equal((await run(controller.payment, { body: { amountPaid: 400 } })).status, 200);
  assert.deepEqual([tx.started, tx.ended, writes.payments.length], [2, 2, 1]);
});

test('duplicate payment number gives up after 3 transactions', async () => {
  Invoice.findById = () => chain(invoiceDoc());
  Payment.create = async () => { throw Object.assign(new Error('dup'), { code: 11000, keyPattern: { paymentNumber: 1 } }); };
  const result = await run(controller.payment, { body: { amountPaid: 400 } });
  assert.equal(result.error.code, 11000);
  assert.deepEqual([tx.started, tx.ended], [3, 3]);
});

test('cancelled invoice and over-total amounts are still rejected', async () => {
  Invoice.findById = () => chain(invoiceDoc({ status: 'CANCELLED' }));
  assert.equal((await run(controller.payment, { body: { amountPaid: 10 } })).status, 400);
  Invoice.findById = () => chain(invoiceDoc());
  assert.equal((await run(controller.payment, { body: { amountPaid: 5000 } })).status, 400);
  assert.equal(tx.started, 0);
});

// ---- C2b: create / update / status ----
test('create rejects manual PAID / PARTIALLY_PAID status', async () => {
  for (const status of ['PAID', 'PARTIALLY_PAID']) {
    const result = await run(controller.create, { body: { invoiceNumber: 'INV-T-1', status } });
    assert.equal(result.status, 400);
    assert.equal(result.error.code, 'INVOICE_STATUS_DERIVED');
  }
});

test('create ignores client amountPaid', async () => {
  let created;
  Invoice.create = async (payload) => { created = payload; return invoiceDoc(payload); };
  await run(controller.create, { body: { invoiceNumber: 'INV-T-2', amountPaid: 500, status: 'DRAFT' } });
  assert.ok(created, 'invoice was created');
  assert.equal(Number(created.amountPaid || 0), 0);
});

const runUpdate = async (existing, body) => {
  let updateData;
  Invoice.findById = () => chain(invoiceDoc(existing));
  Invoice.findByIdAndUpdate = (id, data) => { updateData = data; return chain({ _id: id, ...data }); };
  const result = await run(controller.update, { body });
  return { result, updateData };
};

test('update rejects changing status to PAID / PARTIALLY_PAID', async () => {
  for (const status of ['PAID', 'PARTIALLY_PAID']) {
    const { result, updateData } = await runUpdate({ status: 'SENT' }, { status });
    assert.equal(result.status, 400); // factory update responds itself instead of calling next()
    assert.equal(result.payload.code, 'INVOICE_STATUS_DERIVED');
    assert.equal(updateData, undefined);
  }
});

test('update ignores amountPaid and the unchanged status the edit form re-sends', async () => {
  const { result, updateData } = await runUpdate({ status: 'PAID', amountPaid: 1000 }, { notes: 'n', amountPaid: 5, balanceDue: 1, status: 'PAID' });
  assert.equal(result.status, 200);
  assert.equal(updateData.notes, 'n');
  assert.equal('amountPaid' in updateData, false);
  assert.equal('balanceDue' in updateData, false);
  assert.equal('status' in updateData, false);
});

test('update keeps other valid status changes', async () => {
  const { result, updateData } = await runUpdate({ status: 'DRAFT' }, { status: 'SENT' });
  assert.equal(result.status, 200);
  assert.equal(updateData.status, 'SENT');
});

test('PATCH status rejects PAID / PARTIALLY_PAID but allows other statuses', async () => {
  for (const status of ['PAID', 'PARTIALLY_PAID']) {
    Invoice.findById = () => chain(invoiceDoc());
    const result = await run(controller.status, { body: { status } });
    assert.equal(result.status, 400);
    assert.equal(result.error.code, 'INVOICE_STATUS_DERIVED');
  }
  Invoice.findById = () => chain(invoiceDoc({ status: 'DRAFT' }));
  assert.equal((await run(controller.status, { body: { status: 'SENT' } })).status, 200);
  assert.equal(writes.saves, 1);
});
