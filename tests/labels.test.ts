import { describe, expect, it } from 'vitest'
import { autoLabels, BUILTIN_LABELS, LabelMatcher, matchesLabelFilter, normalizeLabelText, TRANSCRIPT_RULES, type LabelDefinition } from '../src/shared/labels'

const matcher = new LabelMatcher(BUILTIN_LABELS)
const names = (ids: string[]) => ids.map(id => BUILTIN_LABELS.find(label => label.id === id)?.name ?? id)

describe('built-in label library', () => {
  it('is large, with unique ids, and every label has a description', () => {
    const instructors = BUILTIN_LABELS.filter(label => label.kind === 'instructor')
    const techniques = BUILTIN_LABELS.filter(label => label.kind === 'technique')
    expect(instructors.length).toBeGreaterThan(100)
    expect(techniques.length).toBeGreaterThan(150)
    expect(BUILTIN_LABELS.filter(label => label.kind === 'academy').length).toBeGreaterThan(25)
    expect(new Set(BUILTIN_LABELS.map(label => label.id)).size).toBe(BUILTIN_LABELS.length)
    for (const label of BUILTIN_LABELS) expect(label.description.length, label.id).toBeGreaterThan(10)
  })
  it('gives no name to two labels', () => {
    expect(matcher.collisions).toEqual([])
  })
  it('implies only labels that exist', () => {
    const ids = new Set(BUILTIN_LABELS.map(label => label.id))
    for (const label of BUILTIN_LABELS) for (const implied of label.implies) expect(ids.has(implied), `${label.id} → ${implied}`).toBe(true)
  })
})

describe('matching label names', () => {
  it('normalises punctuation, accents and apostrophes', () => {
    expect(normalizeLabelText("D'Arce from the 50/50 — André Galvão")).toBe('darce from the 50 50 andre galvao')
  })
  it('takes the longest name, and matches plurals', () => {
    expect(names(matcher.match('Enter The System: Inside Heel Hooks by John Danaher'))).toEqual(['Inside heel hook', 'John Danaher'])
    expect(names(matcher.match('Half Guard Passing 2.0'))).toEqual(['Half guard passing'])
    expect(names(matcher.match('Passing Half Guard'))).toEqual(['Half guard passing'])
    expect(names(matcher.match('Kendall.Cross.-.Dynamic.Wrestling'))).toEqual(['Kendall Cross', 'Wrestling'])
    expect(names(matcher.match('De La Riva & Berimbolo - Mikey Musumeci'))).toEqual(['De La Riva guard', 'Berimbolo', 'Mikey Musumeci'])
    expect(names(matcher.match('Triangles from closed guard'))).toEqual(['Triangle choke', 'Closed guard'])
    expect(names(matcher.match('Reverse De La Riva'))).toEqual(['Reverse De La Riva'])
  })
  it('matches whole words only', () => {
    expect(matcher.match('Mounted escapes from pinning')).not.toContain('technique:gi')
    expect(matcher.match('Gordon Ryan mounting')).toEqual(['instructor:gordon-ryan'])
  })
  it('keeps names that mean something else in speech out of transcripts', () => {
    expect(matcher.match('Mastering the back', 'title')).toContain('technique:back-control')
    expect(matcher.match('put your hand on the back of the head', 'speech')).toEqual([])
  })
})

describe('automatic labels', () => {
  it('reads instructors from titles and folders, and techniques from titles, chapters and transcripts', () => {
    const result = autoLabels({
      title: 'Leg Locks: Enter the System',
      folders: ['John Danaher - Leg Locks'],
      videoTitles: ['Vol 1 Inside Heel Hook', 'Vol 2 Outside heel hook'],
      chapterTitles: ['Saddle entries', 'Saddle finishes', 'Kneebar', 'Thanks to Gordon Ryan'],
      transcript: Array(TRANSCRIPT_RULES.minLines).fill('from the cross ashi we attack the toe hold'),
    }, BUILTIN_LABELS)
    const byId = new Map(result.map(item => [item.labelId, item]))
    expect(byId.get('instructor:john-danaher')?.evidence).toBe('Folder name')
    expect(byId.get('technique:leg-locks')?.evidence).toBe('Title · Folder name')
    expect(byId.get('technique:inside-heel-hook')?.evidence).toBe('A video title')
    expect(byId.get('technique:saddle')?.evidence).toBe('2 chapter titles')
    expect(byId.get('technique:heel-hook')?.evidence).toBe('Implied by Inside heel hook')
    expect(byId.get('technique:cross-ashi')?.evidence).toBe(`Said in ${TRANSCRIPT_RULES.minLines} transcript lines`)
    // One chapter title is a detail; a name in chapters is a guest, not the instructor.
    expect(byId.has('technique:kneebar')).toBe(false)
    expect(byId.has('instructor:gordon-ryan')).toBe(false)
    expect(result[0].score).toBeGreaterThanOrEqual(result.at(-1)!.score)
  })
  it('does not take a guest named in one video title of a course for its instructor', () => {
    const videoTitles = ['Side control 1', 'Side control 2', 'Escaping Gordon Ryan', 'Side control 4']
    const ids = autoLabels({ title: 'Mastering Side Control', folders: [], videoTitles, chapterTitles: [] }, BUILTIN_LABELS).map(item => item.labelId)
    expect(ids).toContain('technique:side-control')
    expect(ids).not.toContain('instructor:gordon-ryan')
  })
  it('keeps only the main topics of a transcript', () => {
    const transcript = [...Array(100).fill('knee cut pass'), ...Array(15).fill('then the armbar')]
    const ids = autoLabels({ title: 'Volume 1', folders: [], videoTitles: [], chapterTitles: [], transcript }, BUILTIN_LABELS).map(item => item.labelId)
    expect(ids).toContain('technique:knee-cut')
    expect(ids).not.toContain('technique:armbar')
  })
  it('matches labels people make', () => {
    const custom: LabelDefinition = { id: 'custom:1', kind: 'other', name: 'Comp prep', description: '', category: null, aliases: [], titleAliases: [], implies: [], titlesOnly: true, builtin: false }
    const result = autoLabels({ title: 'Comp prep week', folders: [], videoTitles: [], chapterTitles: [] }, [...BUILTIN_LABELS, custom])
    expect(result.map(item => item.labelId)).toContain('custom:1')
  })
})

