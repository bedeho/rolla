import { Agent, run } from '@openai/agents'
import type { AppDatabase } from './database'
import { transcriptTools } from './transcript-tools'
import { forOpenAIAgents } from './agent-tools'
import type { AnalysisModel, Citation, ReasoningEffort, TranscriptSegment } from '../shared/types'
import type { OpenAIAccess } from './openai-access'

const RESEARCH_TURNS = 32
export const instructions = `You gather the smallest useful transcript packet for a BJJ diagram request. Use the transcript tools flexibly: list_instructionals and list_parts show the chosen instructionals, their parts and their chapters; when a chapter title matches the exchange, read from its startMs to the next chapter's. search_transcript finds literal text, one line per hit; read_transcript returns passages of up to about 30 seconds, each tagged [E# startMs-endMs]. Read around useful hits to understand the requested exchange. Do not try to create the diagram. When finished, return only source markers in the form [source:E1], one per selected passage. Select only passages that materially help the diagram builder. Never claim retrieval was truncated or incomplete.`

export async function researchDiagramSources(input: {
  database: AppDatabase; openai: OpenAIAccess; prompt: string; instructionalIds: string[]; model: AnalysisModel; effort: ReasoningEffort
}): Promise<Citation[]> {
  const evidence = new Map<string, Citation>(); let evidenceNo = 0
  const add = (segment: TranscriptSegment) => {
    const found = [...evidence.entries()].find(([, citation]) => citation.videoId === segment.videoId && citation.startMs === segment.startMs && citation.endMs === segment.endMs)
    if (found) return found[0]
    const id = `E${++evidenceNo}`
    evidence.set(id, { id, kind: 'transcript', videoId: segment.videoId, startMs: segment.startMs, endMs: segment.endMs, excerpt: segment.text.slice(0, 800) })
    return id
  }
  const trace = async <T>(_name: string, _args: unknown, fn: () => T | Promise<T>): Promise<T> => fn()
  const researcher = new Agent({
    name: 'BJJ diagram source researcher', model: input.model, modelSettings: { reasoning: { effort: input.effort } }, instructions,
    tools: transcriptTools({ database: input.database, instructionalIds: input.instructionalIds, addEvidence: add, trace }).map(forOpenAIAgents)
  })
  const result = await input.openai.run(() => run(researcher, `Diagram request: ${input.prompt}`, { maxTurns: RESEARCH_TURNS }))
  const selected = new Set<string>(); const marker = /\[source:(E\d+)\]/g
  for (const match of String(result.finalOutput ?? '').matchAll(marker)) selected.add(match[1])
  const packet = [...selected].flatMap(id => evidence.get(id) ?? [])
  if (!packet.length) throw new Error('No relevant transcript passages were selected for this diagram. Refine the diagram prompt.')
  return packet
}
