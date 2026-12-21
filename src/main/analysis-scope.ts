// A conversation kept beside one instructional on the Watch page runs the same agent as one about
// the whole library. This file is everything that differs: which instructional the research tools
// reach, a section added to the instructions, and a line saying where the viewer is.
import type { AppDatabase } from './database'
import type { WatchContext } from '../shared/types'
import { toolText } from './agent-tools'
import { sourceAliases, transcriptTools } from './transcript-tools'
import { chapterMarks } from './transcript-blocks'
import { chartEntries, type InstructionalMap, type MapArea } from '../shared/instructional-map'

export interface InstructionalScope {
  /** Passed to the research tools, so they reach this instructional alone. */
  instructionalIds: string[]
  /** Added after the shared instructions. */
  instructions: string
  /** Goes before the question; empty when the viewer's place is unknown or not in this instructional. */
  place: string
  /** The instructional's recorded map, if it has one, and whether it was made from the transcripts it has now. */
  map: InstructionalMap | null
  mapCurrent: boolean
  /** Saves a new map against the transcripts the instructional has now. */
  saveMap: (map: InstructionalMap) => void
}

/** The recorded areas, so a chart asked for in the reader's own words lands on one of them. */
const areaList = (map: InstructionalMap | null): string => map?.areas.length
  ? `\n\nThe app keeps a map of this instructional's areas. When a flow chart is asked for without an area being named, chart the area below that fits the question best, or the first when none fits better:\n${[...map.areas].sort((a, b) => b.options.length - a.options.length).map(area => `- ${area.name}: ${area.anchor} (${area.options.length} taught ${area.options.length === 1 ? 'option' : 'options'}, ${area.entries.length} taught ${area.entries.length === 1 ? 'entry' : 'entries'})`).join('\n')}`
  : ''

/** Added to the app's own mapping request: what a map is, before the tool that records it is called. */
export const MAPPING_BRIEF = `First map this instructional and record the map with save_instructional_map, without writing anything to the reader yet. An area is a group of chapters built on the same position or control system: use the chapter titles, and read the opening of a chapter where its title does not make the position clear. Only chapters that teach technique belong to an area. For each area record its anchor (the durable position the instructor keeps returning to), each taught way into the anchor as an entry, and each distinct continuation taught from the anchor as an option, with what selects it. A way into the anchor is an entry, never an option; chapters that teach different ways into a position that is already an area's anchor are entries of that area, not an area of their own. Record only what is taught, even when that leaves an area with one option or none. Two areas connect only when the instructor teaches a way from one into the other. Then do what the tool's result says.`

const NO_BUTTONS = 'Do not offer follow-up buttons or mention other areas: the app adds the buttons itself.'

/** Added to a request for the chart of one recorded area: what the chart has to contain. */
export function chartBrief(map: InstructionalMap, area: MapArea): string {
  const entries = chartEntries(map, area)
  return [
    `Answer with only the flow chart of “${area.name}”.`,
    `Hub: ${area.anchor}`,
    entries.length ? `Entries, one state each, leading into the hub:\n${entries.map(entry => `- ${entry}`).join('\n')}` : '',
    `Options, one state each, leading out of the hub under one choice:\n${area.options.map(option => `- ${option.trigger} → ${option.result}`).join('\n')}`,
    `Every state, the hub included, needs its own clip showing that state itself: retrieve one for each, and never reuse a clip. ${NO_BUTTONS}`,
  ].filter(Boolean).join('\n')
}

/** Added to a request for the steps of an area taught as a single sequence. */
export const stepsBrief = (area: MapArea): string => `Answer with only the steps of “${area.name}” (${area.covers}) as a numbered list in the order taught, with a clip for each step and no flow chart. ${NO_BUTTONS}`

/** Added when the map says no area is worth a chart. */
export const NO_CHART_BRIEF = `The recorded map has no area with two or more options taught from one position, so do not draw a chart. Answer in one or two sentences that this instructional is taught as sequences, so a flow chart would add little to its outline. ${NO_BUTTONS}`

