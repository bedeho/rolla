// Builds the website's live chart into site/assets/chart/ (npm run site). The site itself has no
// build step; the workflow that publishes it runs this one first.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import type { AcceptedPlugin, Rule } from 'postcss'
import { defineConfig } from 'vite'

const root = resolve(__dirname, '../..')
const app = resolve(root, 'src/renderer/src')
const drawnWith = [
  ...['chart.tsx', 'map-chart.tsx'].map(file => resolve(__dirname, file)),
  ...['chart-key.tsx', 'chart-full-bar.tsx', ...['canvas.tsx', 'camera.ts', 'scene.tsx', 'detail.tsx'].map(file => `agent-chart/${file}`)].map(file => resolve(app, file)),
].map(file => readFileSync(file, 'utf8')).join('\n') + ' rolla-chart'

/**
 * Keeps the app's styles and the site's apart: everything applies inside .rolla-chart only, and rules
 * for parts of the app that the chart does not use are left out.
 */
const appStylesInTheirPlace: AcceptedPlugin = {
  postcssPlugin: 'rolla-chart-scope',
  OnceExit(css) {
    css.walkAtRules(/^(?:import|font-face)$/, rule => { rule.remove() })
    css.walkRules((rule: Rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes/.test((rule.parent as unknown as { name: string }).name)) return
      const used = rule.selectors.filter(selector => [...selector.matchAll(/\.([A-Za-z][\w-]*)/g)].every(([, name]) => drawnWith.includes(name)))
      if (!used.length) { rule.remove(); return }
      // Of the app's window only its settings are wanted, not how it fills the screen.
      if (used.every(selector => /^(?::root|html|body|#root)$/.test(selector))) rule.each(item => { if (item.type !== 'decl' || !item.prop.startsWith('--')) item.remove() })
      rule.selectors = used.map(selector => selector.startsWith('.rolla-chart') ? selector
        : /^(?::root|html|body)\b/.test(selector) ? selector.replace(/^(?::root|html|body)/, '.rolla-chart') : `.rolla-chart ${selector}`)
    })
    css.walkAtRules(rule => { if (rule.nodes && !rule.nodes.length) rule.remove() })
  },
}

export default defineConfig({
  root,
  base: './',
  publicDir: false,
  logLevel: 'warn',
  plugins: [react()],
  css: { postcss: { plugins: [appStylesInTheirPlace] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: resolve(root, 'site/assets/chart'), emptyOutDir: true, target: 'es2022', cssCodeSplit: false, assetsInlineLimit: 0,
    rollupOptions: {
      input: { chart: resolve(__dirname, 'chart.tsx') }, preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', assetFileNames: ({ names }) => names.some(name => name.endsWith('.css')) ? 'chart.css' : '[name]-[hash][extname]' },
      onwarn: (warning, warn) => { if (warning.code !== 'INVALID_ANNOTATION') warn(warning) },
    },
  },
})
