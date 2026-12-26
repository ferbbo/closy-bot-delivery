-- Runs once, when compose.yaml creates the local server.

-- The migrations create this role without a login; here it gets a local password.
CREATE ROLE closy_app LOGIN PASSWORD 'closy';

-- What TEST_DATABASE_URL points at.
CREATE DATABASE closy_test;
