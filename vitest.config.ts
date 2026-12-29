import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The parts of the app's window that tests draw are written as the app's own build reads them.
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['resources/**', 'out/**']
  }
})