describe('academy labels', () => {
  it('reads academies and platforms from titles, not from chapters', () => {
    const labelsFor = (input: Partial<Parameters<typeof autoLabels>[0]>) =>
      autoLabels({ title: '', folders: [], videoTitles: [], chapterTitles: [], ...input }, BUILTIN_LABELS).map(item => item.labelId)
    expect(labelsFor({ title: 'Atos BJJ On Demand - Weekly Series - 06 Collar & Sleeve Passing Series' })).toContain('academy:atos')
    expect(labelsFor({ title: 'AOJ+ Closed Guard Essentials' })).toContain('academy:art-of-jiu-jitsu')
    expect(labelsFor({ title: 'Gracie Bullyproof – Parent Preparation' })).toContain('academy:gracie-university')
    expect(labelsFor({ title: 'Keymaster by Nick Salles (JiuJitsuX) 720p' })).toContain('academy:jiujitsux')
    expect(labelsFor({ title: 'Guard', chapterTitles: ['Drilling at Atos', 'Atos warm up'] })).not.toContain('academy:atos')
    expect(labelsFor({ title: 'Keenan Online - Mastering the Back' })).toEqual(expect.arrayContaining(['academy:keenan-online', 'instructor:keenan-cornelius']))
  })
  it('adds labels known from elsewhere, such as an import from BJJ Fanatics', () => {
    const result = autoLabels({ title: 'Mount', folders: [], videoTitles: [], chapterTitles: [], known: [{ labelId: 'academy:bjj-fanatics', evidence: 'Imported from BJJ Fanatics', score: 95 }] }, BUILTIN_LABELS)
    expect(result.find(item => item.labelId === 'academy:bjj-fanatics')?.evidence).toBe('Imported from BJJ Fanatics')
  })
})

describe('label filter', () => {
  const kindOf = (id: string) => BUILTIN_LABELS.find(label => label.id === id)?.kind
  it('treats instructors as alternatives and requires every other label', () => {
    const applied = new Set(['instructor:gordon-ryan', 'technique:heel-hook'])
    expect(matchesLabelFilter(applied, ['instructor:gordon-ryan', 'instructor:john-danaher'], kindOf)).toBe(true)
    expect(matchesLabelFilter(applied, ['instructor:john-danaher'], kindOf)).toBe(false)
    expect(matchesLabelFilter(applied, ['instructor:gordon-ryan', 'technique:heel-hook'], kindOf)).toBe(true)
    expect(matchesLabelFilter(applied, ['technique:heel-hook', 'technique:armbar'], kindOf)).toBe(false)
    expect(matchesLabelFilter(applied, [], kindOf)).toBe(true)
  })
  it('treats academies as alternatives too, separately from instructors', () => {
    const applied = new Set(['instructor:andre-galvao', 'academy:atos', 'technique:armbar'])
    expect(matchesLabelFilter(applied, ['academy:atos', 'academy:art-of-jiu-jitsu'], kindOf)).toBe(true)
    expect(matchesLabelFilter(applied, ['academy:art-of-jiu-jitsu'], kindOf)).toBe(false)
    expect(matchesLabelFilter(applied, ['instructor:gordon-ryan', 'academy:atos'], kindOf)).toBe(false)
    expect(matchesLabelFilter(applied, ['instructor:andre-galvao', 'academy:atos', 'technique:armbar'], kindOf)).toBe(true)
  })
})
