'use strict';

const mongoose = require('mongoose');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const tenantPlugin = require('./tenantPlugin');
const tenantContext = require('./context');

const workspaceA = new mongoose.Types.ObjectId();
const workspaceB = new mongoose.Types.ObjectId();
const foreignSchema = new mongoose.Schema({ workspace: mongoose.Schema.Types.ObjectId, label: String });
tenantPlugin(foreignSchema);
const Foreign = mongoose.models.TenantIsolationForeign || mongoose.model('TenantIsolationForeign', foreignSchema);
const lineSchema = new mongoose.Schema({ linked: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantIsolationForeign' } });
const schema = new mongoose.Schema({
  workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace' },
  name: String,
  related: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantIsolationForeign' },
  lines: [lineSchema],
});
tenantPlugin(schema);
const Model = mongoose.models.TenantIsolationFixture || mongoose.model('TenantIsolationFixture', schema);

const runPre = async (operation, instance) => {
  const hookName = operation === 'aggregate' ? 'applyAggregateTenantFilter' : 'applyTenantFilter';
  const hook = Model.schema.s.hooks._pres.get(operation).find(({ fn }) => fn.name === hookName);
  assert.ok(hook, `expected tenant hook for ${operation}`);
  await hook.fn.call(instance);
};
const runBulkPre = async (operations) => {
  const hook = Model.schema.s.hooks._pres.get('bulkWrite').find(({ fn }) => fn.name === 'enforceTenantBulkWrite');
  assert.ok(hook, 'expected tenant bulkWrite hook');
  await hook.fn.call(Model, operations);
};

test('scopes list and guessed-ID reads independently for two workspaces', async () => {
  for (const workspace of [workspaceA, workspaceB]) {
    await tenantContext.runAsWorkspace(workspace, async () => {
      const list = Model.find({ name: 'shared-search' });
      await runPre('find', list);
      assert.deepEqual(list.getQuery(), { $and: [{ name: 'shared-search' }, { workspace }] });

      const guessedId = new mongoose.Types.ObjectId();
      const detail = Model.findById(guessedId);
      await runPre('findOne', detail);
      assert.deepEqual(detail.getQuery(), { $and: [{ _id: guessedId }, { workspace }] });
    });
  }
});

test('scopes update and delete operations and strips client workspace changes', async () => {
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const cases = [
      ['findOneAndUpdate', Model.findOneAndUpdate({ _id: workspaceB }, { $set: { name: 'changed', workspace: workspaceB } })],
      ['deleteOne', Model.deleteOne({ _id: workspaceB })],
      ['updateMany', Model.updateMany({ name: 'x' }, { $set: { workspace: workspaceB } })],
    ];
    for (const [operation, query] of cases) {
      await runPre(operation, query);
      assert.deepEqual(query.getQuery(), { $and: [query.getQuery().$and[0], { workspace: workspaceA }] });
      if (query.getUpdate()) assert.equal(JSON.stringify(query.getUpdate()).includes('workspace'), false);
    }
    await assert.rejects(
      runPre('updateOne', Model.updateOne({}, [{ $unset: 'workspace' }], { updatePipeline: true })),
      { code: 'TENANT_PIPELINE_UPDATE_NOT_ALLOWED' },
    );
  });
});

test('document delete middleware rejects a foreign-workspace document', async () => {
  const hook = Model.schema.s.hooks._pres.get('deleteOne').find(({ fn }) => fn.name === 'enforceTenantDocumentDelete');
  assert.ok(hook);
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const doc = new Model({ workspace: workspaceB, name: 'foreign' });
    assert.throws(() => hook.fn.call(doc), { code: 'WORKSPACE_MISMATCH' });
  });
});

test('scopes count and distinct operations', async () => {
  await tenantContext.runAsWorkspace(workspaceB, async () => {
    for (const [operation, query] of [
      ['countDocuments', Model.countDocuments({ name: 'x' })],
      ['distinct', Model.distinct('name', { name: 'x' })],
    ]) {
      await runPre(operation, query);
      assert.equal(String(query.getQuery().$and[1].workspace), String(workspaceB));
    }
  });
});

