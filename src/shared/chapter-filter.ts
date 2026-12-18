/**
 * Filtering the Watch page's chapter list as you type: every word of the query has to appear
 * somewhere in the text, in any order, ignoring case and accents.
 */

/** Text folded for matching: lower case, accents removed. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The words of a query, folded. An empty list means no filter. */
export function filterTerms(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))]
}

/** Whether every term appears in at least one of the texts taken together. */
export function matchesTerms(terms: string[], ...texts: string[]): boolean {
  const haystack = texts.map(fold).join('\n')
  return terms.every((term) => haystack.includes(term))
}

/**
 * The text cut into pieces, the matching ones marked, so they can be highlighted. Offsets are
 * found per character so accented letters keep their place.
 */
export function highlightParts(text: string, terms: string[]): Array<{ text: string; match: boolean }> {
  if (!terms.length || !text) return [{ text, match: false }]
  // Fold one character at a time, remembering where each folded character came from.
  const chars = [...text]
  let folded = ''
  const origin: number[] = []
  let offset = 0
  for (const char of chars) {
    const piece = fold(char)
    for (let i = 0; i < piece.length; i++) origin.push(offset)
    folded += piece
    offset += char.length
  }
  origin.push(text.length)
  const marked = new Array<boolean>(text.length).fill(false)
  for (const term of terms) {
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + 1)) {
      const from = origin[at]
      const to = origin[at + term.length] ?? text.length
      for (let i = from; i < to; i++) marked[i] = true
    }
  }
  const parts: Array<{ text: string; match: boolean }> = []
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1]
    if (last && last.match === marked[i]) last.text += text[i]
    else parts.push({ text: text[i], match: marked[i] })
  }
  return parts
}
