import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default tseslint.config(
  { ignores: ['out', 'node_modules', 'resources/whisper', '.claude'] },
  { extends: [js.configs.recommended, ...tseslint.configs.recommended], languageOptions: { globals: globals.node } },
  { files: ['src/renderer/**/*.{ts,tsx}'], languageOptions: { globals: globals.browser }, plugins: { 'react-hooks': reactHooks }, rules: { ...reactHooks.configs.recommended.rules, 'react-hooks/exhaustive-deps': 'off' } },
  // A renderer .tsx module that exports anything but components can't be updated in place by
  // Fast Refresh, so editing it reloads the window and loses state. Put hooks and helpers in .ts files.
  { files: ['src/renderer/**/*.tsx'], plugins: { 'react-refresh': reactRefresh }, rules: { 'react-refresh/only-export-components': ['error', { allowConstantExport: true }] } },
  // The website (site/) is plain browser JavaScript.
  { files: ['site/**/*.js'], languageOptions: { globals: globals.browser } },
  // CommonJS scripts (Electron entry points run directly) must use require().
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' }, rules: { '@typescript-eslint/no-require-imports': 'off' } }
)
