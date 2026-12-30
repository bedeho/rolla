import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The parts of the app's window that tests draw are written as the app's own build reads them.
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['tests/**/*.test.ts'],
    // tests/window clicks through the built app: npm run smoke:setup (vitest.window.config.ts).
    exclude: ['resources/**', 'out/**', 'tests/window/**']
  }
})
