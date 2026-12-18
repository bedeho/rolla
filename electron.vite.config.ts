import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), 'processor-worker': resolve('src/main/processor-worker.ts'), 'folder-import-worker': resolve('src/main/folder-import-worker.ts') } } } },
  preload: { plugins: [externalizeDepsPlugin()] },
  // Keep each renderer .tsx module exporting only components (and types), so
  // Fast Refresh can update it in place. Shared helpers belong in .ts files.
  renderer: { plugins: [react()] }
})
