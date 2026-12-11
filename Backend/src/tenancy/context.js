'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

const runRequest = (req, _res, next) =>
  storage.run({ phase: 'preauth', authenticated: false, workspace: null }, next);

const setAuthenticatedUser = (user) => {
  const store = storage.getStore();
  if (!store) return;
  store.phase = 'tenant';
  store.authenticated = true;
  store.workspace = user?.workspace ? String(user.workspace._id || user.workspace) : null;
};

const current = () => storage.getStore() || null;

const runAsWorkspace = (workspace, callback) =>
  storage.run({ phase: 'system-tenant', authenticated: true, workspace: workspace ? String(workspace._id || workspace) : null }, callback);

const setSystemWorkspace = (workspace) => {
  const store = storage.getStore();
  if (!store) return;
  store.phase = 'system-tenant';
  store.authenticated = true;
  store.workspace = workspace ? String(workspace._id || workspace) : null;
};

module.exports = { runRequest, setAuthenticatedUser, setSystemWorkspace, current, runAsWorkspace };
