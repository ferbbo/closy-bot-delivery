import { baseConfig } from './jest.base.js';

export default {
  ...baseConfig,
  roots: ['<rootDir>/src', '<rootDir>/test/support'],
  testMatch: ['**/*.test.ts'],
};
