// What a fake OpenAI answers while the app makes the flow chart of the demo instructional
// (scripts/lib/demo-library.ts), for the tests that go from signing up to a finished chart:
// signup-to-chart.test.ts, and ../window/setup.test.ts in the app's own window.
import type { AgentNotes } from '../../src/main/chart-agent/checks'
import type { AgentChart } from '../../src/shared/agent-chart'
import { responsesStream } from '../fake-responses'

const NOTES: AgentNotes = {
  places: [{ id: 'p-guard', name: 'Closed guard', you: 'On your back', they: 'Kneeling' }, { id: 'p-mount', name: 'Mount', you: 'On top', they: 'On their back' }],
  notes: [{ id: 'n-sweep', where: { video: 'v1', start: 10, duration: 20 }, begins: 'p-guard', begins_shown_by: { how: 'said', at: 0, words: 'hip bump sweep from closed guard' }, depends_on: null, actor: 'you', move: 'Bump them over with your hips', ends: 'p-mount' }],
}
export const CHART: AgentChart = {
  title: 'The hip bump sweep', summary: 'One sweep, from closed guard to mount.', players: { you: 'The guard player', they: 'The passer' },
  states: [
    { id: 's-guard', name: 'Closed guard', description: 'Your legs are locked around them.', kind: 'initial', you: 'On your back', they: 'Kneeling', introduced: { video: 'v1', start: 0, duration: 5 }, picture: { video: 'v1', at: 3 }, places: ['p-guard'] },
    { id: 's-mount', name: 'Mount', description: 'You are on top with your weight settled.', kind: 'terminal', you: 'On top', they: 'On their back', introduced: { video: 'v1', start: 25, duration: 5 }, picture: { video: 'v1', at: 28 }, places: ['p-mount'], outcome: { winner: 'you', type: 'points' } },
  ],
  junctions: [],
  actions: [{ id: 'a-sweep', name: 'Hip bump sweep', actor: 'you', from: 's-guard', to: 's-mount', condition: null, shown: { video: 'v1', start: 10, duration: 20 }, preview: { video: 'v1', start: 20, duration: 5 }, notes: ['n-sweep'] }],
  groups: [], left_out: [], doubts: [],
}
/** The same with a mistake the app finds, and sends back: the move ends after the video does. */
const FIRST_TRY: AgentChart = { ...CHART, actions: [{ ...CHART.actions[0], shown: { video: 'v1', start: 30, duration: 20 } }] }

const thinking = (id: string) => ({ id, type: 'reasoning', summary: [], encrypted_content: 'gAAAA' })
const calls = (name: string, input: object) => ({ id: `fc_${name}`, type: 'function_call', status: 'completed', call_id: `call_${name}`, name, arguments: JSON.stringify(input) })
const says = (value: object) => ({ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(value), annotations: [] }] })
const tokens = (input: number, cached: number, written: number, output: number) => ({ input_tokens: input, input_tokens_details: { cached_tokens: cached, cache_write_tokens: written }, output_tokens: output, total_tokens: input + output })

/** The replies in order, with about the tokens a real chart takes, and what each costs in micro-dollars. */
export const CHART_REPLIES = [
  // $2.50 per million written to the cache, $10 per million out.
  { output: [thinking('rs_1'), calls('view_sheets', { stretches: [{ video: 'v1', start: 10, end: 30, pictures: 6 }] }), calls('view_frames', { moments: [{ video: 'v1', at: 3 }, { video: 'v1', at: 28 }] })], usage: tokens(60_000, 0, 60_000, 3_000), costs: 180_000 },
  // What was read before costs $0.10 per million.
  { output: [thinking('rs_2'), calls('save_notes', NOTES)], usage: tokens(90_000, 60_000, 30_000, 8_000), costs: 161_000 },
  // What is neither read from the cache nor written to it costs $2 per million.
  { output: [thinking('rs_3'), says(FIRST_TRY)], usage: tokens(100_000, 90_000, 0, 12_000), costs: 149_000 },
  { output: [says({ replace: { actions: CHART.actions }, remove: [] })], usage: tokens(115_000, 90_000, 0, 1_000), costs: 69_000 },
]

/** Gives the replies one after another, and refuses anything asked after them. */
export function chartReplies(): () => Response {
  const left = [...CHART_REPLIES]
  return () => {
    const next = left.shift()
    return next ? responsesStream({ id: `resp_${CHART_REPLIES.length - left.length}`, output: next.output, usage: next.usage }, 'gpt-6.2-sol') : new Response('{"error":{"message":"Nothing more was expected."}}', { status: 400 })
  }
}
