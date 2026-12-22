// A conversation kept beside one instructional on the Watch page runs the same agent as one about
// the whole library. This file is everything that differs: which instructional the research tools
// reach, a section added to the instructions, and a line saying where the viewer is.
import type { AppDatabase } from './database'
import type { WatchContext } from '../shared/types'
import { toolText } from './agent-tools'
import { sourceAliases, transcriptTools } from './transcript-tools'
import { chapterMarks } from './transcript-blocks'

export interface InstructionalScope {
  /** Passed to the research tools, so they reach this instructional alone. */
  instructionalIds: string[]
  /** Added after the shared instructions. */
  instructions: string
  /** Goes before the question; empty when the viewer's place is unknown or not in this instructional. */
  place: string
}

const scopeInstructions = (title: string, outline: string) => `This conversation is about one instructional
The reader opened this conversation beside “${title}” while watching it, and every question is about that instructional unless they say otherwise. Your research tools reach only this instructional: a search without targets already searches all of it and nothing else. Skip list_instructionals and the library-wide discovery searches described above, and go straight to its chapters and transcript, which are listed below so you need not call list_parts for them. Do not show an [instructional:ID] card for it. If the reader asks for material from another instructional, say that this conversation covers only this one and that the Conversations page searches their whole library. The store catalogue is still available when they ask what to buy or study next.

Clips and stills you show open in the player beside this conversation, so show the moment rather than describing where to find it.

When the prompt says where the reader is in the instructional, use it to resolve words like “this”, “here”, “what he just said” or “the last chapter”: read the transcript around that place before answering. Ignore it for questions that do not depend on it.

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
  return {
    instructionalIds: [instructionalId],
    instructions: scopeInstructions(instructional.title, outline),
    place: placeLine(database, instructionalId, context),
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
