// Short source IDs for the research agents.
//
// Library IDs are UUIDs, which cost a model about 20 tokens each and are easy to
// mistype. The agents see the shortest prefix that is unique across the whole
// library instead (8 hex digits, or 13 characters on the rare clash), and every
// tool accepts either that prefix or the full ID.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A prefix an agent may pass in place of a full UUID. */
export const SHORT_REF = /^[0-9a-f]{8}(?:-[0-9a-f]{4})?$/i
const PREFIX_LENGTHS = [8, 13]

/** Map each ID to the short form shown to agents. IDs that are not UUIDs stay as they are. */
export function shortIds(ids: Iterable<string>): Map<string, string> {
  const all = [...new Set(ids)]
  const counts = PREFIX_LENGTHS.map(length => {
    const count = new Map<string, number>()
    for (const id of all) if (UUID.test(id)) { const prefix = id.slice(0, length).toLowerCase(); count.set(prefix, (count.get(prefix) ?? 0) + 1) }
    return count
  })
  return new Map(all.map(id => {
    if (!UUID.test(id)) return [id, id]
    const index = PREFIX_LENGTHS.findIndex((length, i) => counts[i].get(id.slice(0, length).toLowerCase()) === 1)
    return [id, index < 0 ? id : id.slice(0, PREFIX_LENGTHS[index]).toLowerCase()]
  }))
}

/** Find the ID a full ID or unique short prefix refers to. */
export function resolveRef(ref: string, ids: Iterable<string>): string | undefined {
  const wanted = ref.trim().toLowerCase()
  if (!wanted) return undefined
  const prefix = SHORT_REF.test(wanted)
  const matches: string[] = []
  for (const id of ids) {
    const candidate = id.toLowerCase()
    if (candidate === wanted) return id
    if (prefix && candidate.startsWith(wanted)) matches.push(id)
  }
  return matches.length === 1 ? matches[0] : undefined
}
