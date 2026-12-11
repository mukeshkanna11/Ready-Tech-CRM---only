'use strict';

const mongoose = require('mongoose');
require('../app');
require('../models/AuditLog');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const TENANT_MODELS = [
  'User', 'Lead', 'LeadSource', 'Company', 'Contact', 'Opportunity', 'Task', 'Activity',
  'Note', 'Product', 'PipelineStage', 'Quotation', 'SalesOrder', 'Invoice', 'Payment',
  'Team', 'Territory', 'SavedReport', 'Automation', 'AutomationExecution', 'AuditLog',
  'EmailTemplate', 'EmailCampaign', 'Notification',
];

test('all tenant-owned models have workspace fields and tenant hooks', () => {
  for (const name of TENANT_MODELS) {
    const model = mongoose.models[name];
    assert.ok(model, `${name} should be registered by the API`);
    assert.ok(model.schema.path('workspace'), `${name} should have a workspace field`);
    const hooks = model.schema.s.hooks._pres;
    assert.ok(hooks.get('find')?.some(({ fn }) => fn.name === 'applyTenantFilter'), `${name} should scope finds`);
    assert.ok(hooks.get('aggregate')?.some(({ fn }) => fn.name === 'applyAggregateTenantFilter'), `${name} should scope aggregates`);
  }
});

test('system and user-owned resources are intentionally separate from workspace models', () => {
  assert.equal(mongoose.model('Workspace').schema.path('workspace'), undefined);
  assert.equal(mongoose.model('Role').schema.path('workspace'), undefined);
  assert.equal(mongoose.model('AuthSession').schema.path('workspace'), undefined);
});
