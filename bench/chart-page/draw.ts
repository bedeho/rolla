// Draws a saved answer's flow chart exactly as the chat does: the same steps as MermaidDiagram in
// src/renderer/src/mermaid-diagram.tsx, without the controls around it. Loaded in a hidden window
// by drawCharts in bench/charts.ts. A chart divided into systems is drawn as every view the app has
// of it: the whole with its systems folded, the inside of each, and the whole with all of them open.
import '@fontsource/manrope/latin-400.css'
import '@fontsource/manrope/latin-600.css'
import '@fontsource/manrope/latin-700.css'
import '@fontsource/dm-mono/latin-400.css'
import '@fontsource/dm-mono/latin-500.css'
import type { Citation } from '../../src/shared/types'
import { diagramActorsInSource } from '../../src/shared/diagram-actors'
import { foldSystems, insideSystem, systemsIn } from '../../src/shared/flow-chart'
import { drawMermaid } from '../../src/renderer/src/mermaid-draw'
import { embedMermaidStateFrames, mermaidEvidenceReferences, normalizeMermaidSource, reserveMermaidPreviewSpace } from '../../src/renderer/src/mermaid-svg'

async function drawChart(id: string, source: string, citations: Citation[], frames: Record<string, string>): Promise<Array<{ name: string; svg: string }>> {
  const normalized = normalizeMermaidSource(source); const systems = systemsIn(normalized)
  const views = systems.length
    ? [{ name: 'Whole chart', view: foldSystems(normalized, new Set()) }, ...systems.map(system => ({ name: system.title, view: insideSystem(normalized, system.id) })), { name: 'All open', view: normalized }]
    : [{ name: 'Whole chart', view: normalized }]
  const drawn: Array<{ name: string; svg: string }> = []
  for (const [index, { name, view }] of views.entries()) drawn.push({ name, svg: await drawView(`${id}-${index}`, view, normalized, citations, frames) })
  return drawn
}

async function drawView(id: string, view: string, whole: string, citations: Citation[], frames: Record<string, string>): Promise<string> {
  const references = mermaidEvidenceReferences(view, new Map(citations.flatMap(citation => (citation.id ? [[citation.id, citation] as const] : []))))
  const drawn = await drawMermaid(id, references.length ? reserveMermaidPreviewSpace(view) : view, diagramActorsInSource(whole), 'screen', true)
  return embedMermaidStateFrames(drawn, references, new Map(Object.entries(frames).map(([citation, frameUrl]) => [citation, { frameUrl }])))
}

Object.assign(window, { drawChart })
