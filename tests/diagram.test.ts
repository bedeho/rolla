import { describe, expect, it } from 'vitest'
import { validateDiagramGraph } from '../src/shared/diagram'

const graph = () => ({ kind: 'state_machine' as const, perspective: 'bottom', scope: 'guard exchange', note: '', nodes: [
  { id: 'guard', kind: 'state' as const, label: 'Guard retained', description: '', parentId: null, ports: [], evidence: [], actor: 'you' as const },
  { id: 'chain', kind: 'subsystem' as const, label: 'Attack chain', description: '', parentId: null, ports: [{ id: 'enter', label: 'entry', direction: 'in' as const }], evidence: [], actor: null },
], transitions: [{ id: 't', source: 'guard', target: 'chain', label: 'attack', guard: null, effect: null, actor: 'you' as const, evidence: [] }] })

describe('diagram graph validation', () => {
  it('accepts a hierarchical state machine', () => expect(validateDiagramGraph(graph()).nodes).toHaveLength(2))
  it('rejects dangling transitions', () => expect(() => validateDiagramGraph({ ...graph(), transitions: [{ ...graph().transitions[0], target: 'missing' }] })).toThrow('unknown node'))
  it('rejects ports on non-subsystems', () => expect(() => validateDiagramGraph({ ...graph(), nodes: [{ ...graph().nodes[0], ports: [{ id: 'p', label: 'x', direction: 'in' }] }, graph().nodes[1]] })).toThrow('Only subsystems'))
})
