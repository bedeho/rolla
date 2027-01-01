// What was watched, where it was left off, favourites, chapter marks and the player's settings, kept on
// the phone. For libraries whose computer keeps none of it for this phone: another computer's (guest.ts) and the
// sample library (demo.ts). Otherwise the computer has it, and shares it with every device.
import type { PhoneChapter, PhoneEvent, PhoneFavouriteChapter, PhoneInstructional, PhoneMark, PhonePlace, PhoneRpc, PlayerPreferences } from '../../src/renderer/src/phone-link'
import { resumePoint } from '../../src/shared/watch-next'
import { EARLY_MS, PASSED_MS } from '../../src/shared/watch-path'
import { addWatchRange, watchedTotal, type WatchRange } from '../../src/shared/watch-ranges'

export interface WatchState {
  favourites: string[]
  /** By video. */
  watched: Record<string, WatchRange[]>
  /** The rest by instructional. */
  watchedAt: Record<string, number>
  places: Record<string, PhonePlace>
  /** Where each chapter was left, by its video and start. */
  chapterPlaces: Record<string, Record<string, PhonePlace>>
  /** The latest set last. */
  marks: PhoneMark[]
  preferences: PlayerPreferences
}
export const DEFAULT_PREFERENCES: PlayerPreferences = { rate: 1, subtitles: true, subtitleSize: 'medium' }
const nothing = (): WatchState => ({ favourites: [], watched: {}, watchedAt: {}, places: {}, chapterPlaces: {}, marks: [], preferences: DEFAULT_PREFERENCES })

/** The videos of an instructional, as far as this needs them. */
export interface Outline { id: string; title: string; videos: Array<{ id: string; title: string; durationMs: number | null; volumeLabel: string | null; chapters: PhoneChapter[] }> }

export type StateStorage = Pick<Storage, 'getItem' | 'setItem'>
export interface WatchStateOptions<Extra> {
  storage: StateStorage
  key: string
  /** What else is kept with it, and what that starts as. */
  extra: Extra
  /** Tells the screens what changed, as a computer does. */
  changed(event: PhoneEvent): void
  /** Throws for one that isn't in the library. */
  outline(instructionalId: string): Outline
  /** Which instructional a video is in. Throws likewise. */
  instructionalOf(videoId: string): string
  now(): number
}

type Owned = 'record' | 'place' | 'setFavourite' | 'setMark' | 'favouriteChapters' | 'preferences' | 'setPreferences'
type Handlers = { [M in Owned]: (params: PhoneRpc[M]['params']) => PhoneRpc[M]['result'] }

export function watchState<Extra extends object>({ storage, key, extra, changed, outline, instructionalOf, now }: WatchStateOptions<Extra>) {
  let state: WatchState & Extra = { ...nothing(), ...extra }
  try { state = { ...state, ...JSON.parse(storage.getItem(key) ?? '{}') as Partial<WatchState & Extra> } } catch { /* unreadable: start again */ }
  const save = (patch: Partial<WatchState & Extra>, event: Omit<PhoneEvent, 'event'>) => {
    state = { ...state, ...patch }
    storage.setItem(key, JSON.stringify(state))
    changed({ event: 'changed', ...event })
  }

  const handlers: Handlers = {
    record: ({ videoId, startMs, endMs }) => {
      const id = instructionalOf(videoId)
      save({ watched: { ...state.watched, [videoId]: addWatchRange(state.watched[videoId] ?? [], startMs, endMs) }, watchedAt: { ...state.watchedAt, [id]: now() } } as Partial<WatchState & Extra>, { what: 'watch', instructionalId: id })
      return { ok: true }
    },
    place: ({ instructionalId, videoId, positionMs }) => {
      const { id, videos } = outline(instructionalId)
      const { durationMs, chapters } = videos.find(video => video.id === videoId) ?? { durationMs: null, chapters: [] }
      const place = { videoId, positionMs: durationMs ? Math.min(positionMs, durationMs) : positionMs, updatedAt: now() }
      const startMs = (chapters.findLast(chapter => chapter.startMs <= place.positionMs + EARLY_MS) ?? chapters[0])?.startMs ?? 0
      const left = place.positionMs >= startMs + PASSED_MS ? { [`${videoId}:${startMs}`]: place } : {}
      save({ places: { ...state.places, [id]: place }, chapterPlaces: { ...state.chapterPlaces, [id]: { ...state.chapterPlaces[id], ...left } } } as Partial<WatchState & Extra>, { what: 'place', instructionalId: id })
      return { ok: true }
    },
    setFavourite: ({ instructionalId, favourite }) => {
      const { id } = outline(instructionalId)
      const others = state.favourites.filter(other => other !== id)
      save({ favourites: favourite ? [...others, id] : others } as Partial<WatchState & Extra>, { what: 'favourites', instructionalId: id })
      return { ok: true }
    },
    setMark: ({ videoId, startMs, favourite, viewed }) => {
      const id = instructionalOf(videoId)
      const same = (mark: PhoneMark) => mark.videoId === videoId && mark.startMs === startMs
      const before = state.marks.find(same)
      const mark = { videoId, startMs, favourite: favourite ?? before?.favourite ?? false, viewed: viewed === undefined ? before?.viewed ?? null : viewed }
      save({ marks: [...state.marks.filter(other => !same(other)), mark] } as Partial<WatchState & Extra>, { what: 'marks', instructionalId: id })
      return mark
    },
    favouriteChapters: () => state.marks.filter(mark => mark.favourite).reverse().flatMap(({ videoId, startMs }): PhoneFavouriteChapter[] => {
      let found: Outline
      // An instructional that has left the library.
      try { found = outline(instructionalOf(videoId)) } catch { return [] }
      const video = found.videos.find(item => item.id === videoId)
      return video ? [{ instructionalId: found.id, videoId, startMs, title: video.chapters.find(chapter => chapter.startMs === startMs)?.title ?? video.title, volumeLabel: video.volumeLabel }] : []
    }),
    preferences: () => state.preferences,
    setPreferences: patch => { save({ preferences: { ...state.preferences, ...patch } } as Partial<WatchState & Extra>, { what: 'preferences' }); return state.preferences },
  }

  return {
    handlers,
    save,
    get state() { return state },
    /** What was done with an instructional, as the library lists it. */
    entry(id: string, videos: Outline['videos']): Pick<PhoneInstructional, 'favourite' | 'watchedMs' | 'place' | 'resume' | 'lastWatchedAt'> {
      const place = state.places[id] ?? null
      const point = resumePoint(videos, place)
      const at = point ? videos.findIndex(video => video.id === point.videoId) : -1
      return {
        favourite: state.favourites.includes(id),
        watchedMs: videos.reduce((sum, video) => sum + watchedTotal(state.watched[video.id] ?? [], video.durationMs), 0),
        place,
        resume: point && { ...point, durationMs: videos[at].durationMs, number: at + 1, chapter: videos[at].chapters.findLast(chapter => chapter.startMs <= point.positionMs)?.title ?? null },
        lastWatchedAt: state.watchedAt[id] ?? null,
      }
    },
    /** The same for the page of the instructional. */
    detail(id: string, videoIds: readonly string[]) {
      return {
        favourite: state.favourites.includes(id), marks: state.marks.filter(mark => videoIds.includes(mark.videoId)), place: state.places[id] ?? null,
        places: Object.values(state.chapterPlaces[id] ?? {}).sort((a, b) => a.updatedAt - b.updatedAt),
      }
    },
  }
}
