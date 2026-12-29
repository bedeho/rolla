// A chart from before the chart agent (src/shared/flow-chart.ts) in the shape charts have now, so that it
// can be looked at and copied like the others.
import type { AgentChart, ChartState, ShownChart } from '../shared/agent-chart'
import { type FlowChart, type FlowPosition, systemsOf } from '../shared/flow-chart'
import type { Citation } from '../shared/types'

/** What the older chart says about a position beside its name. */
function saying({ ending, noRule }: FlowPosition): string {
  if (noRule) return noRule.prefers ? `No rule is taught for choosing; the instructor prefers ${noRule.prefers}.` : ''
  return ending?.kind === 'untaught' ? 'Not taught further.' : ending?.kind === 'cut' ? 'The rest was left out.' : ''
}

export function fromFlowChart(chart: FlowChart, citations: Citation[], titleOf: (videoId: string) => string | undefined): ShownChart {
  const names = new Map<string, string>()
  const videos: ShownChart['videos'] = {}
  const passages = new Map(citations.flatMap(citation => citation.id ? [[citation.id, citation] as const] : []))
  const shortName = (videoId: string): string => {
    const known = names.get(videoId)
    if (known) return known
    const name = `v${names.size + 1}`
    names.set(videoId, name)
    videos[name] = { id: videoId, title: titleOf(videoId) ?? '' }
    return name
  }
  const clipOf = (position: FlowPosition): Pick<ChartState, 'introduced' | 'picture'> => {
    const passage = position.clip ? passages.get(position.clip) : undefined
    if (!passage) return {}
    const video = shortName(passage.videoId); const start = passage.startMs / 1000
    return { introduced: { video, start, duration: Math.max(1, (passage.endMs - passage.startMs) / 1000) }, picture: { video, at: start } }
  }
  // The older chart says that the exchange is over, not who won it: that is whoever made the last move.
  const winner = (id: string): 'you' | 'they' | 'open' => {
    const last = new Set(chart.moves.filter(move => move.to === id).map(move => move.actor))
    return last.size !== 1 ? 'open' : last.has('you') ? 'you' : 'they'
  }
  const states = chart.positions.map((position): ChartState => {
    const over = position.ending?.kind === 'finish' && !position.start
    return {
      id: position.id, name: position.name, description: saying(position), you: '', they: '', places: [],
      kind: position.start ? 'initial' : over ? 'terminal' : 'middle', ...clipOf(position),
      ...(over ? { outcome: { winner: winner(position.id), type: 'position' as const } } : {}),
    }
  })
  const taken = new Set(states.map(state => state.id))
  const fresh = (start: string, index: number): string => {
    let id = `${start}${index + 1}`
    while (taken.has(id)) id += 'x'
    taken.add(id)
    return id
  }
  const systems = systemsOf(chart).map((system, index) => ({ ...system, id: fresh('group', index) }))
  const copy: AgentChart = {
    title: chart.title, summary: chart.scope, players: { you: '', they: '' }, states, junctions: [],
    actions: chart.moves.map((move, index) => ({ id: fresh('move', index), name: move.action, actor: move.actor === 'you' ? 'you' : 'they', from: move.from, to: move.to, condition: null, notes: [] })),
    // Inner systems first: a position is drawn in the first group that has it.
    groups: systems.reverse().map(({ id, name }) => ({ id, name, members: [...chart.positions.filter(position => position.system === name).map(position => position.id), ...systems.filter(other => other.inside === name).map(other => other.id)] })),
    left_out: [], doubts: [],
  }
  return { version: 1, chart: copy, videos }
}
