'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const Invoice = require('../models/Invoice');
const controller = require('./payment.controller');

const INVOICE_ID = '64b0000000000000000000c1';
const PAYMENT_ID = '64b0000000000000000000c2';

const chain = (value) => {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    lean: () => q,
    session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

let tx;
let writes;
let invoice;

const run = (body) => new Promise((resolve) => {
  const req = {
    body,
    user: { _id: '64b0000000000000000000c3', workspace: 'workspace-1' },
  };
  const res = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      resolve({ status: this.statusCode || 200, payload });
      return this;
    },
  };
  controller.create(req, res, (error) => {
    resolve({ status: error?.statusCode || 500, error });
  });
});

const runCancel = (id = PAYMENT_ID) => new Promise((resolve) => {
  const req = {
    params: { id },
    user: { _id: '64b0000000000000000000c3', workspace: 'workspace-1' },
  };
  const res = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      resolve({ status: this.statusCode || 200, payload });
      return this;
    },
  };
  controller.cancel(req, res, (error) => {
    resolve({ status: error?.statusCode || 500, error });
  });
});

beforeEach(() => {
  tx = { started: 0, ended: 0, inTransaction: false };
  writes = { invoiceUpdates: [], paymentCreates: [] };

  invoice = {
    _id: INVOICE_ID,
    status: 'SENT',
    amountPaid: 200,
    grandTotal: 1000,
    currency: 'INR',
    company: 'company-1',
    contact: 'contact-1',
    owner: 'owner-1',
  };

  mongoose.startSession = async () => {
    tx.started += 1;
    return {
      withTransaction: async (callback) => {
        tx.inTransaction = true;
        try {
          await callback();
        } finally {
          tx.inTransaction = false;
        }
      },
      endSession: async () => { tx.ended += 1; },
    };
  };

  Invoice.findById = () => chain(invoice);

  Invoice.findOneAndUpdate = async (filter, update, options) => {
    writes.invoiceUpdates.push({
      filter,
      update,
      session: !!options?.session,
      inTransaction: tx.inTransaction,
    });
    return {
      ...invoice,
      amountPaid: update.$set.amountPaid,
      balanceDue: update.$set.balanceDue,
      status: update.$set.status,
    };
  };

  Payment.findOne = () => chain(null);

  Payment.create = async (documents, options) => {
    writes.paymentCreates.push({
      documents,
      session: !!options?.session,
      inTransaction: tx.inTransaction,
    });
    return documents.map((document) => ({
      ...document,
      _id: PAYMENT_ID,
    }));
  };

  Payment.findById = () => chain({
    _id: PAYMENT_ID,
    paymentNumber: 'PAY-TEST-00001',
  });
});

