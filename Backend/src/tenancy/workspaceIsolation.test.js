'use strict';

// End-to-end workspace isolation proof without a database.
//
// Real app models (with the globally installed tenant plugin) are exercised through
// Mongoose's real Query.exec / execPre dispatch. Only the final driver step
// (Query.prototype._find, _findOne, ...) is replaced by an in-memory store that
// evaluates the *final* filter after every pre-hook has run. If a tenant hook were
// missing or mis-wired, the stored foreign-workspace records would leak here.

const { test, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

require('../app'); // installs the tenant plugin and registers every model
const tenantContext = require('./context');
const automationController = require('../controllers/automation.controller');

const Lead = mongoose.model('Lead');
const Contact = mongoose.model('Contact');
const Company = mongoose.model('Company');
const Opportunity = mongoose.model('Opportunity');
const User = mongoose.model('User');
const Automation = mongoose.model('Automation');
const AutomationExecution = mongoose.model('AutomationExecution');

const oid = () => new mongoose.Types.ObjectId();
const WS_SIVA = oid(); // Workspace A: pre-existing data that must stay private and unchanged
const WS_B = oid(); // Workspace B: a newly created workspace

const ids = {
  userA: oid(), userB: oid(),
  leadA: oid(), leadB: oid(),
  companyA: oid(), companyB: oid(),
  contactA: oid(), contactB: oid(),
  automationA: oid(), automationB: oid(),
};

const seed = () => ({
  users: [
    { _id: ids.userA, workspace: WS_SIVA, name: 'Siva', email: 'siva@example.com' },
    { _id: ids.userB, workspace: WS_B, name: 'Bob', email: 'bob@example.com' },
  ],
  leads: [
    { _id: ids.leadA, workspace: WS_SIVA, name: 'Siva lead', email: 'shared@example.com', status: 'NEW' },
    { _id: ids.leadB, workspace: WS_B, name: 'B lead', email: 'shared@example.com', status: 'NEW' },
  ],
  companies: [
    { _id: ids.companyA, workspace: WS_SIVA, name: 'Siva Co' },
    { _id: ids.companyB, workspace: WS_B, name: 'B Co' },
  ],
  contacts: [
    { _id: ids.contactA, workspace: WS_SIVA, firstName: 'Ann', company: ids.companyA },
    { _id: ids.contactB, workspace: WS_B, firstName: 'Ben', company: ids.companyB },
  ],
  automations: [
    { _id: ids.automationA, workspace: WS_SIVA, name: 'A auto', module: 'LEAD', isDeleted: false, trigger: { event: 'LEAD_CREATED' }, actions: [] },
    { _id: ids.automationB, workspace: WS_B, name: 'B auto', module: 'LEAD', isDeleted: false, trigger: { event: 'LEAD_CREATED' }, actions: [] },
  ],
});

let db;
beforeEach(() => { db = seed(); });

// ---------------------------------------------------------------------------
// Minimal in-memory evaluator for the filters the tenant plugin produces.
// ---------------------------------------------------------------------------
const isOperatorObject = (value) => value && typeof value === 'object' && !Array.isArray(value)
  && value._bsontype !== 'ObjectId' && Object.keys(value).some((key) => key.startsWith('$'));
const same = (a, b) => a != null && b != null && String(a) === String(b);
const matches = (doc, filter = {}) => Object.entries(filter).every(([key, condition]) => {
  if (key === '$and') return condition.every((part) => matches(doc, part));
  if (key === '$or') return condition.some((part) => matches(doc, part));
  const value = doc[key];
  if (isOperatorObject(condition)) {
    return Object.entries(condition).every(([op, arg]) => {
      if (op === '$in') return arg.some((item) => same(item, value));
      if (op === '$ne') return !same(arg, value);
      if (op === '$exists') return (value !== undefined) === Boolean(arg);
      throw new Error(`Unsupported operator in test store: ${op}`);
    });
  }
  return same(value, condition);
});
const rows = (query) => db[query.model.collection.name] || (db[query.model.collection.name] = []);
const found = (query) => rows(query).filter((doc) => matches(doc, query.getFilter()));
// Like Mongoose's castUpdate: plain top-level keys are applied as $set alongside $set itself.
const applyUpdate = (doc, update) => {
  const plain = Object.fromEntries(Object.entries(update).filter(([key]) => !key.startsWith('$')));
  Object.assign(doc, plain, update.$set || {});
};
const remove = (query, many) => {
  const hits = found(query);
  const doomed = many ? hits : hits.slice(0, 1);
  db[query.model.collection.name] = rows(query).filter((doc) => !doomed.includes(doc));
  return { acknowledged: true, deletedCount: doomed.length };
};
const update = (query, many) => {
  const hits = found(query);
  const targets = many ? hits : hits.slice(0, 1);
  targets.forEach((doc) => applyUpdate(doc, query.getUpdate()));
  return { acknowledged: true, matchedCount: targets.length, modifiedCount: targets.length };
};

const Q = mongoose.Query.prototype;
mock.method(Q, '_find', async function find() { return found(this).map((doc) => ({ ...doc })); });
mock.method(Q, '_findOne', async function findOne() { const [doc] = found(this); return doc ? { ...doc } : null; });
mock.method(Q, '_countDocuments', async function countDocuments() { return found(this).length; });
mock.method(Q, '_updateOne', async function updateOne() { return update(this, false); });
mock.method(Q, '_updateMany', async function updateMany() { return update(this, true); });
mock.method(Q, '_findOneAndUpdate', async function findOneAndUpdate() {
  const [doc] = found(this);
  if (!doc) return null;
  applyUpdate(doc, this.getUpdate());
  return { ...doc };
});
mock.method(Q, '_deleteOne', async function deleteOne() { return remove(this, false); });
mock.method(Q, '_deleteMany', async function deleteMany() { return remove(this, true); });
after(() => mock.restoreAll());

// Emulates an authenticated API request: runRequest + authenticate's setAuthenticatedUser.
const asUser = (user, fn) => new Promise((resolve, reject) => {
  tenantContext.runRequest(null, null, () => {
    tenantContext.setAuthenticatedUser(user);
    Promise.resolve().then(fn).then(resolve, reject);
  });
});
const asSiva = (fn) => asUser({ _id: ids.userA, workspace: WS_SIVA }, fn);
const asB = (fn) => asUser({ _id: ids.userB, workspace: WS_B }, fn);
const tenantOnly = (name) => ({ fn }) => fn.name === name;
const ignoreSchemaValidation = (error) => { if (error?.name !== 'ValidationError') throw error; };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

test('each workspace lists and searches only its own records', async () => {
  const sivaLeads = await asSiva(() => Lead.find({ email: 'shared@example.com' }).lean());
  const bLeads = await asB(() => Lead.find({ email: 'shared@example.com' }).lean());
  assert.deepEqual(sivaLeads.map((doc) => String(doc._id)), [String(ids.leadA)]);
  assert.deepEqual(bLeads.map((doc) => String(doc._id)), [String(ids.leadB)]);
  assert.equal(await asB(() => Lead.countDocuments({})), 1);
});

test('guessed foreign IDs are not readable (findById, findOne, exists, populate source)', async () => {
  await asB(async () => {
    assert.equal(await Lead.findById(ids.leadA).lean(), null);
    assert.equal(await Lead.findOne({ _id: ids.leadA }).lean(), null);
    assert.equal(await Lead.exists({ _id: ids.leadA }), null);
    assert.equal(await Company.findById(ids.companyA).lean(), null);
    assert.equal(await Contact.countDocuments({ _id: { $in: [ids.contactA, ids.contactB] } }), 1);
  });
  await asSiva(async () => {
    assert.equal(await Lead.findById(ids.leadB).lean(), null);
  });
});

test('users of another workspace are invisible once authenticated', async () => {
  const visibleToB = await asB(() => User.find({}).lean());
  assert.deepEqual(visibleToB.map((user) => String(user._id)), [String(ids.userB)]);
  assert.equal(await asB(() => User.findById(ids.userA).lean()), null);
});

test('tenant models fail closed when no workspace context exists', async () => {
  assert.deepEqual(await Lead.find({}).lean(), []);
  assert.deepEqual(await asUser({ _id: oid(), workspace: null }, () => Lead.find({}).lean()), []);
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

test('workspace B cannot update, move or delete Siva records; Siva data stays unchanged', async () => {
  const before = JSON.stringify(seed().leads[0]);
  await asB(async () => {
    const updated = await Lead.updateOne({ _id: ids.leadA }, { $set: { status: 'LOST', workspace: WS_B } });
    assert.equal(updated.matchedCount, 0);
    assert.equal(await Lead.findOneAndUpdate({ _id: ids.leadA }, { $set: { name: 'hijacked' } }), null);
    assert.equal((await Lead.updateMany({}, { $set: { status: 'BULK' } })).matchedCount, 1);
    assert.equal((await Lead.deleteOne({ _id: ids.leadA })).deletedCount, 0);
    assert.equal((await Lead.deleteMany({})).deletedCount, 1);
  });
  const siva = db.leads.find((doc) => same(doc._id, ids.leadA));
  assert.ok(siva, "Siva's lead must still exist");
  assert.equal(JSON.stringify(siva), before);
});

test('updates cannot re-assign a record to another workspace', async () => {
  await asSiva(async () => {
    await Lead.updateOne({ _id: ids.leadA }, { $set: { workspace: WS_B, status: 'QUALIFIED' } });
    await Lead.findOneAndUpdate({ _id: ids.leadA }, { workspace: WS_B, name: 'renamed' });
  });
  const siva = db.leads.find((doc) => same(doc._id, ids.leadA));
  assert.equal(String(siva.workspace), String(WS_SIVA));
  assert.equal(siva.status, 'QUALIFIED');
  assert.equal(siva.name, 'renamed');
});

// controllerFactory / crud.service pass the request body as a plain update object. The
// timestamps hook turns it into a mixed update ({...body, $set: {updatedAt}}) before the
// tenant hook runs, so plain keys must still be stripped and reference-checked.
test('plain request-body updates cannot smuggle foreign references or workspace changes', async () => {
  await asB(async () => {
    await assert.rejects(
      Contact.findByIdAndUpdate(ids.contactB, { company: ids.companyA, firstName: 'x' }, { new: true, runValidators: true }),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );
    await assert.rejects(
      Contact.updateOne({ _id: ids.contactB }, { company: ids.companyA }),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );
    const moved = Contact.findByIdAndUpdate(ids.contactB, { workspace: WS_SIVA, firstName: 'Renamed', company: ids.companyB });
    await moved.exec();
    assert.equal(moved.getUpdate().workspace, undefined);
  });
  const contactB = db.contacts.find((doc) => same(doc._id, ids.contactB));
  assert.equal(String(contactB.company), String(ids.companyB));
  assert.equal(String(contactB.workspace), String(WS_B));
  assert.equal(contactB.firstName, 'Renamed');
});

test('creates are stamped with the authenticated workspace, ignoring a forged one', async () => {
  const doc = new Contact({ firstName: 'Forged', workspace: WS_SIVA });
  await asB(() => doc.validate().catch(ignoreSchemaValidation));
  assert.equal(String(doc.workspace), String(WS_B));
});

test('a foreign-workspace document cannot be saved or deleted', async () => {
  const foreign = Contact.hydrate({ ...seed().contacts[0] });
  await asB(async () => {
    await assert.rejects(foreign.validate(), { code: 'WORKSPACE_MISMATCH' });
    await assert.rejects(foreign.deleteOne(), { code: 'WORKSPACE_MISMATCH' });
  });
});

test('cross-workspace references are rejected on create, update and insertMany', async () => {
  await asB(async () => {
    const contact = new Contact({ firstName: 'Linked', company: ids.companyA });
    await assert.rejects(contact.validate(), { code: 'INVALID_WORKSPACE_REFERENCE' });

    const own = new Contact({ firstName: 'Linked', company: ids.companyB });
    await own.validate().catch(ignoreSchemaValidation); // own-workspace reference passes the tenant check

    await assert.rejects(
      Contact.updateOne({ _id: ids.contactB }, { $set: { company: ids.companyA } }),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );
    await assert.rejects(
      Opportunity.findOneAndUpdate({ _id: oid() }, { $set: { lead: ids.leadA } }),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );
    await assert.rejects(
      Contact._middleware.execPre('insertMany', Contact, [[{ firstName: 'Bulk', company: ids.companyA }]], { filter: tenantOnly('enforceTenantOnInsertMany') }),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );
  });
  assert.equal(String(db.contacts.find((doc) => same(doc._id, ids.contactB)).company), String(ids.companyB));
});

test('SalesOrder create rejects foreign workspace references across every reference path', async () => {
  const SalesOrder = mongoose.model('SalesOrder');
  const referenceCases = [
    { field: 'items.product', model: 'Product' },
    { field: 'quotation', model: 'Quotation' },
    { field: 'opportunity', model: 'Opportunity' },
    { field: 'company', model: 'Company' },
    { field: 'contact', model: 'Contact' },
    { field: 'owner', model: 'User' },
    { field: 'createdBy', model: 'User' },
    { field: 'updatedBy', model: 'User' },
  ];

  const refs = Object.fromEntries(referenceCases.map(({ field, model }) => [
    field,
    {
      own: addRecord(model, WS_B),
      foreign: addRecord(model, WS_SIVA),
    },
  ]));

  await asB(async () => {
    for (const { field } of referenceCases) {
      const payload = {
        salesOrderNumber: `WS-B-${oid()}`,
        items: [{
          product: refs['items.product'].own,
          quantity: 1,
          unitPrice: 10,
        }],
        quotation: refs.quotation.own,
        opportunity: refs.opportunity.own,
        company: refs.company.own,
        contact: refs.contact.own,
        owner: refs.owner.own,
        createdBy: refs.createdBy.own,
        updatedBy: refs.updatedBy.own,
      };

      if (field === 'items.product') {
        payload.items[0].product = refs[field].foreign;
      } else {
        payload[field] = refs[field].foreign;
      }

      await assert.rejects(
        new SalesOrder(payload).validate(),
        { code: 'INVALID_WORKSPACE_REFERENCE' },
        `Foreign workspace reference must be rejected: ${field}`,
      );
    }
  });
});

test('filtered positional invoice product updates reject foreign workspace references', async () => {
  const foreignProduct = addRecord('Product', WS_SIVA);
  const ownProduct = addRecord('Product', WS_B);
  const invoiceId = addRecord('Invoice', WS_B);

  await asB(async () => {
    await assert.rejects(
      mongoose.model('Invoice').updateOne(
        { _id: invoiceId },
        { $set: { 'items.$[item].product': foreignProduct } },
        { arrayFilters: [{ 'item._id': oid() }] },
      ).exec(),
      { code: 'INVALID_WORKSPACE_REFERENCE' },
    );

    await mongoose.model('Invoice').updateOne(
      { _id: invoiceId },
      { $set: { 'items.$[item].product': ownProduct } },
      { arrayFilters: [{ 'item._id': oid() }] },
    ).exec();
  });
});

test('insertMany (real Mongoose 9 dispatch) stamps the caller workspace on array and single docs', async () => {
  const docs = [{ firstName: 'One', workspace: WS_SIVA }, { firstName: 'Two' }];
  const single = { firstName: 'Solo', workspace: WS_SIVA };
  await asB(async () => {
    await Contact._middleware.execPre('insertMany', Contact, [docs], { filter: tenantOnly('enforceTenantOnInsertMany') });
    await Contact._middleware.execPre('insertMany', Contact, [single], { filter: tenantOnly('enforceTenantOnInsertMany') });
  });
  assert.deepEqual(docs.map((doc) => String(doc.workspace)), [String(WS_B), String(WS_B)]);
  assert.equal(String(single.workspace), String(WS_B));
  await assert.rejects(
    asUser({ _id: oid(), workspace: null }, () => Contact._middleware.execPre('insertMany', Contact, [[{ firstName: 'x' }]], { filter: tenantOnly('enforceTenantOnInsertMany') })),
    { code: 'WORKSPACE_REQUIRED' },
  );
});

// ---------------------------------------------------------------------------
// Aggregations / reports
// ---------------------------------------------------------------------------

test('aggregations and their joins are scoped to the caller workspace', async () => {
  const agg = Opportunity.aggregate([
    { $lookup: { from: User.collection.name, localField: 'owner', foreignField: '_id', as: 'owner' } },
    { $facet: { leads: [{ $lookup: { from: Lead.collection.name, localField: 'lead', foreignField: '_id', as: 'lead' } }] } },
  ]);
  await asB(() => Opportunity.hooks.execPre('aggregate', agg, [], { filter: tenantOnly('applyAggregateTenantFilter') }));
  const pipeline = agg.pipeline();
  assert.equal(String(pipeline[0].$match.workspace), String(WS_B));
  assert.equal(String(pipeline[1].$lookup.pipeline[0].$match.workspace), String(WS_B));
  assert.equal(String(pipeline[2].$facet.leads[0].$lookup.pipeline[0].$match.workspace), String(WS_B));

  const writeAgg = Lead.aggregate([{ $merge: { into: 'leads' } }]);
  await assert.rejects(
    asB(() => Lead.hooks.execPre('aggregate', writeAgg, [], { filter: tenantOnly('applyAggregateTenantFilter') })),
    { code: 'TENANT_AGGREGATE_WRITE_NOT_ALLOWED' },
  );
});

// ---------------------------------------------------------------------------
// Controller: automation test run (client-supplied recordId has no schema ref)
// ---------------------------------------------------------------------------

// Pass `body` to send a raw request body (inputData = req.body when no `data` wrapper).
const runAutomationTest = (user, automationId, data, body = { data }) => asUser(user, () => new Promise((resolve) => {
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(payload) { resolve({ status: this.statusCode, payload }); return this; },
  };
  automationController.testAutomation({ params: { id: String(automationId) }, body, user }, res);
}));

// Modules backed by a tenant model. Every other module in the schema enum has no model,
// so a supplied record ID cannot be verified and must be rejected.
const AUTOMATION_RECORD_MODELS = {
  LEAD: 'Lead',
  CONTACT: 'Contact',
  OPPORTUNITY: 'Opportunity',
  TASK: 'Task',
  SALES_ORDER: 'SalesOrder',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  PRODUCT: 'Product',
};

const captureExecutions = () => {
  const executions = [];
  const create = mock.method(AutomationExecution, 'create', async (doc) => {
    const saved = { _id: oid(), workspace: tenantContext.current().workspace, ...doc };
    executions.push(saved);
    return saved;
  });
  return { executions, restore: () => create.mock.restore() };
};

test('automation record mappings cover the module enum with real tenant models', () => {
  const modules = Automation.schema.path('module').enumValues;
  for (const [moduleName, modelName] of Object.entries(AUTOMATION_RECORD_MODELS)) {
    assert.ok(modules.includes(moduleName), `${moduleName} must be a supported automation module`);
    assert.ok(mongoose.models[modelName]?.schema.path('workspace'), `${modelName} must be a registered tenant model`);
  }
});

test('automation test runs never store a foreign or unverifiable record ID', async () => {
  const { executions, restore } = captureExecutions();
  const userB = { _id: ids.userB, workspace: WS_B };
  try {
    const foreignAutomation = await runAutomationTest(userB, ids.automationA, { _id: String(ids.leadB) });
    assert.equal(foreignAutomation.status, 404);

    for (const moduleName of Automation.schema.path('module').enumValues) {
      const automationId = oid();
      db.automations.push({ _id: automationId, workspace: WS_B, name: moduleName, module: moduleName, isDeleted: false, trigger: { event: `${moduleName}_CREATED` }, actions: [] });
      const ownId = oid();
      const sivaId = oid();
      const modelName = AUTOMATION_RECORD_MODELS[moduleName];
      if (modelName) {
        const collection = mongoose.model(modelName).collection.name;
        db[collection] = [...(db[collection] || []), { _id: ownId, workspace: WS_B }, { _id: sivaId, workspace: WS_SIVA }];
      }

      const before = executions.length;
      for (const [label, response] of [
        ['wrapped data', await runAutomationTest(userB, automationId, { _id: String(sivaId), name: 'probe' })],
        ['raw body', await runAutomationTest(userB, automationId, null, { _id: String(sivaId) })],
        ['invalid id', await runAutomationTest(userB, automationId, { _id: 'not-an-object-id' })],
      ]) {
        assert.equal(response.status, 400, `${moduleName} ${label} must be rejected`);
        assert.equal(response.payload.error.code, 'INVALID_AUTOMATION_RECORD');
      }
      assert.equal(executions.length, before, `${moduleName}: rejected runs must not create executions`);

      const own = await runAutomationTest(userB, automationId, { _id: String(ownId), name: 'own' });
      if (modelName) {
        assert.equal(own.status, 200, `${moduleName}: same-workspace ID must be accepted`);
        const execution = executions.at(-1);
        assert.equal(String(execution.recordId), String(ownId));
        assert.equal(String(execution.inputData._id), String(ownId));
        assert.equal(execution.inputData.name, 'own');
      } else {
        assert.equal(own.status, 400, `${moduleName}: unverifiable ID must be rejected`);
      }

      const none = await runAutomationTest(userB, automationId, { name: 'no id' });
      assert.equal(none.status, 200, `${moduleName}: runs without a record ID keep working`);
      assert.equal(executions.at(-1).recordId, null);

      const stored = JSON.stringify(executions);
      assert.equal(stored.includes(String(sivaId)), false, `${moduleName}: Siva ID leaked into an execution`);
      assert.equal(stored.includes('not-an-object-id'), false);
    }
    assert.equal(JSON.stringify(executions).includes(String(ids.leadA)), false);
    assert.ok(executions.every((execution) => String(execution.workspace) === String(WS_B)));
  } finally {
    restore();
  }
});

// ---------------------------------------------------------------------------
// Automation test runs: references nested inside inputData
// ---------------------------------------------------------------------------

const addAutomation = (moduleName) => {
  const automationId = oid();
  db.automations.push({ _id: automationId, workspace: WS_B, name: moduleName, module: moduleName, isDeleted: false, trigger: { event: `${moduleName}_CREATED` }, actions: [] });
  return automationId;
};
const addRecord = (modelName, workspace) => {
  const id = oid();
  const collection = mongoose.model(modelName).collection.name;
  db[collection] = [...(db[collection] || []), { _id: id, workspace }];
  return id;
};
const assertRejected = (response, label) => {
  assert.equal(response.status, 400, `${label} must be rejected`);
  assert.deepEqual(response.payload, {
    success: false,
    message: 'Record ID is invalid or not available in this workspace',
    error: { code: 'INVALID_AUTOMATION_RECORD' },
  });
};

test('every top-level inputData reference of every mapped module is workspace-checked', async () => {
  const { executions, restore } = captureExecutions();
  const userB = { _id: ids.userB, workspace: WS_B };
  try {
    for (const [moduleName, modelName] of Object.entries(AUTOMATION_RECORD_MODELS)) {
      const automationId = addAutomation(moduleName);
      const refPaths = [];
      mongoose.model(modelName).schema.eachPath((path, type) => {
        const ref = type.options?.ref || type.caster?.options?.ref;
        if (path !== 'workspace' && typeof ref === 'string' && mongoose.models[ref]?.schema.path('workspace')) refPaths.push([path, ref, type.instance === 'Array']);
      });
      for (const [path, ref, isArray] of refPaths) {
        const wrap = (id) => (isArray ? [String(id)] : String(id));
        const foreignId = addRecord(ref, WS_SIVA);
        const ownId = addRecord(ref, WS_B);
        const before = executions.length;
        assertRejected(await runAutomationTest(userB, automationId, { [path]: wrap(foreignId) }), `${moduleName}.${path} foreign`);
        assert.equal(executions.length, before);
        const own = await runAutomationTest(userB, automationId, { [path]: wrap(ownId), note: 'kept' });
        assert.equal(own.status, 200, `${moduleName}.${path} same-workspace reference must be accepted`);
        assert.deepEqual(executions.at(-1).inputData, { [path]: wrap(ownId), note: 'kept' });
        assert.equal(JSON.stringify(executions).includes(String(foreignId)), false, `${moduleName}.${path} foreign ID stored`);
      }
    }
  } finally {
    restore();
  }
});

test('nested, populated, workspace and unverifiable inputData references are rejected', async () => {
  const { executions, restore } = captureExecutions();
  const userB = { _id: ids.userB, workspace: WS_B };
  try {
    const ownProduct = addRecord('Product', WS_B);
    const sivaProduct = addRecord('Product', WS_SIVA);
    const opportunity = addAutomation('OPPORTUNITY');
    const salesOrder = addAutomation('SALES_ORDER');
    const lead = addAutomation('LEAD');
    const contact = addAutomation('CONTACT');
    const product = addAutomation('PRODUCT');

    const rejected = [
      ['nested products[].product', opportunity, { products: [{ product: String(sivaProduct), quantity: 1 }] }],
      ['nested items[] with one foreign', salesOrder, { items: [{ product: String(ownProduct) }, { product: String(sivaProduct) }] }],
      ['populated object reference', contact, { owner: { _id: String(ids.userA), name: 'Siva' } }],
      ['foreign workspace ID', lead, { workspace: String(WS_SIVA) }],
      ['non-ID value at a ref path', lead, { company: 'Acme Corp 12' }],
      ['unregistered ref model (vendor)', product, { vendor: String(oid()) }],
      ['valid _id with foreign nested ref', lead, { _id: String(ids.leadB), company: String(ids.companyA) }],
    ];
    for (const [label, automationId, data] of rejected) {
      assertRejected(await runAutomationTest(userB, automationId, data), label);
    }
    assert.equal(executions.length, 0, 'rejected runs must not create executions');

    const accepted = [
      ['nested own product', opportunity, { products: [{ product: String(ownProduct), quantity: 2 }] }],
      ['own items[] product', salesOrder, { items: [{ product: String(ownProduct) }] }],
      ['populated own reference', contact, { owner: { _id: String(ids.userB) } }],
      ['own workspace ID', lead, { workspace: String(WS_B), company: String(ids.companyB) }],
      ['empty references are ignored', lead, { company: null, contact: '', name: 'x' }],
      // Free-text and unknown fields are data, not references, even when they look like IDs.
      ['ID-like text in non-reference fields', lead, { name: String(ids.leadA), notes: String(ids.companyA), externalRef: String(WS_SIVA) }],
      ['product without vendor/warehouse', product, { name: 'Widget', sku: 'W-1' }],
    ];
    for (const [label, automationId, data] of accepted) {
      const response = await runAutomationTest(userB, automationId, data);
      assert.equal(response.status, 200, `${label} must be accepted`);
      assert.deepEqual(executions.at(-1).inputData, data, `${label} inputData must be stored unchanged`);
    }

    const stored = JSON.stringify(executions.filter((execution) => execution.inputData.name !== String(ids.leadA)));
    for (const foreign of [sivaProduct, ids.userA, WS_SIVA, ids.companyA]) {
      assert.equal(stored.includes(String(foreign)), false, `foreign ID ${foreign} stored`);
    }
  } finally {
    restore();
  }
});


// ---------------------------------------------------------------------------
// Automation definition: ASSIGN_OWNER must reference a user in the same workspace
// ---------------------------------------------------------------------------

const runAutomationController = (controller, user, { id, body = {} } = {}) =>
  asUser(user, () => new Promise((resolve) => {
    const res = {
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, payload }); return this; },
    };
    controller({
      params: id ? { id: String(id) } : {},
      body,
      user,
    }, res);
  }));

