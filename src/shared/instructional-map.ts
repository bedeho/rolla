// An instructional's map: its areas, and for each the position it is built on, the taught ways
// into that position and the taught options from it. The analyst records it once, as data, when an
// instructional's own conversation is first opened (and again when its transcripts have changed).
// The app, not the analyst, decides from it which area to chart first, which follow-up buttons to
// offer, and how many states a chart of an area must have.
//
// The analyst's side is src/main/instructional-map-tool.ts and the flow-chart rules in
// src/main/analysis-scope.ts.

/** Asked by the app, not the reader, to have the instructional mapped and its main area charted. */
export const INSTRUCTIONAL_MAP_PROMPT = 'Map this instructional, then draw the flow chart of its main area.'

export interface MapOption {
  /** What selects this option: an opponent reaction or the attacker's own choice. */
  trigger: string
  /** The position or outcome it leads to. */
  result: string
}

export interface MapArea {
  name: string
  /** The parts and chapters it covers, by title. */
  covers: string
  /** The durable position the area is built on. */
  anchor: string
  /** Taught ways into the anchor. */
  entries: string[]
  /** Taught alternatives from the anchor. */
  options: MapOption[]
  /** Names of areas the instructor teaches a transition to. */
  connectsTo: string[]
}

export interface InstructionalMap { areas: MapArea[] }

/** A chart shows at most this many entries into its hub; an area with more keeps the most distinct. */
export const MAX_CHART_ENTRIES = 5
const MAX_FOLLOW_UPS = 6

/** An area is worth a flow chart when at least two alternatives are taught from its anchor. */
export const worthCharting = (area: MapArea): boolean => area.options.length >= 2

/** The area charted first: the one with the most options, among those worth charting. */
export function mainArea(map: InstructionalMap): MapArea | null {
  return map.areas.filter(worthCharting).reduce<MapArea | null>((best, area) => (!best || area.options.length > best.options.length ? area : best), null)
}

/**
 * The ways into an area's anchor that its chart shows: its own entries, then those of the areas
 * taught as a single sequence that lead into it, taken a few from each so no one of them fills the chart.
 */
export function chartEntries(map: InstructionalMap, area: MapArea): string[] {
  const feeders = map.areas.filter(other => other !== area && !worthCharting(other) && other.connectsTo.includes(area.name)).map(other => other.entries)
  const all = [...area.entries]
  for (let round = 0; feeders.some(entries => round < entries.length); round++) for (const entries of feeders) if (round < entries.length) all.push(entries[round])
  return [...new Set(all)].slice(0, MAX_CHART_ENTRIES)
}

/** The fewest states a chart of `area` can have: its anchor, each option, and the entries it shows. */
export const expectedChartStates = (map: InstructionalMap, area: MapArea): number => 1 + area.options.length + chartEntries(map, area).length

export const chartQuestion = (area: string): string => `Draw the flow chart of “${area}”.`
export const stepsQuestion = (area: string): string => `Walk me through “${area}” as numbered steps, with a clip for each.`

/** The area a question from one of the app's buttons asks about, and what it asks for. */
export function areaAsked(question: string, map: InstructionalMap): { area: MapArea; kind: 'chart' | 'steps' } | null {
  const text = question.trim()
  for (const area of map.areas) {
    if (text === chartQuestion(area.name)) return { area, kind: 'chart' }
    if (text === stepsQuestion(area.name)) return { area, kind: 'steps' }
  }
  return null
}

/**
 * The follow-up buttons under an answer, as the markers the chat turns into buttons: a chart of
 * every other area worth one, then the step-by-step walk of the areas taught as a single sequence.
 */
export function followUpMarkers(map: InstructionalMap, except: string | null): string {
  const others = map.areas.filter(area => area.name !== except)
  const offers = [
    ...others.filter(worthCharting).sort((a, b) => b.options.length - a.options.length).map(area => `[ask:Chart: ${area.name}|${chartQuestion(area.name)}]`),
    ...others.filter(area => !worthCharting(area)).map(area => `[ask:Steps: ${area.name}|${stepsQuestion(area.name)}]`),
  ]
  return offers.slice(0, MAX_FOLLOW_UPS).join('\n')
}

/** Text safe to put in a button marker and a quoted question: no brackets, bars or quotation marks. */
export const plainName = (value: string): string => value.replace(/[[\]|“”"]/g, ' ').replace(/\s+/g, ' ').trim()
