// Clears a library of the flow charts Rolla made before the chart agent: Mermaid drawings written into
// answers, the diagrams kept beside a conversation, and what was stored to change or reuse them. Rolla
// has one kind of chart now (src/shared/agent-chart.ts), so nothing can show these any more.
import type { Database } from 'better-sqlite3'
import type { Citation } from '../shared/types'

/** What earlier versions asked by themselves when an instructional's conversation was first opened. */
const OWN_QUESTION = 'Map this instructional, then draw the flow chart of its main area.'
const DRAWING = /^[ \t]*```mermaid\b[^\n]*\n[\s\S]*?(?:^[ \t]*```[ \t]*$|$(?![\s\S]))/gim
const TOLD = '*An older kind of flow chart was here. Rolla no longer shows those.*'
/** `diagrams` goes last: it is what tells that a library still has to be cleared. */
const TABLES = ['flow_charts', 'chart_versions', 'instructional_maps', 'diagram_annotations', 'diagrams']

/** An answer without its drawings, and without the clips only they linked to: the chat puts a clip nothing links to under the text. */
export function withoutOldCharts(text: string, citations: Citation[]): { text: string; citations: Citation[] } {
  const words = text.replace(DRAWING, TOLD).trim()
  return { text: words, citations: /\]\(citation:[^)]+\)/.test(text) ? citations.filter(({ id }) => id && words.includes(`citation:${id})`)) : citations }
}

/** Does nothing in a library that is already clear. */
export function removeOldCharts(db: Database): void {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='diagrams'").get()) return
  db.transaction(() => {
    const messages = db.prepare('SELECT id, session_id as sessionId, role, text, citations FROM messages ORDER BY session_id, created_at, rowid').all() as Array<{ id: string; sessionId: string; role: string; text: string; citations: string }>
    const remove = db.prepare('DELETE FROM messages WHERE id=?')
    const rewrite = db.prepare('UPDATE messages SET text=?, citations=? WHERE id=?')
    messages.forEach(({ id, sessionId, role, text, citations }, index) => {
      // Nobody asked this, so the chart that answered it goes with it.
      if (role === 'user' && text === OWN_QUESTION) { remove.run(id); return }
      if (role !== 'assistant' || text.search(DRAWING) < 0) return
      const before = messages[index - 1]
      if (before?.sessionId === sessionId && before.role === 'user' && before.text === OWN_QUESTION) { remove.run(id); return }
      const kept = withoutOldCharts(text, JSON.parse(citations) as Citation[])
      rewrite.run(kept.text, JSON.stringify(kept.citations), id)
    })
    for (const table of TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`)
  })()
}
