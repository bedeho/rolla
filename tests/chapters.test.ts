import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchVolumes, parseCourseContent, productIdFromPage, resolveChapters, sameProduct, startTime, timeReadings, titleSimilarity, videoNumberings, volumeNumberFromLabel, type CourseSection } from '../src/main/chapters'
import { AppDatabase } from '../src/main/database'
import { removeTemp } from './helpers/temp'

// The shape of a BJJ Fanatics product page: the stylesheet names the classes first,
// then the desktop accordion, then a mobile copy of it.
const volume = (label: string, rows: Array<[string, string]>, opened = false) => `
      <h3 class="product__course-title${opened ? ' product__course-title--opened' : ''}"><svg width="14" height="14"><path d="M325.607,79.393"/><g></g></svg> ${label}</h3>
      <div class="product__course-content">
        <div class="product__course-content-header">
          <h4 class="product__course-content-subtitle">CHAPTER TITLE</h4>
          <h4 class="product__course-content-subtitle">START TIME</h4>
        </div>
        <figure class="table"><table><tbody>
${rows.map(([time, title]) => `      <tr>\n        <td>${time}</td>\n        <td>${title}</td>\n      </tr>`).join('\n')}
        </tbody></table></figure>
      </div>`
const accordion = (body: string) => `<h2 class="product__course-content-title">Course Content</h2><div class="product__options-list"></div>
<div class="product__course-content-accordion">${body}</div>`
const page = (body: string) => `<html><head><style>.product__course-content-accordion{} .product__course-title{} .product__course-content-title{}</style></head><body>
<div class="product_course-content no-mobile" id="contents">${accordion(body)}</div>
<div class="mobile">${accordion(body)}</div></body></html>`

const ROGER = page(
  volume('Volume 1', [['0:32', 'Maintaining in the Closed Guard'], ['4:08', 'Chokes - Cross Collar Choke'], ['18:39:00', 'Choking With The Lapel'], ['26:19:00', 'Collar Choke']], true) +
  volume('Volume 2', [['8:51', 'Arm Lock With The Lapel'], ['23:47:00', 'Wrist Lock &amp; Kimura']]) +
  volume('Volume 3', [['0:00', 'Intro'], ['1:02:30', 'Rolling']]),
)

describe('BJJ Fanatics course content', () => {
  it('reads each volume once, with its rows, from the first accordion only', () => {
    const sections = parseCourseContent(ROGER)
    expect(sections.map(section => section.label)).toEqual(['Volume 1', 'Volume 2', 'Volume 3'])
    expect(sections[0].rows[0]).toEqual({ time: '0:32', title: 'Maintaining in the Closed Guard' })
    expect(sections[1].rows[1]).toEqual({ time: '23:47:00', title: 'Wrist Lock & Kimura' })
  })

  it('reads the start of every time format the store uses', () => {
    expect(['4:08', '18:39:00', ':11 - 5:46', '0 - :11', '12:45 - (3:20)', '1::05 - 2:10', '9:31- 12:00', '0:00:46 - (2:10)'].map(startTime)).toEqual(['4:08', '18:39:00', '0:11', '0:00', '12:45', '1:05', '9:31', '0:00:46'])
    expect(['Intro', '2 on 1 Grips', 'Part 2', '50/50 entries'].map(startTime)).toEqual([null, null, null, null])
    const sections = parseCourseContent(page(volume('Volume 1', [['Intro', '0 - :11'], ['Basic knee slide', ':11 - 5:46']].map(([title, time]) => [time, title] as [string, string]), true)))
    expect(sections[0].rows).toEqual([{ time: '0:00', title: 'Intro' }, { time: '0:11', title: 'Basic knee slide' }])
  })

  it('reads the title and time whichever column comes first', () => {
    const html = page(volume('Volume 1', [['Basic knee slide', ':11 - 5:46']]))
    expect(parseCourseContent(html)[0].rows).toEqual([{ time: '0:11', title: 'Basic knee slide' }])
  })

  it('finds no outline on a page without one', () => {
    expect(parseCourseContent('<html><style>.product__course-content-accordion{}</style><p>Nothing here</p></html>')).toEqual([])
  })

  it('reads a time with a trailing :00 as minutes and seconds when hours would not fit', () => {
    expect(timeReadings('4:08')).toEqual([248])
    expect(timeReadings('18:39:00')).toEqual([18 * 60 + 39, 18 * 3600 + 39 * 60])
    expect(timeReadings('1:02:30')).toEqual([3750])
    expect(timeReadings('soon')).toEqual([])
    const { chapters, warnings } = resolveChapters(parseCourseContent(ROGER)[0].rows, 30 * 60_000)
    expect(chapters.map(chapter => chapter.startMs / 1000)).toEqual([32, 248, 1119, 1579])
    expect(warnings).toEqual([])
  })

  it('reads hours when the minutes reading would go backwards', () => {
    const { chapters } = resolveChapters([{ time: '58:00', title: 'Late' }, { time: '1:05:00', title: 'Later' }], 2 * 3600_000)
    expect(chapters.map(chapter => chapter.startMs / 1000)).toEqual([3480, 3900])
  })

  it('leaves out a chapter that starts after the video ends and says so', () => {
    const { chapters, warnings } = resolveChapters([{ time: '0:10', title: 'Start' }, { time: '45:00', title: 'Too late' }], 20 * 60_000)
    expect(chapters).toHaveLength(1)
    expect(warnings[0]).toMatch(/past the end/)
  })

  it('leaves out a chapter whose time goes backwards instead of guessing where it belongs', () => {
    const rows = [['10:04', 'Introduction'], ['15:15', 'Stopping the Knee'], ['4:53', 'Locked Side Guard'], ['22:45', 'Separating']].map(([time, title]) => ({ time, title }))
    const { chapters, warnings } = resolveChapters(rows, 40 * 60_000)
    expect(chapters.map(chapter => chapter.title)).toEqual(['Introduction', 'Stopping the Knee', 'Separating'])
    expect(warnings).toEqual([expect.stringMatching(/Locked Side Guard.*before the chapter above/)])
  })

  it('numbers volumes from their headings', () => {
    expect(volumeNumberFromLabel('Volume 3')).toBe(3)
    expect(volumeNumberFromLabel('Vol. 12 - Rolling')).toBe(12)
    expect(volumeNumberFromLabel('Part 2')).toBe(2)
    expect(volumeNumberFromLabel('Bonus')).toBeNull()
  })
})