const scopeInstructions = (title: string, outline: string, areas: string) => `This conversation is about one instructional
The reader opened this conversation beside “${title}” while watching it, and every question is about that instructional unless they say otherwise. Your research tools reach only this instructional: a search without targets already searches all of it and nothing else. Skip list_instructionals and the library-wide discovery searches described above, and go straight to its chapters and transcript, which are listed below so you need not call list_parts for them. Do not show an [instructional:ID] card for it. If the reader asks for material from another instructional, say that this conversation covers only this one and that the Conversations page searches their whole library. The store catalogue is still available when they ask what to buy or study next.

Clips and stills you show open in the player beside this conversation, so show the moment rather than describing where to find it.

When the prompt says where the reader is in the instructional, use it to resolve words like “this”, “here”, “what he just said” or “the last chapter”: read the transcript around that place before answering. Ignore it for questions that do not depend on it.

Flow charts of this instructional
A flow chart shows every option the instructor teaches from one position. Its hub is a position from which at least two alternatives are taught; the taught ways into that position lead into the hub, and the alternatives lead out of it as siblings under one choice, each labelled with what selects it. It is never the chapters in order: the outline beside this conversation already shows that. Positions the instructor never connects do not share a chart. Every state is a position in a taught technique, so introductions, the instructor's history, philosophy, promotion and rolling shown without instruction are never a state. Draw only what is taught: when fewer than two alternatives are taught from a position, say so and give its steps with clips instead of a chart.${areas}

Parts and chapters of “${title}”:
${outline}`

/**
 * What scopes a conversation to one instructional. Throws when the instructional is gone or has
 * nothing to research yet, with a message the reader can act on.
 */
export async function instructionalScope(database: AppDatabase, instructionalId: string, context?: WatchContext): Promise<InstructionalScope> {
  const instructional = database.listInstructionals().find(item => item.id === instructionalId)
  if (!instructional) throw new Error('This conversation was about an instructional that is no longer in your library.')
  const videos = database.listVideos().filter(video => video.instructionalId === instructionalId)
  if (!videos.some(video => video.availability === 'available' || video.transcriptOrigin)) throw new Error('None of this instructional’s videos is ready to ask about yet.')
  // The same text list_parts gives the agent, so the two never drift apart.
  const listParts = transcriptTools({ database, instructionalIds: [instructionalId], includeVisualSources: true, addEvidence: () => '', trace: async (_name, _args, fn) => await fn() }).find(tool => tool.name === 'list_parts')!
  const outline = toolText(await listParts.execute({ instructionalIds: [instructionalId] }))
  const stored = database.instructionalMap(instructionalId)
  const transcripts = database.transcriptFingerprint(instructionalId)
  return {
    instructionalIds: [instructionalId],
    instructions: scopeInstructions(instructional.title, outline, areaList(stored?.map ?? null)),
    place: placeLine(database, instructionalId, context),
    map: stored?.map ?? null,
    mapCurrent: stored?.fingerprint === transcripts,
    saveMap: map => database.saveInstructionalMap(instructionalId, map, transcripts),
  }
}

function placeLine(database: AppDatabase, instructionalId: string, context?: WatchContext): string {
  const video = context && database.listVideos().find(item => item.id === context.videoId && item.instructionalId === instructionalId)
  if (!context || !video) return ''
  const chapters = chapterMarks(database.instructionalChapters(instructionalId).filter(chapter => chapter.videoId === video.id))
  const chapter = chapters.findLast(mark => mark.startMs <= context.positionMs)
  const id = sourceAliases(database).videos.get(video.id) ?? video.id
  return `The reader is watching part ${id} “${video.title}” at ${Math.round(context.positionMs)} ms${chapter ? `, in the chapter “${chapter.title.trim()}” (from ${chapter.startMs})` : ''}.`
}
