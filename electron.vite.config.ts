import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { sentryVitePlugin } from '@sentry/vite-plugin'

// With SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT set, a build uploads its source maps to Sentry
// and leaves them out of the app, so crash reports (src/main/crash-reports.ts) show the TypeScript
// lines that failed. Without the token, and in `npm run dev`, builds are unchanged.
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const sourceMaps = (mode: string) => (mode === 'production' && process.env.SENTRY_AUTH_TOKEN ? [sentryVitePlugin({ release: { name: `Rolla@${version}` }, sourcemaps: { delete: true }, telemetry: false })] : [])

export default defineConfig(({ mode }) => ({
  // The fonts are put into the bundle as data: URLs (src/main/pdf-fonts.ts), not loaded as packages.
  main: { plugins: [externalizeDepsPlugin({ exclude: ['@fontsource/manrope', '@fontsource/dm-mono'] }), ...sourceMaps(mode)], build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), 'processor-worker': resolve('src/main/processor-worker.ts'), 'folder-import-worker': resolve('src/main/folder-import-worker.ts') } } } },
  // phone-host: the hidden window that connects phones to this Mac (src/main/phone-viewer.ts).
  preload: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: { index: resolve('src/preload/index.ts'), 'phone-host': resolve('src/preload/phone-host.ts') } } } },
  // Keep each renderer .tsx module exporting only components (and types), so
  // Fast Refresh can update it in place. Shared helpers belong in .ts files.
  renderer: { plugins: [react(), ...sourceMaps(mode)], build: { rollupOptions: { input: { index: resolve('src/renderer/index.html'), 'phone-host': resolve('src/renderer/phone-host.html') } } } }
}))