describe('BJJ Fanatics product pages', () => {
  it('reads the store\'s product number', () => {
    expect(productIdFromPage('<script>var meta = {"product":{"id":3945774907490,"gid":"gid://shopify/Product/3945774907490"}};</script>')).toBe('3945774907490')
    expect(productIdFromPage('<html>No product here</html>')).toBeNull()
  })
})

describe('matching volumes to local files', () => {
  const videos = (titles: string[], durationMs: number | null = 40 * 60_000) => titles.map((title, i) => ({ id: `v${i}`, title, durationMs }))
  const sections = (count: number): CourseSection[] => Array.from({ length: count }, (_, i) => ({ label: `Volume ${i + 1}`, rows: [{ time: '0:30', title: `Chapter ${i + 1}.1` }, { time: '10:00', title: `Chapter ${i + 1}.2` }] }))
  const numbers = (titles: string[]) => videoNumberings(titles).map(numbering => numbering.numbers)

  it('reads the volume from the part of the name that changes', () => {
    expect(numbers(['MikeyMusumeciDeLaRivaVol1', 'MikeyMusumeciDeLaRivaVol7'])[0]).toEqual([1, 7])
    expect(numbers(['Mikey Musumeci - De La Riva Part 5 Vol 1 ', 'Mikey Musumeci - De La Riva Part 5 Vol 3'])[0]).toEqual([1, 3])
    expect(numbers(['MMusumeciTheBerimboloSystemPart3Vol1', 'MMusumeciTheBerimboloSystemPart3Vol2'])[0]).toEqual([1, 2])
    expect(numbers(['Pistol Grip 2 on 1 Volume 1, Closed Guard 1', 'Pistol Grip 2 on 1 Volume 1, Closed Guard 4'])[0]).toEqual([1, 4])
    expect(numbers(['Vol10', 'Vol11', 'Vol12'])[0]).toEqual([10, 11, 12])
    expect(numbers(['How.To.Beat.Bigger.Guys.Vol1.720p.WEB-DL.H264-ZED', 'How.To.Beat.Bigger.Guys.Vol2.720p.WEB-DL.H264-ZED'])[0]).toEqual([1, 2])
    expect(numbers(['RogerGracieVol1 (1)', 'RogerGracieVol2 (1)'])[0]).toEqual([1, 2])
  })

  it('pairs every volume with its file whatever the naming', () => {
    const local = videos(['MikeyMusumeciDeLaRivaVol2', 'MikeyMusumeciDeLaRivaVol1', 'MikeyMusumeciDeLaRivaVol3'])
    const result = matchVolumes(sections(3), local)
    expect(result.matches.map(match => [match.label, match.videoTitle])).toEqual([['Volume 1', 'MikeyMusumeciDeLaRivaVol1'], ['Volume 2', 'MikeyMusumeciDeLaRivaVol2'], ['Volume 3', 'MikeyMusumeciDeLaRivaVol3']])
    expect(result.unsure).toEqual([])
  })

  it('falls back to marked numbers when an extra file breaks the shared name', () => {
    const local = videos(['Omoplata Re-discovered by Adam Wardzinski Vol 1', 'Omoplata Re-discovered by Adam Wardzinski Vol 2', 'Arm locks from lazy butterfly guard (recovered)'])
    const result = matchVolumes(sections(2), local)
    expect(result.matches.map(match => match.videoTitle)).toEqual(['Omoplata Re-discovered by Adam Wardzinski Vol 1', 'Omoplata Re-discovered by Adam Wardzinski Vol 2'])
    expect(result.unusedVideos.map(video => video.title)).toEqual(['Arm locks from lazy butterfly guard (recovered)'])
  })

  it('leaves volumes out when file names give no distinct numbers', () => {
    const result = matchVolumes(sections(2), videos(['Closed Guard', 'Open Guard']))
    expect(result.matches).toEqual([])
    expect(result.unsure.map(item => item.label)).toEqual(['Volume 1', 'Volume 2'])
  })

  it('leaves a volume out when its chapters run past the end of the file', () => {
    const local = [{ id: 'a', title: 'Guard Vol1', durationMs: 40 * 60_000 }, { id: 'b', title: 'Guard Vol2', durationMs: 5 * 60_000 }]
    const result = matchVolumes(sections(2), local)
    expect(result.matches.map(match => match.label)).toEqual(['Volume 1'])
    expect(result.unsure).toEqual([expect.objectContaining({ label: 'Volume 2', videoTitle: 'Guard Vol2', reason: expect.stringMatching(/after the local file ends/) })])
  })

  it('reports a volume with no local file', () => {
    const result = matchVolumes(sections(3), videos(['Guard Vol1', 'Guard Vol2']))
    expect(result.matches).toHaveLength(2)
    expect(result.unsure).toEqual([expect.objectContaining({ label: 'Volume 3', reason: 'No local file has this volume number' })])
  })

  it('compares a messy folder name with a store title', () => {
    expect(titleSimilarity('Mikey Musumeci - The Double Sleeve System [4] Gi (1080p)', 'The Double Sleeve System by Mikey Musumeci')).toBe(1)
    expect(sameProduct('Mikey Musumeci - The Double Sleeve System [4] Gi (1080p)', 'The Double Sleeve System by Mikey Musumeci')).toBe(true)
    expect(sameProduct('Thomas Lisoba - The Closed Guard Beyond The Basics', 'Closed Guard Beyond The Basics by Thomas Lisboa')).toBe(true)
    expect(sameProduct('Polish Power Passing by Adam Wardzinski', 'Polish Power Back Takes by Adam Wardzinski')).toBe(false)
  })

  it('does not take a product with another part number, or another product that shares most words', () => {
    expect(sameProduct('Mikey Musumeci - The De La Riva System Part 5_ Feeding Sleeves [8] Gi', 'The Reverse De La Riva System by Mikey Musumeci')).toBe(false)
    expect(sameProduct('Butterfly Guard Re-Discovered by Adam Wardzinski', 'Butterfly Guard Re-Discovered 2 by Adam Wardzinski')).toBe(false)
    expect(sameProduct('Butterfly Guard Re-Discovered 2 by Adam Wardzinski', 'Butterfly Guard Re-Discovered 2 by Adam Wardzinski')).toBe(true)
    expect(sameProduct('Butterfly Guard Re-Discovered by Adam Wardzinski', 'The Butterfly Re-Discovered Bundle by Adam Wardzinski')).toBe(false)
  })

  it('does not pair a local copy split into many more files than the product has volumes', () => {
    const result = matchVolumes(sections(4), videos(Array.from({ length: 23 }, (_, i) => `${i + 1}_lesson`)))
    expect(result.matches).toEqual([])
    expect(result.unsure[0].reason).toMatch(/23 files for 4 volumes/)
  })
})

