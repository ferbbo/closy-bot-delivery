import { baseConfig } from './jest.base.js';

export default {
  ...baseConfig,
  roots: ['<rootDir>/test/comparison'],
  testMatch: ['**/compare.ts'],
  globalSetup: '<rootDir>/test/integration/support/global-setup.ts',
};
