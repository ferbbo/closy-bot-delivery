import { baseConfig } from './jest.base.js';

export default { ...baseConfig, roots: ['<rootDir>/src'], testMatch: ['**/*.test.ts'] };
