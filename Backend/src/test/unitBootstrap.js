'use strict';

// Unit tests must never inherit a developer's or CI's database target.
process.env.NODE_ENV = 'test';
delete process.env.MONGODB_URI;
delete process.env.MONGODB_TEST_URI;
delete process.env.MONGODB_TEST_ALLOWED_HOSTS;
delete process.env.JWT_ACCESS_SECRET;
delete process.env.JWT_REFRESH_SECRET;
