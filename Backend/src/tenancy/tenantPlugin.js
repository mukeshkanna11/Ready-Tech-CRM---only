'use strict';

const mongoose = require('mongoose');
const tenantContext = require('./context');
const ApiError = require('../utils/ApiError');

const impossibleFilter = { _id: { $exists: false } };
const QUERY_OPS = [
  'count', 'countDocuments', 'deleteMany', 'deleteOne', 'distinct', 'exists',
  'find', 'findOne', 'findOneAndDelete', 'findOneAndReplace', 'findOneAndUpdate',
  'replaceOne', 'updateMany', 'updateOne',
];

const requestState = (modelName) => {
  const state = tenantContext.current();
  if (!state && modelName === 'User') return null; // Trusted credential/seed identity lookup only.
  if (!state) return { authenticated: true, workspace: null };
  if (state.phase === 'preauth' && modelName === 'User') return null; // Credential/session identity lookup only.
  return { ...state, authenticated: true };
};

const stripWorkspaceMutation = (update, workspace) => {
  if (!update || typeof update !== 'object') return update;
  const operatorUpdate = Object.keys(update).some((key) => key.startsWith('$'));
  // Plain top-level keys are always stripped: Mongoose casts them into $set even when the
  // update also has operators (e.g. the timestamps hook adds $set.updatedAt before this runs).
  delete update.workspace;
  for (const key of Object.keys(update)) {
    if (key.startsWith('workspace.')) delete update[key];
  }
  if (!operatorUpdate) {
    if (workspace) update.workspace = new mongoose.Types.ObjectId(workspace);
    return update;
  }

  for (const [operator, fields] of Object.entries(update)) {
    if (!operator.startsWith('$') || !fields || typeof fields !== 'object') continue;
    for (const [path, value] of Object.entries(fields)) {
      if (path === 'workspace' || path.startsWith('workspace.') || (operator === '$rename' && String(value).startsWith('workspace'))) {
        delete fields[path];
      }
    }
    if (!Object.keys(fields).length) delete update[operator];
  }
  return update;
};

const prependWorkspaceMatch = (pipeline, workspace) => {
  const first = pipeline[0] || {};
  const index = first.$geoNear || first.$search || first.$searchMeta || first.$vectorSearch ? 1 : 0;
  pipeline.splice(index, 0, { $match: { workspace: new mongoose.Types.ObjectId(workspace) } });
  return pipeline;
};

const valueAt = (value, path) => path.split('.').reduce((current, key) => current?.[key], value);
const assignPath = (target, path, value) => {
  const parts = path.split('.');
  let current = target;
  parts.slice(0, -1).forEach((part) => { current = current[part] ||= {}; });
  current[parts[parts.length - 1]] = value;
};

const collectTenantReferences = (schema, value, result = new Map()) => {
  if (!value) return result;
  schema.eachPath((path, schemaType) => {
    if (path === 'workspace') return;
    const current = valueAt(value, path);
    if (current === undefined || current === null) return;
    const ref = schemaType.options?.ref || schemaType.caster?.options?.ref || schemaType.$embeddedSchemaType?.options?.ref;
    if (ref) {
      const Target = mongoose.models[ref];
      if (!Target) throw new ApiError(500, 'A linked model is not registered', 'TENANT_REFERENCE_MODEL_UNAVAILABLE');
      if (Target.schema?.path('workspace')) {
        const ids = (Array.isArray(current) ? current : [current])
          .filter(Boolean)
          .map((item) => String(item?._id || item));
        if (!result.has(ref)) result.set(ref, new Set());
        ids.forEach((id) => result.get(ref).add(id));
      }
    }

    const childSchema = schemaType.schema || schemaType.$embeddedSchemaType?.schema;
    if (childSchema) {
      const children = Array.isArray(current) ? current : [current];
      children.forEach((child) => collectTenantReferences(childSchema, child, result));
    }
  });
  return result;
};

const assertTenantReferences = async (schema, value, workspace) => {
  const references = collectTenantReferences(schema, value);
  for (const [modelName, ids] of references) {
    const Target = mongoose.models[modelName];
    const valid = await Target.countDocuments({
      _id: { $in: [...ids].map((id) => new mongoose.Types.ObjectId(id)) },
      workspace: new mongoose.Types.ObjectId(workspace),
    });
    if (valid !== ids.size) {
      throw new ApiError(400, 'One or more linked records are invalid for this workspace', 'INVALID_WORKSPACE_REFERENCE');
    }
  }
};

