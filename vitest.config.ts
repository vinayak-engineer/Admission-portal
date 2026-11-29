import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
    fileParallelism: false,
    // Tests never touch the real data/ folder.
    env: { DATA_DIR: path.join(os.tmpdir(), 'admissions-portal-test-data'), NODE_ENV: 'test', PORTAL_NO_KEYCHAIN: '1' },
  },
});
