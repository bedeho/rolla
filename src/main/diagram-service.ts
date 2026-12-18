import { Agent, run, setDefaultOpenAIKey } from '@openai/agents'
import type { AppDatabase } from './database'
import { validateDiagramGraph, type DiagramGraph, type DiagramKind } from '../shared/diagram'
import type { AnalysisModel, ReasoningEffort } from '../shared/types'
import { researchDiagramSources } from './diagram-research'
import { runWithOpenAIRetry } from './openai-retry'

const instructions = `You create evidence-backed BJJ diagrams as JSON only: no Markdown, no code fence, no commentary.
Return an object with kind, perspective, scope, note, nodes, and transitions. Each node has id, kind, label, description, parentId, ports, evidence, actor. Each transition has id, source, target, label, guard, effect, actor, evidence.
Valid kinds: state_machine, instructional_flow, decision_tree. States must be durable observable positional/control relationships; actions belong on transitions. Use choice nodes for conditional attack options. A subsystem is a node with kind subsystem; child nodes set parentId to it; only subsystems have ports. Give each subsystem named in/out ports.

Make hierarchy the default for a non-trivial graph: when it has more than 6 nodes, more than 2 meaningful branches, a recurring exchange, or distinct tactical phases, organize it into 2–5 top-level subsystems. The overview must explain the exchange without opening a subsystem; put local states and decisions inside their tactical phase. Nest another subsystem only when it has a distinct objective or internal sequence. Do not return a flat graph simply because it is valid. Prefer a compact overview with focused drill-downs over a single wide graph. When revising to compactify, preserve supported claims and stable ids where possible, but prioritize a clearer hierarchy.

Isolate a coherent subsystem when several external paths (especially three or more) enter it, it recurs, or it has a distinct tactical objective. Use only the evidence provided. Copy relevant evidence objects to claims they support. Keep the graph compact and connected.`

function json(raw: string): unknown { const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i); return JSON.parse((fenced?.[1] ?? raw).trim()) }
export class DiagramService {
  constructor(private database: AppDatabase, private key: () => string | null) {}
  async generate(input: { kind: DiagramKind; prompt: string; instructionalIds: string[]; model: AnalysisModel; effort: ReasoningEffort; current?: DiagramGraph | null }): Promise<DiagramGraph> {
    const key = this.key(); if (!key) throw new Error('Add your OpenAI API key before creating a diagram: click API key in the top bar.')
    const ready = this.database.listVideos().filter(video => input.instructionalIds.includes(video.instructionalId) && video.stage === 'ready' && video.transcriptOrigin)
    if (!ready.length) throw new Error('Choose at least one instructional with a ready transcript.')
    const evidence = await researchDiagramSources({ database: this.database, key, prompt: input.prompt, instructionalIds: input.instructionalIds, model: input.model, effort: input.effort })
    setDefaultOpenAIKey(key)
    const agent = new Agent({ name: 'BJJ diagram architect', model: input.model, modelSettings: { reasoning: { effort: input.effort } }, instructions })
    const revision = input.current ? `\nExisting graph: ${JSON.stringify(input.current)}\nPreserve ids for substantively unchanged nodes and transitions.` : ''
    const result = await runWithOpenAIRetry(() => run(agent, `Requested kind: ${input.kind}\nRequest: ${input.prompt}\nEvidence: ${JSON.stringify(evidence)}${revision}`))
    const graph = validateDiagramGraph(json(String(result.finalOutput ?? '')))
    if (graph.kind !== input.kind) throw new Error(`The generator returned ${graph.kind}, not the requested ${input.kind}.`)
    return graph
  }
}
