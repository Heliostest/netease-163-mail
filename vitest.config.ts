import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The stdio and loopback tests spawn processes and bind sockets; keep them off the same
    // event loop so a slow child process cannot stall the protocol tests.
    pool: 'forks',
  },
});
