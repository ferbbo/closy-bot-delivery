import { baseConfig } from './jest.base.js';

export default {
  ...baseConfig,
  roots: ['<rootDir>/test/load'],
  testMatch: ['**/*.test.ts'],
  globalSetup: '<rootDir>/test/integration/support/global-setup.ts',
};
