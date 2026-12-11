'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { getTestDatabaseConfig, EXPECTED_TEST_DATABASE } = require('./testDatabase');

const atlasHost = 'security-test.abc123.mongodb.net';
const testUri = `mongodb+srv://test-user:test-password-marker@${atlasHost}/${EXPECTED_TEST_DATABASE}?retryWrites=true&w=majority`;

const childEnvironment = (values = {}) => ({
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  WINDIR: process.env.WINDIR,
  ...values,
});

const runNode = (args, env = {}, cwd = path.resolve(__dirname, '../..')) =>
  spawnSync(process.execPath, args, {
    cwd,
    env: childEnvironment(env),
    encoding: 'utf8',
  });

const integrationBootstrap = path.resolve(__dirname, '../test/integrationBootstrap.js');
const integrationBootstrapUrl = pathToFileURL(integrationBootstrap).href;

test('test URI is required and MONGODB_URI is never a fallback', () => {
  const result = runNode(
    ['--import', integrationBootstrapUrl, '-e', 'process.exit(0)'],
    { MONGODB_URI: 'mongodb://fallback.invalid/production', NODE_ENV: 'production' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /MONGODB_TEST_URI is required/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /fallback\.invalid|production/);
});

test('test URI database name must match exactly', () => {
  assert.throws(
    () => getTestDatabaseConfig({ MONGODB_TEST_URI: `mongodb://127.0.0.1/other_db` }),
    /must target rtech_crm_security_test/,
  );
});

test('malformed test URIs are rejected without exposing their contents', () => {
  assert.throws(
    () => getTestDatabaseConfig({ MONGODB_TEST_URI: 'this-is-not-a-mongodb-uri' }),
    /must be a valid MongoDB connection string/,
  );
});

test('remote test hosts require an exact Atlas allowlist entry', () => {
  assert.throws(
    () => getTestDatabaseConfig({ MONGODB_TEST_URI: testUri }),
    /exact Atlas test-host allowlist/,
  );
  assert.equal(
    getTestDatabaseConfig({
      MONGODB_TEST_URI: testUri,
      MONGODB_TEST_ALLOWED_HOSTS: atlasHost,
    }).hostname,
    atlasHost,
  );
});

test('production-looking hosts are rejected even if allowlisted', () => {
  const host = 'crm-prod.mongodb.net';
  assert.throws(
    () => getTestDatabaseConfig({
      MONGODB_TEST_URI: `mongodb+srv://user:password@${host}/${EXPECTED_TEST_DATABASE}`,
      MONGODB_TEST_ALLOWED_HOSTS: host,
    }),
    /host is not approved/,
  );
});

test('malformed URIs fail with messages that do not expose credentials', () => {
  const password = 'credential-output-sentinel';
  const result = runNode(
    ['--import', integrationBootstrapUrl, '-e', 'process.exit(0)'],
    {
      MONGODB_TEST_URI: `mongodb://test:${password}@127.0.0.1/wrong_database`,
      NODE_ENV: 'production',
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must target rtech_crm_security_test/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(password));
});

test('integration bootstrap sets test mode before env loading and bypasses Backend/.env', () => {
  const result = runNode(
    [
      '--import', integrationBootstrapUrl,
      '-e',
      "const env=require('./src/config/env'); process.stdout.write(JSON.stringify({test:env.isTest, mongoUriLoaded:!!process.env.MONGODB_URI, accessSecretIsEphemeral:env.jwtAccessSecret!==process.env.JWT_ACCESS_SECRET, refreshSecretIsEphemeral:env.jwtRefreshSecret!==process.env.JWT_REFRESH_SECRET, testSecretsAreDistinct:env.jwtAccessSecret!==env.jwtRefreshSecret}));",
    ],
    {
      NODE_ENV: 'production',
      MONGODB_TEST_URI: testUri,
      MONGODB_TEST_ALLOWED_HOSTS: atlasHost,
      JWT_ACCESS_SECRET: 'inherited-production-secret-marker',
      JWT_REFRESH_SECRET: 'inherited-production-refresh-marker',
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"test":true/);
  assert.match(result.stdout, /"mongoUriLoaded":false/);
  assert.match(result.stdout, /"accessSecretIsEphemeral":true/);
  assert.match(result.stdout, /"refreshSecretIsEphemeral":true/);
  assert.match(result.stdout, /"testSecretsAreDistinct":true/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /inherited-production|test-password-marker|abc123/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /injected env.*from \.env/i);
});
