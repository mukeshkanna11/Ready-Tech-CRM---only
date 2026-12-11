'use strict';

// This module is loaded with Node's --import option, before test files or app
// modules. Do not load dotenv here: only the explicit test URI is accepted.
process.env.NODE_ENV = 'test';
delete process.env.MONGODB_URI;
delete process.env.JWT_ACCESS_SECRET;
delete process.env.JWT_REFRESH_SECRET;

const { getTestDatabaseConfig } = require('../config/testDatabase');

getTestDatabaseConfig(process.env);