test('blocks estimatedDocumentCount because it cannot accept a tenant filter', async () => {
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const hook = Model.schema.s.hooks._pres.get('estimatedDocumentCount').find(({ fn }) => fn.name === 'blockUnscopedCount');
    assert.ok(hook);
    assert.throws(() => hook.fn.call({ model: Model }), { code: 'TENANT_COUNT_NOT_ALLOWED' });
  });
});

test('scopes aggregate roots and tenant joins', async () => {
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const aggregate = Model.aggregate([
      { $lookup: { from: Foreign.collection.name, localField: 'name', foreignField: 'label', as: 'foreign' } },
      { $unionWith: { coll: Foreign.collection.name, pipeline: [{ $match: { label: 'x' } }] } },
      { $facet: { matches: [{ $lookup: { from: Foreign.collection.name, localField: 'name', foreignField: 'label', as: 'nested' } }] } },
    ]);
    await runPre('aggregate', aggregate);
    assert.deepEqual(aggregate.pipeline()[0], { $match: { workspace: workspaceA } });
    assert.deepEqual(aggregate.pipeline()[1].$lookup.pipeline[0], { $match: { workspace: workspaceA } });
    assert.deepEqual(aggregate.pipeline()[2].$unionWith.pipeline[0], { $match: { workspace: workspaceA } });
    assert.deepEqual(aggregate.pipeline()[3].$facet.matches[0].$lookup.pipeline[0], { $match: { workspace: workspaceA } });
  });
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const writeAggregate = Model.aggregate([{ $out: 'tenant-fixture' }]);
    await assert.rejects(runPre('aggregate', writeAggregate), { code: 'TENANT_AGGREGATE_WRITE_NOT_ALLOWED' });
    const unknownJoin = Model.aggregate([{ $lookup: { from: 'unregistered-private-collection', localField: 'name', foreignField: 'name', as: 'joined' } }]);
    await assert.rejects(runPre('aggregate', unknownJoin), { code: 'TENANT_AGGREGATE_JOIN_NOT_ALLOWED' });
  });
});

test('populate source and referenced queries receive independent workspace filters', async () => {
  await tenantContext.runAsWorkspace(workspaceB, async () => {
    const source = Model.find({}).populate('related');
    await runPre('find', source);
    assert.equal(String(source.getQuery().$and[1].workspace), String(workspaceB));

    const populated = Foreign.findById(new mongoose.Types.ObjectId());
    await runPre('findOne', populated);
    assert.equal(String(populated.getQuery().$and[1].workspace), String(workspaceB));
  });
});

test('overrides client workspace on create and rejects cross-workspace references', async () => {
  const originalCount = Foreign.countDocuments;
  let observedFilter;
  Foreign.countDocuments = async (filter) => {
    observedFilter = filter;
    return 0;
  };
  try {
    await tenantContext.runAsWorkspace(workspaceA, async () => {
      const doc = new Model({ workspace: workspaceB, name: 'attempt', related: new mongoose.Types.ObjectId() });
      await assert.rejects(doc.validate(), { code: 'INVALID_WORKSPACE_REFERENCE' });
      assert.equal(String(doc.workspace), String(workspaceA));
      assert.equal(String(observedFilter.workspace), String(workspaceA));

      const query = Model.findOneAndUpdate({}, { $set: { related: new mongoose.Types.ObjectId() } });
      await assert.rejects(runPre('findOneAndUpdate', query), { code: 'INVALID_WORKSPACE_REFERENCE' });
      assert.equal(String(observedFilter.workspace), String(workspaceA));

      const nested = Model.updateOne({}, { $set: { 'lines.0.linked': new mongoose.Types.ObjectId() } });
      await assert.rejects(runPre('updateOne', nested), { code: 'INVALID_WORKSPACE_REFERENCE' });
    });
  } finally {
    Foreign.countDocuments = originalCount;
  }
});

