import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testMatch: '**/*.test.ts',
  outputDir: '../test-results',
  globalSetup: '../../server/test/integration/support/global-setup.ts',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  // A test that only passes the second time has something to say: nobody hides it here.
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    // The tablet of the restaurant, in landscape.
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
  },
});
