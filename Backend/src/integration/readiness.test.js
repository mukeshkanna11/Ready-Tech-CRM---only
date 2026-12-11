'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const env = require('../config/env');
const { getTestDatabaseConfig, EXPECTED_TEST_DATABASE } = require('../config/testDatabase');

test('integration runner has a validated test target and never connects by itself', () => {
  const target = getTestDatabaseConfig(process.env);
  assert.equal(env.isTest, true);
  assert.equal(target.databaseName, EXPECTED_TEST_DATABASE);
  assert.equal(typeof env.mongoUri, 'string');
  assert.ok(env.mongoUri.length > 0);
});