test('automation ASSIGN_OWNER rejects foreign workspace users', async () => {
  const userB = { _id: ids.userB, workspace: WS_B };
  const created = [];
  const createMock = mock.method(Automation, 'create', async (doc) => {
    const saved = {
      _id: oid(),
      workspace: tenantContext.current().workspace,
      ...doc,
    };
    created.push(saved);
    return saved;
  });

  const ownerAction = (ownerId) => ({
    type: 'ASSIGN_OWNER',
    config: { ownerId: String(ownerId) },
    order: 0,
  });

  const assertInvalidOwner = (response, label) => {
    assert.equal(response.status, 400, `${label}: expected rejection`);
    assert.deepEqual(response.payload, {
      success: false,
      message: 'Owner ID is invalid or not available in this workspace',
      error: { code: 'INVALID_AUTOMATION_OWNER' },
    });
  };

  try {
    // CREATE: foreign, malformed and nonexistent owners must be rejected.
    for (const [label, ownerId] of [
      ['foreign owner', ids.userA],
      ['malformed owner', 'not-an-object-id'],
      ['nonexistent owner', oid()],
    ]) {
      const before = created.length;
      const response = await runAutomationController(
        automationController.createAutomation,
        userB,
        { body: { name: `Rejected ${label}`, module: 'LEAD', actions: [ownerAction(ownerId)] } },
      );
      assertInvalidOwner(response, `create ${label}`);
      assert.equal(created.length, before, `create ${label}: must not persist`);
    }

    const validCreate = await runAutomationController(
      automationController.createAutomation,
      userB,
      { body: { name: 'Valid owner', module: 'LEAD', actions: [ownerAction(ids.userB)] } },
    );
    assert.equal(validCreate.status, 201, 'same-workspace owner must be accepted on create');
    assert.equal(created.length, 1);
    assert.equal(String(created[0].actions[0].config.ownerId), String(ids.userB));

    // UPDATE: reject foreign owner and preserve the existing automation.
    const originalActions = [{ type: 'ADD_TAG', config: { tag: 'safe' }, order: 0 }];
    db.automations.find((item) => same(item._id, ids.automationB)).actions = originalActions;

    const invalidUpdate = await runAutomationController(
      automationController.updateAutomation,
      userB,
      { id: ids.automationB, body: { actions: [ownerAction(ids.userA)] } },
    );
    assertInvalidOwner(invalidUpdate, 'update foreign owner');
    assert.deepEqual(
      db.automations.find((item) => same(item._id, ids.automationB)).actions,
      originalActions,
      'rejected update must not modify automation',
    );

    const validUpdate = await runAutomationController(
      automationController.updateAutomation,
      userB,
      { id: ids.automationB, body: { actions: [ownerAction(ids.userB)] } },
    );
    assert.equal(validUpdate.status, 200, 'same-workspace owner must be accepted on update');

    // DUPLICATE: legacy/foreign owner reference must not be copied into Workspace B.
    const foreignSourceId = oid();
    db.automations.push({
      _id: foreignSourceId,
      workspace: WS_B,
      name: 'Foreign owner source',
      module: 'LEAD',
      isDeleted: false,
      trigger: { event: 'LEAD_CREATED' },
      actions: [ownerAction(ids.userA)],
    });

    const beforeDuplicate = created.length;
    const invalidDuplicate = await runAutomationController(
      automationController.duplicateAutomation,
      userB,
      { id: foreignSourceId },
    );
    assertInvalidOwner(invalidDuplicate, 'duplicate foreign owner');
    assert.equal(created.length, beforeDuplicate, 'rejected duplicate must not persist');

    const ownSourceId = oid();
    db.automations.push({
      _id: ownSourceId,
      workspace: WS_B,
      name: 'Own owner source',
      module: 'LEAD',
      isDeleted: false,
      trigger: { event: 'LEAD_CREATED' },
      actions: [ownerAction(ids.userB)],
    });

    const validDuplicate = await runAutomationController(
      automationController.duplicateAutomation,
      userB,
      { id: ownSourceId },
    );
    assert.equal(validDuplicate.status, 201, 'same-workspace owner must be accepted on duplicate');
    assert.equal(String(created.at(-1).actions[0].config.ownerId), String(ids.userB));
  } finally {
    createMock.mock.restore();
  }
});

test('concurrent requests from both workspaces never observe each other', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2
    ? asB(async () => { await new Promise((r) => setTimeout(r, index % 5)); return ['B', await Lead.find({}).lean()]; })
    : asSiva(async () => { await new Promise((r) => setImmediate(r)); return ['A', await Lead.find({}).lean()]; }))));
  for (const [who, leads] of results) {
    assert.deepEqual(leads.map((doc) => String(doc._id)), [String(who === 'A' ? ids.leadA : ids.leadB)]);
  }
});
