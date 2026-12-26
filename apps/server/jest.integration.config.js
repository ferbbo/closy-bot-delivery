import { baseConfig } from './jest.base.js';

export default {
  ...baseConfig,
  roots: ['<rootDir>/test/integration'],
  testMatch: ['**/*.test.ts'],
  globalSetup: '<rootDir>/test/integration/support/global-setup.ts',
  testTimeout: 15_000,
};
