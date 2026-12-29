import { baseConfig } from './jest.base.js';

const usesRealModels = process.env.CONVERSATIONS_MODEL === 'real';

export default {
  ...baseConfig,
  roots: ['<rootDir>/test/conversations', '<rootDir>/test/comparison'],
  testMatch: ['**/*.test.ts'],
  globalSetup: '<rootDir>/test/integration/support/global-setup.ts',
  testTimeout: usesRealModels ? 180_000 : 15_000,
  // The limits of the providers are for the whole account.
  ...(usesRealModels && { maxWorkers: 1 }),
};
