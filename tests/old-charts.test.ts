import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { removeOldCharts, withoutOldCharts } from '../src/main/old-charts'
import type { Citation } from '../src/shared/types'

const clip = (id: string): Citation => ({ id, videoId: 'v', startMs: 0, endMs: 1000, excerpt: '' })
const DRAWING = '```mermaid\nflowchart TD\n  a["Guard [▶](citation:c1)"] --> b["Mount"]\n```'
const OWN_QUESTION = 'Map this instructional, then draw the flow chart of its main area.'

describe('an answer with a chart of the older kind', () => {
  it('keeps its words and the clips they link to', () => {
    const kept = withoutOldCharts(`Two ways up [▶](citation:c2).\n\n${DRAWING}\n\nThat is all.`, [clip('c1'), clip('c2')])
    expect(kept.text).toBe('Two ways up [▶](citation:c2).\n\n*An older kind of flow chart was here. Rolla no longer shows those.*\n\nThat is all.')
    expect(kept.citations.map(({ id }) => id)).toEqual(['c2'])
  })
  it('loses a drawing that was cut off', () => {
    expect(withoutOldCharts('Here:\n```mermaid\nflowchart TD\n a --> b', []).text).not.toContain('flowchart')
  })
})

describe('a library with charts of the older kind', () => {
  const library = () => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT, text TEXT, citations TEXT, created_at TEXT);
      CREATE TABLE diagrams (id TEXT); CREATE TABLE diagram_annotations (id TEXT); CREATE TABLE flow_charts (id TEXT); CREATE TABLE made_charts (id TEXT);`)
    const add = (id: string, session: string, role: string, text: string) => db.prepare('INSERT INTO messages VALUES (?,?,?,?,?,?)').run(id, session, role, text, '[]', id)
    add('1', 's', 'user', OWN_QUESTION); add('2', 's', 'assistant', `A chart.\n${DRAWING}`)
    add('3', 's', 'user', 'And from the top?'); add('4', 's', 'assistant', `Like this.\n${DRAWING}`)
    add('5', 't', 'user', 'What is a hook?'); add('6', 't', 'assistant', 'A foot behind the knee.')
    return db
  }
  const messages = (db: Database.Database) => db.prepare('SELECT id, text FROM messages ORDER BY id').all() as Array<{ id: string; text: string }>

  it('loses them, and what only they needed, and nothing else', () => {
    const db = library()
    removeOldCharts(db)
    expect(messages(db).map(({ id }) => id)).toEqual(['3', '4', '5', '6'])
    expect(messages(db)[1].text).toMatch(/^Like this\.\n\*An older kind/)
    expect(messages(db)[3].text).toBe('A foot behind the knee.')
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").pluck().all()).toEqual(['made_charts', 'messages'])
  })
  it('is cleared once: a drawing someone writes later is left alone', () => {
    const db = library()
    removeOldCharts(db)
    db.prepare('UPDATE messages SET text=? WHERE id=?').run(DRAWING, '6')
    removeOldCharts(db)
    expect(messages(db)[3].text).toBe(DRAWING)
  })
})
