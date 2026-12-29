// Builds the website's live chart into site/assets/chart/ (npm run site). The site itself has no
// build step; the workflow that publishes it runs this one first.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import type { AcceptedPlugin, Rule } from 'postcss'
import { defineConfig } from 'vite'

const root = resolve(__dirname, '../..')
const drawnWith = ['src/site/chart.tsx', ...['mermaid-diagram.tsx', 'chart-ask.tsx', 'chart-key.tsx', 'mermaid-svg.ts', 'mermaid-draw.ts', 'system-trail.tsx', 'system-passage.ts', 'feedback-ui.tsx'].map(file => `src/renderer/src/${file}`)]
  .map(file => readFileSync(resolve(root, file), 'utf8')).join('\n') + ' rolla-chart rollaOutside'

/**
 * Keeps the app's styles and the site's apart: everything applies inside .rolla-chart only, and rules
 * for parts of the app that the chart does not use are left out. The pointer's tip is put on the
 * page itself, so its rule is left as it is.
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
      rule.selectors = used.map(selector => selector.startsWith('.diagram-tip') || selector.startsWith('.rolla-chart') ? selector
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
  plugins: [react(), {
    name: 'site-parts', enforce: 'pre',
    // Clip players and the diagrams drawer come with the chart in the app, and are no part of the page.
    resolveId: (source, importer) => !importer?.includes('/renderer/') ? null
      : source === './video-players' ? resolve(__dirname, 'no-clips.tsx') : source === './diagram-workspace' ? resolve(__dirname, 'no-drawer.tsx')
      : source === './agent-chart/agent-chart' || source === './chart-full-bar' ? resolve(__dirname, 'no-app-charts.tsx')
      // The page's chart is drawn one way only, so the other way's code (over a megabyte) stays off the site.
      : source === '@mermaid-js/layout-elk' ? resolve(__dirname, 'no-elk.ts') : null,
  }],
  css: { postcss: { plugins: [appStylesInTheirPlace] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: resolve(root, 'site/assets/chart'), emptyOutDir: true, target: 'es2022', cssCodeSplit: false, assetsInlineLimit: 0,
    rollupOptions: {
      input: { chart: resolve(__dirname, 'chart.tsx') }, preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', assetFileNames: 'chart[extname]' },
      onwarn: (warning, warn) => { if (warning.code !== 'INVALID_ANNOTATION') warn(warning) },
    },
  },
})
