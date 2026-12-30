import { defineConfig } from 'vitest/config'

// The tests that click through the built app (npm run smoke:setup, after npm run build). They are
// not part of npm test, which needs no build.
export default defineConfig({
  test: {
    include: ['tests/window/**/*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 60_000
  }
})
