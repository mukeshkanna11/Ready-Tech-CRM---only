'use strict';

const EXPECTED_TEST_DATABASE = 'rtech_crm_security_test';
const PRODUCTION_HOST_LABEL = /(^|[.-])(prod(?:uction)?|live|primary|main)([.-]|$)/i;

const parseAllowedHosts = (value = '') =>
  String(value)
    .split(',')
    .map((host) => host.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);

const getTestDatabaseConfig = (environment = process.env) => {
  const uri = environment.MONGODB_TEST_URI;
  if (typeof uri !== 'string' || !uri.trim()) {
    throw new Error('MONGODB_TEST_URI is required for integration tests.');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('MONGODB_TEST_URI must be a valid MongoDB connection string.');
  }

  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
    throw new Error('MONGODB_TEST_URI must use mongodb:// or mongodb+srv://.');
  }

  let databaseName;
  try {
    databaseName = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    throw new Error('MONGODB_TEST_URI must name the approved test database.');
  }
  if (databaseName !== EXPECTED_TEST_DATABASE) {
    throw new Error(`MONGODB_TEST_URI must target ${EXPECTED_TEST_DATABASE}.`);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname || PRODUCTION_HOST_LABEL.test(hostname)) {
    throw new Error('MONGODB_TEST_URI host is not approved for test use.');
  }

  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  if (isLoopback) {
    if (parsed.protocol === 'mongodb+srv:') {
      throw new Error('MONGODB_TEST_URI does not meet the local test endpoint policy.');
    }
  } else {
    const allowedHosts = parseAllowedHosts(environment.MONGODB_TEST_ALLOWED_HOSTS);
    if (!hostname.endsWith('.mongodb.net') || !allowedHosts.includes(hostname)) {
      throw new Error('MONGODB_TEST_URI host is not on the exact Atlas test-host allowlist.');
    }
  }

  return { uri, hostname, databaseName };
};

module.exports = {
  EXPECTED_TEST_DATABASE,
  getTestDatabaseConfig,
};
