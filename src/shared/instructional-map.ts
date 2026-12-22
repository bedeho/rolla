// The request the app makes when an instructional's own conversation is first opened. Its answer is
// the instructional's flow chart (src/main/flow-chart-service.ts).
//
// The rest of this file reads what versions before flow charts recorded: a map of the areas an
// instructional covers, from which one area at a time was charted.

/** Asked by the app, not the reader. Its words are saved in conversations, so they stay as they are. */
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

/** An area is worth a flow chart when at least two alternatives are taught from its anchor. */
export const worthCharting = (area: MapArea): boolean => area.options.length >= 2

/** The area charted first: the one with the most options, among those worth charting. */
export function mainArea(map: InstructionalMap): MapArea | null {
  return map.areas.filter(worthCharting).reduce<MapArea | null>((best, area) => (!best || area.options.length > best.options.length ? area : best), null)
}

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
