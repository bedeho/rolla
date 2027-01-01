import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { clipBlocks } from '../src/renderer/src/clip-blocks'
import { canonicalizeCitationLinks, consolidateCitations } from '../src/shared/citations'
import type { Citation } from '../src/shared/types'

const citation = (id: string, startMs: number, endMs: number): Citation => ({ id, kind: 'transcript', videoId: 'video-1', startMs, endMs, excerpt: id })

describe('citation consolidation', () => {
  it('merges contiguous subtitle fragments and aliases their links', () => {
    const result = consolidateCitations([citation('E1', 18_080, 22_840), citation('E2', 22_840, 25_600), citation('E3', 25_600, 29_640)])
    expect(result.citations).toHaveLength(1)
    expect(result.citations[0]).toMatchObject({ id: 'E1', startMs: 18_080, endMs: 29_640 })
    expect(canonicalizeCitationLinks('Claim [▶](citation:E1) [▶](citation:E2) [▶](citation:E3)', result.citationById)).toBe('Claim [▶](citation:E1)')
  })

  it('keeps separate passages separate', () => {
    const result = consolidateCitations([citation('E1', 0, 2_000), citation('E2', 20_000, 22_000)])
    expect(result.citations).toHaveLength(2)
  })
})

describe('where clips stand in an answer', () => {
  const draw = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, clipBlocks], urlTransform: (url: string) => url, children: text })).replace(/\n/g, '')
  const clip = (id: string) => `<a href="citation:${id}">▶</a>`

  it('leaves clips written below a list below it', () => {
    const { citationById } = consolidateCitations([citation('E1', 0, 2_000), citation('E2', 60_000, 62_000)])
    expect(canonicalizeCitationLinks('- One\n- Two\n\n [▶](citation:E1)\n [▶](citation:E2)', citationById)).toBe('- One\n- Two\n\n[▶](citation:E1) [▶](citation:E2)')
  })

  it('puts a clip on its own line, after the text it was written with', () => {
    expect(draw('He sits. [▶](citation:E1)')).toBe(`<p>He sits.</p><div class="clips">${clip('E1')}</div>`)
    expect(draw('Before [▶](citation:E1). After')).toBe(`<p>Before.</p><div class="clips">${clip('E1')}</div><p>After</p>`)
    expect(draw('He sits [▶](citation:E1).')).toBe(`<p>He sits.</p><div class="clips">${clip('E1')}</div>`)
  })

  it('takes clips for a whole list out of its last point', () => {
    expect(draw('- One\n- Two [▶](citation:E1) [▶](citation:E2)')).toBe(`<ul><li>One</li><li>Two</li></ul><div class="clips">${clip('E1')}${clip('E2')}</div>`)
  })

  it('keeps a clip with the point it was written in', () => {
    expect(draw('- One [▶](citation:E1)\n- Two [▶](citation:E2)')).toBe(`<ul><li>One<div class="clips">${clip('E1')}</div></li><li>Two<div class="clips">${clip('E2')}</div></li></ul>`)
  })
})
