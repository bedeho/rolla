import { describe, expect, it } from 'vitest'
import { diagramActorFromText, diagramActorsInSource } from '../src/site/drawing/diagram-actors'

describe('diagram actor ownership', () => {
  it('recognises only an actor prefix at the start of a transition label', () => {
    expect(diagramActorFromText('You: build an elbow-to-knee frame')).toBe('you')
    expect(diagramActorFromText(' opponent: re-establishes the crossface')).toBe('opponent')
    expect(diagramActorFromText('Frame belongs to you:')).toBeNull()
  })

  it('finds every actor represented in Mermaid source', () => {
    const source = `flowchart TD
      A -->|You: establish a frame| B
      B -->|Opponent: wins the crossface| C
      C -->|Both: scramble for inside position| D
      D -->|Result: reset to seated guard| E`

    expect(diagramActorsInSource(source)).toEqual(['you', 'opponent', 'both', 'result'])
  })
})