test('scopes insertMany and bulkWrite operations, including upserts', async () => {
  await tenantContext.runAsWorkspace(workspaceA, async () => {
    const inserted = [{ name: 'forged', workspace: workspaceB }];
    const insertHook = Model.schema.s.hooks._pres.get('insertMany').find(({ fn }) => fn.name === 'enforceTenantOnInsertMany');
    await new Promise((resolve, reject) => insertHook.fn.call(Model, (error) => error ? reject(error) : resolve(), inserted));
    assert.equal(String(inserted[0].workspace), String(workspaceA));

    const operations = [
      { insertOne: { document: { name: 'forged', workspace: workspaceB } } },
      { updateOne: { filter: { _id: workspaceB }, update: { $set: { name: 'changed', workspace: workspaceB } }, upsert: true } },
      { deleteMany: { filter: { name: 'remove' } } },
    ];
    await runBulkPre(operations);
    assert.equal(String(operations[0].insertOne.document.workspace), String(workspaceA));
    assert.equal(String(operations[1].updateOne.filter.$and[1].workspace), String(workspaceA));
    assert.equal(String(operations[1].updateOne.update.$setOnInsert.workspace), String(workspaceA));
    assert.equal(JSON.stringify(operations[1].updateOne.update).includes('"workspace"'), true); // setOnInsert is server-derived.
    assert.equal(String(operations[2].deleteMany.filter.$and[1].workspace), String(workspaceA));

    await assert.rejects(
      runBulkPre([{ updateOne: { filter: {}, update: [{ $unset: 'workspace' }] } }]),
      { code: 'TENANT_PIPELINE_UPDATE_NOT_ALLOWED' },
    );
  });
});

test('fails closed for authenticated users without a workspace', async () => {
  await tenantContext.runAsWorkspace(null, async () => {
    const query = Model.find({});
    await runPre('find', query);
    assert.deepEqual(query.getQuery(), { $and: [{}, { _id: { $exists: false } }] });
    const doc = new Model({ name: 'no-tenant' });
    await assert.rejects(doc.validate(), /A workspace is required/);
  });
});

test('pre-auth user lookup is left available while tenant models fail closed', async () => {
  const User = mongoose.models.User || mongoose.model('User', new mongoose.Schema({ workspace: mongoose.Schema.Types.ObjectId }));
  await new Promise((resolve, reject) => tenantContext.runRequest({}, {}, async () => {
    try {
      const identity = User.findOne({ email: 'login@example.invalid' });
      const userHook = User.schema.s.hooks._pres.get('findOne')?.find(({ fn }) => fn.name === 'applyTenantFilter');
      if (userHook) await userHook.fn.call(identity);
      assert.deepEqual(identity.getQuery(), { email: 'login@example.invalid' });

      const tenantQuery = Model.find({});
      await runPre('find', tenantQuery);
      assert.deepEqual(tenantQuery.getQuery(), { $and: [{}, { _id: { $exists: false } }] });
      resolve();
    } catch (error) { reject(error); }
  }));
});

test('trusted public intake receives only its server-derived workspace', async () => {
  await new Promise((resolve, reject) => tenantContext.runRequest({}, {}, async () => {
    try {
      tenantContext.setSystemWorkspace(workspaceB);
      const query = Model.find({});
      await runPre('find', query);
      assert.equal(String(query.getQuery().$and[1].workspace), String(workspaceB));
      resolve();
    } catch (error) { reject(error); }
  }));
});

test('tenant models fail closed when called without any request or system workspace context', async () => {
  const query = Model.find({});
  await runPre('find', query);
  assert.deepEqual(query.getQuery(), { $and: [{}, { _id: { $exists: false } }] });
});

test('concurrent request contexts remain isolated across workspaces', async () => {
  const requestQuery = (workspace, delay) => new Promise((resolve, reject) => {
    tenantContext.runRequest({}, {}, () => {
      tenantContext.setAuthenticatedUser({ workspace });
      setTimeout(async () => {
        try {
          const query = Model.find({});
          await runPre('find', query);
          resolve(query.getQuery().$and[1].workspace);
        } catch (error) { reject(error); }
      }, delay);
    });
  });
  const [scopeA, scopeB] = await Promise.all([requestQuery(workspaceA, 15), requestQuery(workspaceB, 1)]);
  assert.equal(String(scopeA), String(workspaceA));
  assert.equal(String(scopeB), String(workspaceB));
});