const updateReferenceValues = (schema, update) => {
  if (!update || typeof update !== 'object') return null;
  const isOperator = Object.keys(update).some((key) => key.startsWith('$'));
  if (!isOperator) return update;
  const candidate = {};
  for (const [key, entry] of Object.entries(update)) {
    // A plain key in a mixed update is cast by Mongoose as $set, so validate it the same way.
    const [operator, fields] = key.startsWith('$') ? [key, entry] : ['$set', { [key]: entry }];
    if (!fields || typeof fields !== 'object') continue;
    for (const [path, value] of Object.entries(fields)) {
      const normalizedPath = path.replace(/\.(?:\d+|\$\[[^\]]+\])(?=\.|$)/g, '');
      const schemaType = schema.path(normalizedPath);
      if (schemaType?.options?.ref || schemaType?.caster?.options?.ref || schemaType?.$embeddedSchemaType?.options?.ref) {
        assignPath(candidate, normalizedPath, value);
      } else if (schemaType?.schema && ['$', '$push', '$addToSet'].some((prefix) => operator.startsWith(prefix))) {
        assignPath(candidate, normalizedPath, value);
      }
    }
  }
  return candidate;
};

const scopeLookupStages = (pipeline, workspace) => {
  for (const stage of pipeline) {
    if (stage.$lookup) {
      const lookup = stage.$lookup;
      const foreign = Object.values(mongoose.models).find(
        (model) => model.collection?.name === lookup.from,
      );
      if (!foreign) throw new ApiError(403, 'Unregistered aggregate joins are not allowed for tenant data', 'TENANT_AGGREGATE_JOIN_NOT_ALLOWED');
      if (foreign?.schema?.path('workspace')) {
        lookup.pipeline = prependWorkspaceMatch([...(lookup.pipeline || [])], workspace);
      }
      if (lookup.pipeline) scopeLookupStages(lookup.pipeline, workspace);
    }
    if (stage.$unionWith) {
      const union = typeof stage.$unionWith === 'string'
        ? { coll: stage.$unionWith, pipeline: [] }
        : stage.$unionWith;
      const foreign = Object.values(mongoose.models).find(
        (model) => model.collection?.name === union.coll,
      );
      if (!foreign) throw new ApiError(403, 'Unregistered aggregate unions are not allowed for tenant data', 'TENANT_AGGREGATE_JOIN_NOT_ALLOWED');
      if (foreign?.schema?.path('workspace')) {
        union.pipeline = prependWorkspaceMatch([...(union.pipeline || [])], workspace);
      }
      if (union.pipeline) scopeLookupStages(union.pipeline, workspace);
      stage.$unionWith = union;
    }
    if (stage.$graphLookup) {
      const graph = stage.$graphLookup;
      const foreign = Object.values(mongoose.models).find(
        (model) => model.collection?.name === graph.from,
      );
      if (!foreign) throw new ApiError(403, 'Unregistered aggregate graph joins are not allowed for tenant data', 'TENANT_AGGREGATE_JOIN_NOT_ALLOWED');
      if (foreign?.schema?.path('workspace')) {
        graph.restrictSearchWithMatch = {
          ...(graph.restrictSearchWithMatch || {}),
          workspace: new mongoose.Types.ObjectId(workspace),
        };
      }
    }
    if (stage.$facet) {
      Object.values(stage.$facet).forEach((subpipeline) => scopeLookupStages(subpipeline, workspace));
    }
  }
};

