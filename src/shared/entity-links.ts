// Instructionals and store products shown as cards in chat.
//
// The analyst writes [instructional:<short id>] for an instructional in the library and
// [store:P1] for a product from the store catalogue (src/main/store-catalog.ts). When the
// answer is saved, each marker becomes an ordinary Markdown link with its own scheme,
// [Title](instructional:<id>) or [Title](store:<product key>), which the chat renders as a
// card. The title in the link is only a fallback for when the item is gone.

export const INSTRUCTIONAL_SCHEME = 'instructional:'
export const STORE_SCHEME = 'store:'

export interface LinkedEntity { id: string; title: string }
export interface EntityResolvers {
  /** The instructional a short or full ID names, or undefined if there is none. */
  instructional: (ref: string) => LinkedEntity | undefined
  /** The store product a per-answer reference such as P1 names. */
  product: (ref: string) => LinkedEntity | undefined
}

const MARKER = /\[(instructional|store):([A-Za-z0-9_-]+)(?:\|([^\]\n]*))?\]/g
// The title becomes link text: brackets and backslashes would end or break the link.
const linkText = (title: string) => title.replace(/\s+/g, ' ').trim().replace(/[\\[\]]/g, '\\$&') || 'Untitled'

/** Turn the analyst's markers into links. A marker that names nothing keeps only its caption. */
export function linkEntityMarkers(text: string, resolve: EntityResolvers): string {
  return text.replace(MARKER, (_, kind: 'instructional' | 'store', ref: string, caption?: string) => {
    const entity = kind === 'instructional' ? resolve.instructional(ref) : resolve.product(ref)
    if (!entity) return caption?.trim() ?? ''
    return `[${linkText(entity.title)}](${kind === 'instructional' ? INSTRUCTIONAL_SCHEME : STORE_SCHEME}${entity.id})`
  })
}

/** The instructional or store product a link points at, if it is one of these links. */
export function entityLink(href: string | undefined): { kind: 'instructional' | 'store'; id: string } | null {
  if (!href) return null
  if (href.startsWith(INSTRUCTIONAL_SCHEME)) return { kind: 'instructional', id: href.slice(INSTRUCTIONAL_SCHEME.length) }
  if (href.startsWith(STORE_SCHEME)) return { kind: 'store', id: href.slice(STORE_SCHEME.length) }
  return null
}

/** The store product keys linked in a message, in order of first appearance. */
export function storeKeysIn(text: string): string[] {
  return [...new Set([...text.matchAll(/\]\(store:([A-Za-z0-9_:-]+)\)/g)].map(match => match[1]))]
}

// Follow-up questions shown as buttons in chat.
//
// The analyst writes [ask:Button label|The whole question to ask] when the reader's choice
// decides what comes next, such as which area of an instructional to chart. When the answer is
// saved, each becomes a link, [Button label](ask:<encoded question>), which the chat renders as
// a button that asks the question.

export const ASK_SCHEME = 'ask:'
const ASK_MARKER = /\[ask:([^\]|\n]{1,80})\|([^\]\n]{1,600})\]/g
// Brackets end a link's address early, so they are encoded too.
const encodeQuestion = (question: string) => encodeURIComponent(question).replace(/[()]/g, bracket => `%${bracket.charCodeAt(0).toString(16)}`)

/** Turn the analyst's follow-up markers into links. One without a label or a question is dropped. */
export function linkAskMarkers(text: string): string {
  return text.replace(ASK_MARKER, (_, label: string, question: string) => label.trim() && question.trim() ? `[${linkText(label)}](${ASK_SCHEME}${encodeQuestion(question.trim())})` : '')
}

/** The question a follow-up link asks, if it is one. */
export function askLink(href: string | undefined): string | null {
  if (!href?.startsWith(ASK_SCHEME)) return null
  try { return decodeURIComponent(href.slice(ASK_SCHEME.length)).trim() || null } catch { return null }
}
