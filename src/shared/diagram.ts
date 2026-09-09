import { z } from 'zod'
import type { Citation } from './types'

export const DIAGRAM_KINDS = ['state_machine', 'instructional_flow', 'decision_tree'] as const
export type DiagramKind = (typeof DIAGRAM_KINDS)[number]
export const DIAGRAM_NODE_KINDS = ['state', 'step', 'decision', 'subsystem', 'outcome'] as const
export type DiagramNodeKind = (typeof DIAGRAM_NODE_KINDS)[number]

export interface DiagramPort { id: string; label: string; direction: 'in' | 'out' }
export interface DiagramNode {
  id: string; kind: DiagramNodeKind; label: string; description: string; parentId: string | null
  ports: DiagramPort[]; evidence: Citation[]; actor: 'you' | 'opponent' | 'both' | 'result' | null
}
export interface DiagramTransition {
  id: string; source: string; target: string; label: string; guard: string | null; effect: string | null
  actor: 'you' | 'opponent' | 'both' | 'result' | null; evidence: Citation[]
}
export interface DiagramGraph { kind: DiagramKind; perspective: string; scope: string; note: string; nodes: DiagramNode[]; transitions: DiagramTransition[] }

const citation = z.object({ id: z.string().optional(), kind: z.enum(['transcript', 'visual']).optional(), videoId: z.string(), startMs: z.number().nonnegative(), endMs: z.number().nonnegative(), excerpt: z.string(), framePath: z.string().nullable().optional() })
const node = z.object({ id: z.string().min(1), kind: z.enum(DIAGRAM_NODE_KINDS), label: z.string().min(1), description: z.string(), parentId: z.string().nullable(), ports: z.array(z.object({ id: z.string().min(1), label: z.string().min(1), direction: z.enum(['in', 'out']) })), evidence: z.array(citation), actor: z.enum(['you', 'opponent', 'both', 'result']).nullable() })
const transition = z.object({ id: z.string().min(1), source: z.string().min(1), target: z.string().min(1), label: z.string().min(1), guard: z.string().nullable(), effect: z.string().nullable(), actor: z.enum(['you', 'opponent', 'both', 'result']).nullable(), evidence: z.array(citation) })
export const diagramGraphSchema = z.object({ kind: z.enum(DIAGRAM_KINDS), perspective: z.string().min(1), scope: z.string().min(1), note: z.string(), nodes: z.array(node).min(1), transitions: z.array(transition) })

export function validateDiagramGraph(input: unknown): DiagramGraph {
  const graph = diagramGraphSchema.parse(input)
  const ids = new Set<string>()
  for (const item of graph.nodes) {
    if (ids.has(item.id)) throw new Error(`Diagram contains duplicate node id: ${item.id}`)
    ids.add(item.id)
    if (item.parentId && item.parentId === item.id) throw new Error(`Node ${item.id} cannot contain itself.`)
    if (item.kind !== 'subsystem' && item.ports.length) throw new Error(`Only subsystems may declare ports.`)
  }
  for (const item of graph.nodes) if (item.parentId && (!ids.has(item.parentId) || graph.nodes.find(x => x.id === item.parentId)?.kind !== 'subsystem')) throw new Error(`Node ${item.id} has an invalid parent subsystem.`)
  for (const edge of graph.transitions) if (!ids.has(edge.source) || !ids.has(edge.target)) throw new Error(`Transition ${edge.id} references an unknown node.`)
  if (graph.kind === 'state_machine' && graph.nodes.some(item => !['state', 'subsystem', 'outcome'].includes(item.kind))) throw new Error('State machines may contain only states, subsystems, and outcomes.')
  return graph
}
