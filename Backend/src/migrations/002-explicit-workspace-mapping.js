'use strict';

// Safe-by-default workspace migration. Dry-run is the default; --apply is
// accepted only with a JSON mapping that lists every record ID explicitly.
// This script never infers ownership and never changes already-owned records.
require('../config/env');

const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../config/db');

const MODELS = [
  'User', 'Lead', 'LeadSource', 'Company', 'Contact', 'Opportunity', 'Task', 'Activity',
  'Note', 'Product', 'PipelineStage', 'Quotation', 'SalesOrder', 'Invoice', 'Payment',
  'Team', 'Territory', 'SavedReport', 'Automation', 'AutomationExecution', 'AuditLog', 'Notification',
  'EmailTemplate', 'EmailCampaign',
];
const missingWorkspace = { $or: [{ workspace: { $exists: false } }, { workspace: null }] };

const loadModels = () => {
  const modelDir = path.join(__dirname, '..', 'models');
  fs.readdirSync(modelDir).filter((file) => file.endsWith('.js')).forEach((file) => require(path.join(modelDir, file)));
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const mappingArg = process.argv.find((arg) => arg.startsWith('--mapping='));
  if (apply && !mappingArg) throw new Error('--apply requires --mapping=<explicit-json-file>');
  loadModels();
  const mapping = mappingArg
    ? JSON.parse(fs.readFileSync(path.resolve(mappingArg.slice('--mapping='.length)), 'utf8'))
    : {};
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new Error('Mapping root must be a JSON object keyed by model name');
  for (const [modelName, rows] of Object.entries(mapping)) {
    if (!MODELS.includes(modelName) || !Array.isArray(rows)) throw new Error(`Invalid mapping section: ${modelName}`);
    const ids = rows.map((row) => String(row?.id || ''));
    if (ids.some((id) => !mongoose.isValidObjectId(id)) || new Set(ids).size !== ids.length) {
      throw new Error(`${modelName} mappings require unique valid id values`);
    }
    if (rows.some((row) => !mongoose.isValidObjectId(row?.workspaceId))) {
      throw new Error(`${modelName} mappings require valid workspaceId values`);
    }
  }

  await connectDB();
  const report = { mode: apply ? 'APPLY' : 'DRY_RUN', generatedAt: new Date().toISOString(), models: {}, indexes: {}, totals: { unassigned: 0, mapped: 0, unmapped: 0, updated: 0 } };
  const Workspace = mongoose.model('Workspace');
  const workspaceIds = [...new Set(Object.values(mapping).flat().map((row) => String(row.workspaceId)))];
  for (const workspaceId of workspaceIds) {
    if (!(await Workspace.exists({ _id: workspaceId }))) throw new Error(`Mapped workspace does not exist: ${workspaceId}`);
  }

  for (const modelName of MODELS) {
    const Model = mongoose.model(modelName);
    const collection = Model.collection;
    const docs = await collection.find(missingWorkspace, { projection: { _id: 1 } }).toArray();
    const byId = new Map((mapping[modelName] || []).map((row) => [String(row.id), row.workspaceId]));
    let mapped = 0;
    let updated = 0;
    const unmappedIds = [];

    for (const doc of docs) {
      const workspaceId = byId.get(String(doc._id));
      if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
        unmappedIds.push(String(doc._id));
        continue;
      }
      mapped += 1;
      if (apply) {
        const result = await collection.updateOne(
          { _id: doc._id, ...missingWorkspace },
          { $set: { workspace: new mongoose.Types.ObjectId(workspaceId) } },
        );
        updated += result.modifiedCount;
      }
    }

    report.models[modelName] = {
      unassigned: docs.length,
      explicitlyMapped: mapped,
      unmapped: unmappedIds.length,
      unmappedIds,
      updated,
    };
    report.totals.unassigned += docs.length;
    report.totals.mapped += mapped;
    report.totals.unmapped += unmappedIds.length;
    report.totals.updated += updated;
  }

  const PipelineStage = mongoose.model('PipelineStage');
  const stageIndexes = await PipelineStage.collection.indexes();
  const globalUniqueKey = stageIndexes.find((index) => index.name === 'key_1' && index.unique);
  report.indexes.pipelineStages = {
    legacyGlobalUniqueKeyIndex: Boolean(globalUniqueKey),
    action: globalUniqueKey ? (apply ? 'replaced with workspace_1_key_1' : 'would replace with workspace_1_key_1') : 'no change',
  };
  if (apply && globalUniqueKey) {
    await PipelineStage.collection.dropIndex(globalUniqueKey.name);
    await PipelineStage.collection.createIndex({ workspace: 1, key: 1 }, { unique: true });
  }

  console.log(JSON.stringify(report, null, 2));
};

main()
  .catch((error) => {
    console.error(`Workspace mapping migration failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB().catch(() => {});
  });