describe('stored chapters', () => {
  const roots: string[] = []
  afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))

  it('lists an instructional\'s chapters in order and removes them with it', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-chapters-')); roots.push(root)
    const db = new AppDatabase(join(root, 'library.sqlite'))
    const course = db.createInstructional('Closed Guard System')
    const other = db.createInstructional('Something else')
    const one = db.createVideo({ instructionalId: course.id, title: 'Vol1', sourcePath: '/x/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const elsewhere = db.createVideo({ instructionalId: other.id, title: 'Vol1', sourcePath: '/y/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceVideoChapters(one.id, 'bjjfanatics', [{ title: 'Collar Choke', startMs: 1_579_000 }, { title: 'Maintaining', startMs: 32_000 }], { sourceUrl: 'https://bjjfanatics.com/products/x', volumeLabel: 'Volume 1' })
    db.replaceVideoChapters(elsewhere.id, 'bjjfanatics', [{ title: 'Other', startMs: 0 }])
    expect(db.instructionalChapters(course.id).map(chapter => [chapter.title, chapter.startMs, chapter.ordinal, chapter.volumeLabel])).toEqual([['Maintaining', 32_000, 0, 'Volume 1'], ['Collar Choke', 1_579_000, 1, 'Volume 1']])
    db.replaceVideoChapters(one.id, 'bjjfanatics', [{ title: 'Only', startMs: 5_000 }])
    expect(db.instructionalChapters(course.id).map(chapter => chapter.title)).toEqual(['Only'])
    db.deleteInstructional(course.id)
    expect(db.instructionalChapters(course.id)).toEqual([])
    expect(db.instructionalChapters(other.id)).toHaveLength(1)
    db.close()
  })
})
