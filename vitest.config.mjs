import { defineConfig } from 'vitest/config';

// Own config on purpose: vite.config.ts pulls in the Vue and single-file
// plugins, which the OpenDeck code (plain node ESM) has no use for.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['opendeck/**/*.test.mjs']
  }
});