test('completed payment updates invoice and creates ledger entry in one transaction', async () => {
  const result = await run({
    invoice: INVOICE_ID,
    amount: 300,
    paymentMethod: 'UPI',
  });

  assert.equal(result.status, 201);
  assert.equal(writes.invoiceUpdates.length, 1);
  assert.equal(writes.paymentCreates.length, 1);

  const update = writes.invoiceUpdates[0];
  assert.equal(update.filter._id, INVOICE_ID);
  assert.equal(update.filter.amountPaid, 200);
  assert.equal(update.filter.grandTotal, 1000);
  assert.equal(update.session, true);
  assert.equal(update.inTransaction, true);
  assert.deepEqual(update.update.$set, {
    amountPaid: 500,
    balanceDue: 500,
    status: 'PARTIALLY_PAID',
  });

  const created = writes.paymentCreates[0];
  assert.equal(created.session, true);
  assert.equal(created.inTransaction, true);
  assert.equal(created.documents[0].amount, 300);
  assert.equal(created.documents[0].status, 'COMPLETED');
  assert.equal(created.documents[0].invoice, INVOICE_ID);
  assert.match(created.documents[0].paymentNumber, /^PAY-\d{4}-\d{5}$/);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('pending payment creates a record without changing invoice totals', async () => {
  const result = await run({
    invoice: INVOICE_ID,
    amount: 100,
    paymentMethod: 'BANK_TRANSFER',
    status: 'PENDING',
  });

  assert.equal(result.status, 201);
  assert.equal(writes.invoiceUpdates.length, 0);
  assert.equal(writes.paymentCreates.length, 1);
  assert.equal(writes.paymentCreates[0].documents[0].status, 'PENDING');
  assert.equal(writes.paymentCreates[0].inTransaction, true);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('concurrent invoice change returns 409 without creating payment', async () => {
  Invoice.findOneAndUpdate = async () => null;

  const result = await run({
    invoice: INVOICE_ID,
    amount: 300,
    paymentMethod: 'UPI',
  });

  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'INVOICE_CONFLICT');
  assert.equal(writes.paymentCreates.length, 0);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('duplicate payment number retries the complete transaction', async () => {
  let failures = 1;

  Payment.create = async (documents, options) => {
    if (failures-- > 0) {
      throw Object.assign(new Error('Duplicate payment number'), {
        code: 11000,
        keyPattern: { paymentNumber: 1 },
      });
    }
    writes.paymentCreates.push({
      documents,
      session: !!options?.session,
      inTransaction: tx.inTransaction,
    });
    return documents.map((document) => ({
      ...document,
      _id: PAYMENT_ID,
    }));
  };

  const result = await run({
    invoice: INVOICE_ID,
    amount: 300,
    paymentMethod: 'UPI',
  });

  assert.equal(result.status, 201);
  assert.deepEqual([tx.started, tx.ended], [2, 2]);
  assert.equal(writes.invoiceUpdates.length, 2);
  assert.equal(writes.paymentCreates.length, 1);
  assert.equal(writes.paymentCreates[0].inTransaction, true);
});

test('overpayment is rejected before transaction starts', async () => {
  const result = await run({
    invoice: INVOICE_ID,
    amount: 900,
    paymentMethod: 'UPI',
  });

  assert.equal(result.status, 400);
  assert.equal(result.error.code, 'PAYMENT_EXCEEDS_BALANCE');
  assert.deepEqual([tx.started, tx.ended], [0, 0]);
  assert.equal(writes.paymentCreates.length, 0);
});


test('completed payment cancellation restores invoice and updates ledger in one transaction', async () => {
  const payment = {
    _id: PAYMENT_ID,
    invoice: INVOICE_ID,
    amount: 300,
    status: 'COMPLETED',
  };
  const paymentWrites = [];

  Payment.findById = () => chain(payment);
  Payment.findOneAndUpdate = async (filter, update, options) => {
    paymentWrites.push({ filter, update, session: !!options?.session, inTransaction: tx.inTransaction });
    return { ...payment, ...update.$set };
  };
  Invoice.findById = () => chain(invoice);
  Invoice.findOneAndUpdate = async (filter, update, options) => {
    writes.invoiceUpdates.push({ filter, update, session: !!options?.session, inTransaction: tx.inTransaction });
    return { ...invoice, ...update.$set };
  };

  const result = await runCancel();

  assert.equal(result.status, 200);
  assert.equal(paymentWrites.length, 1);
  assert.equal(paymentWrites[0].filter.status, 'COMPLETED');
  assert.equal(paymentWrites[0].update.$set.status, 'CANCELLED');
  assert.equal(paymentWrites[0].session, true);
  assert.equal(paymentWrites[0].inTransaction, true);

  assert.equal(writes.invoiceUpdates.length, 1);
  assert.equal(writes.invoiceUpdates[0].filter.amountPaid, 200);
  assert.equal(writes.invoiceUpdates[0].filter.grandTotal, 1000);
  assert.equal(writes.invoiceUpdates[0].filter.status, 'SENT');
  assert.equal(writes.invoiceUpdates[0].update.$set.amountPaid, 0);
  assert.equal(writes.invoiceUpdates[0].update.$set.balanceDue, 1000);
  assert.equal(writes.invoiceUpdates[0].update.$set.status, 'SENT');
  assert.equal(writes.invoiceUpdates[0].session, true);
  assert.equal(writes.invoiceUpdates[0].inTransaction, true);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('cancelling payment preserves an already-cancelled invoice status', async () => {
  const payment = {
    _id: PAYMENT_ID,
    invoice: INVOICE_ID,
    amount: 300,
    status: 'COMPLETED',
  };
  invoice.status = 'CANCELLED';

  Payment.findById = () => chain(payment);
  Payment.findOneAndUpdate = async (_filter, update) => ({
    ...payment,
    ...update.$set,
  });
  Invoice.findById = () => chain(invoice);
  Invoice.findOneAndUpdate = async (filter, update, options) => {
    writes.invoiceUpdates.push({ filter, update, session: !!options?.session });
    return { ...invoice, ...update.$set };
  };

  const result = await runCancel();

  assert.equal(result.status, 200);
  assert.equal(writes.invoiceUpdates.length, 1);
  assert.equal(writes.invoiceUpdates[0].filter.status, 'CANCELLED');
  assert.equal(writes.invoiceUpdates[0].update.$set.status, 'CANCELLED');
  assert.equal(writes.invoiceUpdates[0].update.$set.amountPaid, 0);
});

test('cancelling a pending payment does not change invoice totals', async () => {
  const payment = {
    _id: PAYMENT_ID,
    invoice: INVOICE_ID,
    amount: 100,
    status: 'PENDING',
  };
  let paymentWrite;

  Payment.findById = () => chain(payment);
  Payment.findOneAndUpdate = async (filter, update, options) => {
    paymentWrite = { filter, update, session: !!options?.session, inTransaction: tx.inTransaction };
    return { ...payment, ...update.$set };
  };

  const result = await runCancel();

  assert.equal(result.status, 200);
  assert.equal(paymentWrite.filter.status, 'PENDING');
  assert.equal(paymentWrite.update.$set.status, 'CANCELLED');
  assert.equal(paymentWrite.session, true);
  assert.equal(paymentWrite.inTransaction, true);
  assert.equal(writes.invoiceUpdates.length, 0);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});

test('concurrent payment cancellation returns 409 without changing invoice', async () => {
  const payment = {
    _id: PAYMENT_ID,
    invoice: INVOICE_ID,
    amount: 300,
    status: 'COMPLETED',
  };

  Payment.findById = () => chain(payment);
  Payment.findOneAndUpdate = async () => null;

  const result = await runCancel();

  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'PAYMENT_CONFLICT');
  assert.equal(writes.invoiceUpdates.length, 0);
  assert.deepEqual([tx.started, tx.ended], [1, 1]);
});
