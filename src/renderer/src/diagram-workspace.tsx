import { useEffect, useState, type ReactElement } from 'react'
import { ReactFlow, Background, Controls, MiniMap, Handle, Position, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ChevronLeft, CircleDot, FileDown, FilePlus2, GitBranch, LoaderCircle, Network, Pin, Search, Trash2 } from 'lucide-react'
import type { AnalysisModel, ChatSession, Diagram, DiagramAnnotation, DiagramKind, Instructional, ReasoningEffort } from '../../shared/types'
import { errorText, notifyError, useDelayedFlag, useResource } from './feedback'
import { ErrorNotice, LoadingRegion, Skeleton } from './feedback-ui'
// The diagram loading and transition rules live with the Watch page's.
import './watch-view.css'

const kindLabel: Record<DiagramKind, string> = { state_machine: 'State machine', instructional_flow: 'Instructional flow', decision_tree: 'Attack-chain tree' }
const kindIcon: Record<DiagramKind, typeof Network> = { state_machine: Network, instructional_flow: GitBranch, decision_tree: CircleDot }
type Detail = { diagram: Diagram; annotations: DiagramAnnotation[] }
type AnnotationInput = Omit<DiagramAnnotation, 'id'|'createdAt'|'updatedAt'> & { id?: string }

function FlowNode({ data }: { data: { label: string; detail: string; subsystem: boolean; entry: string[]; exit: string[]; pinned: boolean } }): ReactElement {
  return <div className={`flow-node${data.subsystem ? ' subsystem' : ''}`}><Handle type="target" position={Position.Left} /><strong>{data.label}</strong>{data.detail && <small>{data.detail}</small>}{data.subsystem && <em>{data.entry.join(', ') || 'no entry port'} · {data.exit.join(', ') || 'no exit port'}</em>}{data.pinned && <Pin size={12} />}<Handle type="source" position={Position.Right} /></div>
}
const nodeTypes = { diagram: FlowNode }

// Where the placeholder's boxes sit, as shares of its canvas: a few states joined left to right.
const SKELETON_NODES = [
  { left: '6%', top: '40%', width: '20%' },
  { left: '38%', top: '14%', width: '22%' },
  { left: '38%', top: '64%', width: '22%' },
  { left: '72%', top: '40%', width: '21%' },
]
const SKELETON_LINKS = [
  { left: '26%', top: '45%', width: '12%', rotate: -32 },
  { left: '26%', top: '55%', width: '12%', rotate: 32 },
  { left: '60%', top: '28%', width: '12%', rotate: 32 },
  { left: '60%', top: '72%', width: '12%', rotate: -32 },
]

/**
 * A diagram on its way: a gray canvas with a few node-shaped boxes. `status` says what is
 * happening when it takes a while, like a model drawing the diagram.
 */
export function DiagramSkeleton({ label, status, height = 260 }: { label: string; status?: string; height?: number }): ReactElement {
  return (
    <LoadingRegion label={label} className="diagram-skeleton">
      <div className="diagram-skeleton-canvas" style={{ height }}>
        {SKELETON_LINKS.map((link, index) => <Skeleton key={`link-${index}`} className="diagram-skeleton-link" height={2} style={{ left: link.left, top: link.top, width: link.width, transform: `rotate(${link.rotate}deg)` }} />)}
        {SKELETON_NODES.map((node, index) => <Skeleton key={index} className="diagram-skeleton-node" height={46} radius={8} style={{ left: node.left, top: node.top, width: node.width }} />)}
      </div>
      {status && <p className="diagram-skeleton-status"><LoaderCircle className="spin" size={14} aria-hidden="true" /> {status}</p>}
    </LoadingRegion>
  )
}

/** The library while its diagrams load: cards shaped like the real ones. */
function DiagramLibrarySkeleton(): ReactElement {
  return <LoadingRegion label="Loading diagrams" className="diagram-library">{Array.from({ length: 4 }, (_, index) => <div key={index} className="diagram-card diagram-card-skeleton"><Skeleton width={22} height={22} radius={6} /><span><Skeleton width={`${55 + index * 9}%`} height={14} /><Skeleton width="45%" height={11} /></span></div>)}</LoadingRegion>
}