const tenantPlugin = (schema) => {
  const workspacePath = schema.path('workspace');
  if (!workspacePath || schema.options._tenantIsolationInstalled) return;
  schema.options._tenantIsolationInstalled = true;
  workspacePath.options.index = true;
  workspacePath.options.immutable = true;

  for (const operation of QUERY_OPS) {
    schema.pre(operation, async function applyTenantFilter() {
      const state = requestState(this.model.modelName);
      if (!state) return;
      const scope = state.workspace
        ? { workspace: new mongoose.Types.ObjectId(state.workspace) }
        : impossibleFilter;
      this.setQuery({ $and: [this.getQuery(), scope] });

      if (['findOneAndReplace', 'findOneAndUpdate', 'replaceOne', 'updateMany', 'updateOne'].includes(operation)) {
        const update = this.getUpdate();
        if (update && typeof update === 'object') {
          if (Array.isArray(update)) {
            throw new ApiError(400, 'Pipeline updates are not allowed for tenant-owned records', 'TENANT_PIPELINE_UPDATE_NOT_ALLOWED');
          }
          stripWorkspaceMutation(update, state.workspace);
          if (state.workspace) {
            const candidate = updateReferenceValues(this.model.schema, update);
            if (candidate) await assertTenantReferences(this.model.schema, candidate, state.workspace);
          }
          if (this.getOptions().upsert && state.workspace) {
            update.$setOnInsert = { ...(update.$setOnInsert || {}), workspace: scope.workspace };
          }
          this.setUpdate(update);
        }
      }
    });
  }

  schema.pre('estimatedDocumentCount', function blockUnscopedCount() {
    if (requestState(this.model.modelName)) {
      throw new ApiError(403, 'Unscoped counts are not available for tenant-owned records', 'TENANT_COUNT_NOT_ALLOWED');
    }
  });

  schema.pre('validate', async function enforceTenantOnDocument() {
    const state = requestState(this.constructor.modelName);
    if (!state) return;
    if (!state.workspace) {
      throw new ApiError(403, 'A workspace is required for CRM data access', 'WORKSPACE_REQUIRED');
    }
    if (this.isNew) {
      this.workspace = new mongoose.Types.ObjectId(state.workspace);
    } else if (String(this.workspace || '') !== state.workspace) {
      throw new ApiError(403, 'Record does not belong to the authenticated workspace', 'WORKSPACE_MISMATCH');
    }
    await assertTenantReferences(this.schema, this, state.workspace);
  });

  schema.pre('deleteOne', { document: true, query: false }, function enforceTenantDocumentDelete() {
    const state = requestState(this.constructor.modelName);
    if (!state) return;
    if (!state.workspace) throw new ApiError(403, 'A workspace is required for CRM data access', 'WORKSPACE_REQUIRED');
    if (String(this.workspace || '') !== state.workspace) {
      throw new ApiError(403, 'Record does not belong to the authenticated workspace', 'WORKSPACE_MISMATCH');
    }
  });

  // Mongoose 9 (kareem 3) invokes insertMany pre hooks as fn.apply(Model, [docs]);
  // there is no `next` callback, and `docs` may be a single object (normalized later).
  schema.pre('insertMany', async function enforceTenantOnInsertMany(docs) {
    const state = requestState(this.modelName);
    if (!state) return;
    if (!state.workspace) throw new ApiError(403, 'A workspace is required for CRM data access', 'WORKSPACE_REQUIRED');
    const list = Array.isArray(docs) ? docs : [docs];
    for (const doc of list) {
      if (!doc || typeof doc !== 'object') continue;
      doc.workspace = new mongoose.Types.ObjectId(state.workspace);
      await assertTenantReferences(this.schema, doc, state.workspace);
    }
  });

  schema.pre('bulkWrite', async function enforceTenantBulkWrite(operations) {
    const state = requestState(this.modelName);
    if (!state) return;
    if (!state.workspace) throw new ApiError(403, 'A workspace is required for CRM data access', 'WORKSPACE_REQUIRED');
    const workspace = new mongoose.Types.ObjectId(state.workspace);

    for (const operation of operations) {
      if (operation.insertOne?.document) {
        operation.insertOne.document.workspace = workspace;
        await assertTenantReferences(this.schema, operation.insertOne.document, state.workspace);
        continue;
      }
      for (const kind of ['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany']) {
        const spec = operation[kind];
        if (!spec) continue;
        spec.filter = { $and: [spec.filter || {}, { workspace }] };
        if (kind.startsWith('delete')) break;
        if (kind === 'replaceOne') {
          spec.replacement = spec.replacement || {};
          stripWorkspaceMutation(spec.replacement, state.workspace);
          await assertTenantReferences(this.schema, spec.replacement, state.workspace);
          continue;
        }
        if (Array.isArray(spec.update)) {
          throw new ApiError(400, 'Pipeline updates are not allowed for tenant-owned records', 'TENANT_PIPELINE_UPDATE_NOT_ALLOWED');
        }
        spec.update = stripWorkspaceMutation(spec.update, state.workspace);
        const candidate = updateReferenceValues(this.schema, spec.update);
        if (candidate) await assertTenantReferences(this.schema, candidate, state.workspace);
        if (spec.upsert) {
          spec.update.$setOnInsert = { ...(spec.update.$setOnInsert || {}), workspace };
        }
        break;
      }
      if (!['insertOne', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'].some((kind) => operation[kind])) {
        throw new ApiError(400, 'Unsupported bulk operation for tenant-owned records', 'INVALID_TENANT_BULK_OPERATION');
      }
    }
  });

  schema.pre('aggregate', function applyAggregateTenantFilter() {
    const state = requestState(this._model.modelName);
    if (!state) return;
    const scope = state.workspace
      ? { workspace: new mongoose.Types.ObjectId(state.workspace) }
      : impossibleFilter;
    const pipeline = this.pipeline();
    if (pipeline.some((stage) => stage.$out || stage.$merge)) {
      throw new ApiError(403, 'Write stages are not allowed in tenant aggregate queries', 'TENANT_AGGREGATE_WRITE_NOT_ALLOWED');
    }
    const first = pipeline[0] || {};
    const index = first.$geoNear || first.$search || first.$searchMeta || first.$vectorSearch ? 1 : 0;
    pipeline.splice(index, 0, { $match: scope });
    if (state.workspace) scopeLookupStages(pipeline, state.workspace);
  });
};

module.exports = tenantPlugin;
