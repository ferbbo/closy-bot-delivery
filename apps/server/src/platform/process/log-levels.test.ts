import { describe, expect, it } from '@jest/globals';

import { enabledLogLevels } from './log-levels.js';

describe('enabledLogLevels', () => {
  it('includes the configured level and every more severe one', () => {
    expect(enabledLogLevels('info')).toEqual(['log', 'warn', 'error', 'fatal']);
    expect(enabledLogLevels('error')).toEqual(['error', 'fatal']);
    expect(enabledLogLevels('debug')).toEqual(['debug', 'log', 'warn', 'error', 'fatal']);
  });
});
