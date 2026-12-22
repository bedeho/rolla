import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default tseslint.config(
  { ignores: ['out', 'node_modules', 'resources/whisper', 'resources/yt-dlp', '.claude', '**/.wrangler', 'phone/worker-configuration.d.ts', 'mobile/www', 'mobile/ios', 'mobile/android'] },
  { extends: [js.configs.recommended, ...tseslint.configs.recommended], languageOptions: { globals: globals.node } },
  { files: ['src/renderer/**/*.{ts,tsx}'], languageOptions: { globals: globals.browser }, plugins: { 'react-hooks': reactHooks }, rules: { ...reactHooks.configs.recommended.rules, 'react-hooks/exhaustive-deps': 'off' } },
  // A renderer .tsx module that exports anything but components can't be updated in place by
  // Fast Refresh, so editing it reloads the window and loses state. Put hooks and helpers in .ts files.
  { files: ['src/renderer/**/*.tsx'], plugins: { 'react-refresh': reactRefresh }, rules: { 'react-refresh/only-export-components': ['error', { allowConstantExport: true }] } },
  // The website (site/) is plain browser JavaScript.
  { files: ['site/**/*.js'], languageOptions: { globals: globals.browser } },
  // The chart review page, and the page that draws its charts.
  { files: ['bench/chart-page/*.{ts,js}'], languageOptions: { globals: globals.browser } },
  // The phone viewer's client runs in the phone's browser or in the phone app, its server in a Cloudflare Worker.
  { files: ['phone/src/*.ts', 'mobile/src/*.ts'], ignores: ['phone/src/worker.ts'], languageOptions: { globals: globals.browser } },
  { files: ['phone/public/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['phone/src/worker.ts'], languageOptions: { globals: globals.serviceworker } },
  // CommonJS scripts (Electron entry points run directly) must use require().
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' }, rules: { '@typescript-eslint/no-require-imports': 'off' } }
)