export function DiagramWorkspace({ session, instructionals, model, effort, onClose }: { session: ChatSession | null; instructionals: Instructional[]; model: AnalysisModel; effort: ReasoningEffort; onClose: () => void }): ReactElement {
  const library = useResource(() => window.rolla.diagrams.list(session!.id), [session?.id], { enabled: Boolean(session) })
  const items = library.data ?? []
  const [detail, setDetail] = useState<Detail | null>(null)
  const [creating, setCreating] = useState(false); const [title, setTitle] = useState(''); const [kind, setKind] = useState<DiagramKind>('state_machine'); const [prompt, setPrompt] = useState(''); const [sources, setSources] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const [trail, setTrail] = useState<string[]>([]); const [selected, setSelected] = useState<string | null>(null); const [query, setQuery] = useState(''); const [actor, setActor] = useState('')
  // The diagram being opened, and the one being deleted, so each shows its own progress.
  const [opening, setOpening] = useState<string | null>(null); const [deleting, setDeleting] = useState(false)
  const showOpening = useDelayedFlag(opening !== null && !detail, 150)
  useEffect(() => { setDetail(null); setCreating(false); setSources(instructionals.map(item => item.id)) }, [session?.id, instructionals])
  // A refresh after a change keeps the list on screen; a failed one is said, not shown as an empty library.
  const reloadLibrary = async () => { if (!session) return; try { library.setData(await window.rolla.diagrams.list(session.id)) } catch (caught) { notifyError('Couldn’t refresh the diagram list', caught) } }
  const open = async (id: string) => {
    setOpening(id)
    try { const result = await window.rolla.diagrams.get(id); if (result) { setDetail(result); setTrail([]); setSelected(null); setError('') } else notifyError('That diagram is no longer there'); return Boolean(result) } catch (caught) { notifyError('Couldn’t open this diagram', caught); return false } finally { setOpening(null) }
  }
  // Building and revising ask a model, which can take a minute; whatever happens, the buttons come back.
  const generate = async (run: () => Promise<Diagram>) => {
    setBusy(true); setError('')
    try { const result = await run(); await reloadLibrary(); await open(result.id); if (result.error) setError(result.error) } catch (caught) { setError(errorText(caught)) } finally { setBusy(false) }
  }
  const create = () => { if (!session || !prompt.trim() || !sources.length) return; void generate(() => window.rolla.diagrams.create({ sessionId: session.id, title: title || prompt.slice(0, 56), kind, instructionalIds: sources, prompt, model, effort })) }
  const revise = () => { if (!detail || !prompt.trim()) return; void generate(() => window.rolla.diagrams.revise(detail.diagram.id, prompt, model, effort)) }
  const compactify = () => { if (!detail) return; void generate(() => window.rolla.diagrams.revise(detail.diagram.id, 'Compactify this diagram into a clear hierarchical model. Preserve all supported claims, evidence, perspective, and meaningful branches. Organize non-trivial material into 2–5 top-level subsystems for the major tactical phases or control systems, with focused child nodes for the local sequence or decision. Keep the overview readable and retain stable ids where possible.', model, effort)) }
  const remove = async (id: string) => {
    if (!window.confirm('Delete this diagram and its annotations?')) return
    setDeleting(true)
    try { await window.rolla.diagrams.delete(id); setDetail(null); await reloadLibrary() } catch (caught) { notifyError('Couldn’t delete the diagram', caught) } finally { setDeleting(false) }
  }
  const saveAnnotation = async (input: AnnotationInput) => {
    try { const saved = await window.rolla.diagrams.saveAnnotation(input); setDetail(current => current && ({ ...current, annotations: [...current.annotations.filter(item => item.id !== saved.id), saved] })) } catch (caught) { notifyError('Couldn’t save your change to this node', caught) }
  }
  if (!detail) return <section className="workspace rise-in"><header className="workspace-head"><div><p className="eyebrow">THIS ANALYSIS</p><h1>Diagrams</h1><p>Evidence-backed maps for “{session?.title ?? 'this analysis'}”.</p></div><div className="diagram-header-actions"><button className="new" onClick={() => setCreating(x => !x)}><FilePlus2 /> New diagram</button><button className="back-link" onClick={onClose}>Close</button></div></header>{creating && <section className="diagram-create rise-in"><input value={title} onChange={e => setTitle(e.target.value)} placeholder="Diagram title (optional)" /><select value={kind} onChange={e => setKind(e.target.value as DiagramKind)}>{Object.entries(kindLabel).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select><textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Describe the exchange or sequence to model…" /><div className="diagram-source-picker">{instructionals.map(item => <label key={item.id}><input type="checkbox" checked={sources.includes(item.id)} onChange={() => setSources(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} /> {item.title}</label>)}</div><button className="new" disabled={busy || !prompt.trim() || !sources.length} onClick={create}>{busy ? 'Building…' : 'Create evidence-backed diagram'}</button></section>}{busy && <DiagramSkeleton label="Building the diagram" status="Building the diagram from the evidence. This can take a minute." />}{error && <ErrorNotice compact className="diagram-workspace-notice" title="Couldn’t build the diagram" error={error} />}{showOpening ? <DiagramSkeleton label="Opening the diagram" height={320} /> : library.error && !library.data ? <ErrorNotice title="Couldn’t load the diagrams" error={library.error} onRetry={() => void library.reload()} retrying={library.loading} /> : library.loading && !library.data ? <DiagramLibrarySkeleton /> : <div className="diagram-library stagger-in">{items.map(item => { const Icon = kindIcon[item.kind]; return <button key={item.id} className={`diagram-card${opening === item.id ? ' opening' : ''}`} aria-busy={opening === item.id || undefined} disabled={opening !== null} onClick={() => void open(item.id)}><Icon /><span><strong>{item.title}</strong><small>{kindLabel[item.kind]} · {item.instructionalIds.length} source{item.instructionalIds.length === 1 ? '' : 's'}</small></span><em className={`diagram-status ${item.status}`}>{item.status}</em></button> })}{!items.length && !creating && <p className="empty">No diagrams for this analysis yet. Create a focused map from the library.</p>}</div>}</section>
  return <DiagramEditor detail={detail} trail={trail} setTrail={setTrail} selected={selected} setSelected={setSelected} query={query} setQuery={setQuery} actor={actor} setActor={setActor} error={error} prompt={prompt} setPrompt={setPrompt} busy={busy} deleting={deleting} onBack={() => { setDetail(null); setError('') }} onRevise={revise} onCompactify={compactify} onAnnotation={saveAnnotation} onDelete={() => void remove(detail.diagram.id)} />
}

function DiagramEditor(props: { detail: Detail; trail: string[]; setTrail: (value: string[]) => void; selected: string | null; setSelected: (value: string | null) => void; query: string; setQuery: (value: string) => void; actor: string; setActor: (value: string) => void; error: string; prompt: string; setPrompt: (value: string) => void; busy: boolean; deleting: boolean; onBack: () => void; onRevise: () => void; onCompactify: () => void; onDelete: () => void; onAnnotation: (input: AnnotationInput) => Promise<void> }): ReactElement {
  const { diagram, annotations } = props.detail; const graph = diagram.graph!; const parentId = props.trail.at(-1) ?? null
  const [exporting, setExporting] = useState(false); const [exportStatus, setExportStatus] = useState(''); const [exportError, setExportError] = useState<unknown>(null)
  const [openingEvidence, setOpeningEvidence] = useState(false)
  const exportPdf = async () => { setExportStatus(''); setExportError(null); setExporting(true); try { const path = await window.rolla.diagrams.exportPdf(diagram.id); if (path) setExportStatus('PDF saved.') } catch (error) { setExportError(error) } finally { setExporting(false) } }
  const overlays = new Map<string, DiagramAnnotation>(annotations.filter(item => !item.needsReview).map(item => [item.nodeId, item]))
  const visible = graph.nodes.filter(node => (overlays.get(node.id)?.parentId ?? node.parentId) === parentId).filter(node => !props.query || `${node.label} ${node.description}`.toLowerCase().includes(props.query.toLowerCase())).filter(node => !props.actor || node.actor === props.actor)
  const nodes: Node[] = visible.map((item, index) => { const overlay = overlays.get(item.id); return { id: item.id, type: 'diagram', position: { x: 80 + (index % 3) * 270, y: 80 + Math.floor(index / 3) * 180 }, data: { label: overlay?.label ?? item.label, detail: item.description, subsystem: item.kind === 'subsystem', entry: item.ports.filter(port => port.direction === 'in').map(port => port.label), exit: item.ports.filter(port => port.direction === 'out').map(port => port.label), pinned: Boolean(overlay?.pinned) } } })
  const visibleIds = new Set(visible.map(item => item.id)); const edges: Edge[] = graph.transitions.filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target)).map(edge => ({ id: edge.id, source: edge.source, target: edge.target, label: edge.label, animated: edge.actor === 'both', style: { stroke: edge.actor === 'opponent' ? '#ff9a4d' : '#8cb4ff' } }))
  const node = graph.nodes.find(item => item.id === props.selected) ?? null; const annotation = node ? overlays.get(node.id) : null
  const openEvidence = async () => {
    const citation = node?.evidence[0]; if (!citation) return
    setOpeningEvidence(true)
    try { const url = await window.rolla.media.snippet(citation.videoId, Math.max(0, citation.startMs - 3000), citation.endMs + 3000); if (url) window.open(url); else notifyError('That local video is no longer available.') } catch (error) { notifyError('Couldn’t open the source evidence', error) } finally { setOpeningEvidence(false) }
  }
  // Each revision swaps in with a short fade, instead of the canvas changing under the pointer.
  const revision = `${diagram.id}:${diagram.updatedAt}`
  return <section className="workspace diagram-editor rise-in"><header className="workspace-head"><div><button className="back-link" onClick={props.onBack}><ChevronLeft /> Diagrams</button><p className="eyebrow">{kindLabel[diagram.kind]}</p><h1>{diagram.title}</h1><p>{graph.perspective} · {graph.scope}</p></div><div className="diagram-header-actions"><button className="new" disabled={props.busy} onClick={props.onCompactify}><GitBranch /> {props.busy ? 'Compactifying…' : 'Compactify'}</button><button className="new" disabled={exporting} aria-busy={exporting || undefined} onClick={() => void exportPdf()}>{exporting ? <LoaderCircle className="spin" /> : <FileDown />} {exporting ? 'Exporting…' : 'Export PDF'}</button><button className="icon-button danger" title="Delete diagram" aria-label="Delete diagram" disabled={props.deleting} aria-busy={props.deleting || undefined} onClick={props.onDelete}>{props.deleting ? <LoaderCircle className="spin" /> : <Trash2 />}</button></div></header>{exportStatus && <p className="diagram-export-status fade-in" role="status">{exportStatus}</p>}{Boolean(exportError) && <ErrorNotice compact className="diagram-workspace-notice" title="Couldn’t export the PDF" error={exportError} onRetry={() => void exportPdf()} retrying={exporting} />}{props.error && props.error !== diagram.error && <ErrorNotice compact className="diagram-workspace-notice" title="Couldn’t revise the diagram" error={props.error} />}{diagram.error && <p className="diagram-workspace-error">{diagram.error}</p>}<div className="diagram-breadcrumb"><button onClick={() => props.setTrail([])}>Overview</button>{props.trail.map(id => <button key={id} onClick={() => props.setTrail(props.trail.slice(0, props.trail.indexOf(id) + 1))}>/ {graph.nodes.find(node => node.id === id)?.label}</button>)}</div><div className="diagram-toolbar"><label><Search size={15} /><input value={props.query} onChange={e => props.setQuery(e.target.value)} placeholder="Filter nodes" /></label><select value={props.actor} onChange={e => props.setActor(e.target.value)}><option value="">All actors</option><option value="you">You</option><option value="opponent">Opponent</option><option value="both">Both</option><option value="result">Result</option></select></div><div key={revision} className={`diagram-canvas-layout diagram-revision${props.busy ? ' revising' : ''}`} aria-busy={props.busy || undefined}><div className="diagram-flow"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView onNodeClick={(_, clicked) => { const current = graph.nodes.find(item => item.id === clicked.id)!; if (current.kind === 'subsystem') props.setTrail([...props.trail, current.id]); else props.setSelected(current.id) }} onPaneClick={() => props.setSelected(null)}><Background /><MiniMap /><Controls /></ReactFlow>{props.busy && <div className="diagram-revising-note" role="status"><LoaderCircle className="spin" size={15} aria-hidden="true" /> Revising the diagram. This can take a minute.</div>}</div><aside className="diagram-detail">{node ? <div key={node.id} className="fade-in"><h2>{overlays.get(node.id)?.label ?? node.label}</h2><p>{node.description}</p><dl><dt>Actor</dt><dd>{node.actor ?? '—'}</dd><dt>Evidence</dt><dd>{node.evidence.length ? <button disabled={openingEvidence} aria-busy={openingEvidence || undefined} onClick={() => void openEvidence()}>{openingEvidence ? 'Preparing the clip…' : 'Open source evidence'}</button> : 'No direct citation'}</dd></dl><label>Display label<input defaultValue={annotation?.label ?? ''} onBlur={e => void props.onAnnotation({ id: annotation?.id, diagramId: diagram.id, nodeId: node.id, text: annotation?.text ?? '', pinned: annotation?.pinned ?? false, label: e.target.value || null, parentId: annotation?.parentId ?? null, needsReview: false })} /></label><label>Manual grouping<select value={annotation?.parentId ?? node.parentId ?? ''} onChange={e => void props.onAnnotation({ id: annotation?.id, diagramId: diagram.id, nodeId: node.id, text: annotation?.text ?? '', pinned: annotation?.pinned ?? false, label: annotation?.label ?? null, parentId: e.target.value || null, needsReview: false })}><option value="">Overview / root</option>{graph.nodes.filter(item => item.kind === 'subsystem' && item.id !== node.id).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>Note<textarea defaultValue={annotation?.text ?? ''} onBlur={e => void props.onAnnotation({ id: annotation?.id, diagramId: diagram.id, nodeId: node.id, text: e.target.value, pinned: annotation?.pinned ?? false, label: annotation?.label ?? null, parentId: annotation?.parentId ?? null, needsReview: false })} /></label><button onClick={() => void props.onAnnotation({ id: annotation?.id, diagramId: diagram.id, nodeId: node.id, text: annotation?.text ?? '', pinned: !annotation?.pinned, label: annotation?.label ?? null, parentId: annotation?.parentId ?? null, needsReview: false })}><Pin size={14} /> {annotation?.pinned ? 'Unpin' : 'Pin'}</button></div> : <><h2>Inspect a node</h2><p>Click a state, step, decision, or outcome for its evidence and review notes. Click a subsystem to dive in.</p></>}<h3>Needs review</h3>{annotations.filter(item => item.needsReview).map(item => <p key={item.id} className="review-item">{item.label || item.nodeId}: {item.text || 'Saved edit no longer matches this revision.'}</p>)}</aside></div><section className="diagram-revise"><textarea value={props.prompt} onChange={e => props.setPrompt(e.target.value)} placeholder="Request an in-place evidence-backed revision…" /><button className="new" disabled={props.busy || !props.prompt.trim()} onClick={props.onRevise}>{props.busy ? 'Revising…' : 'Revise diagram'}</button></section></section>
}
