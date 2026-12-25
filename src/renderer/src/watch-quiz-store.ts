import { useCallback, useEffect, useSyncExternalStore } from "react";
import { quizResult, withAnswer, withSegmentAnswer, type QuizSegmentResult, type WatchQuizQuestion, type WatchQuizResult, type WatchQuizSetting, type WatchQuizVideo } from "../../shared/watch-quiz";
import { stillUrl } from "../../shared/media-url";
import { notifyError } from "./feedback";

// Quizzes while watching, in Rolla's own player (src/shared/watch-quiz.ts has the rules both
// players share). The setting of each instructional and the questions of each video are kept by
// the main process; this window holds copies of what its players show, changes them through the
// main process, and reloads them when it says they changed: on a phone, or when a video's
// questions have been written.

const settings = new Map<string, WatchQuizSetting>();
const videos = new Map<string, WatchQuizVideo>();
/** How many players show each video's questions: only those are reloaded. */
const shown = new Map<string, number>();
/** How the questions on an instructional's parts went, for a player in full screen. */
const segments = new Map<string, { videoIds: ReadonlySet<string>; list: QuizSegmentResult[] }>();
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function loadSetting(instructionalId: string): void {
  window.rolla.watchQuiz.setting(instructionalId)
    .then((saved) => { settings.set(instructionalId, saved); emit(); })
    .catch((error: unknown) => console.warn("Loading the quiz setting failed", error));
}

function loadVideo(videoId: string): void {
  window.rolla.watchQuiz.video(videoId)
    .then((saved) => { videos.set(videoId, saved); loadPictures(saved); emit(); })
    .catch((error: unknown) => console.warn("Loading the quiz questions failed", error));
}

/** The stills of the questions about one, by their address, loaded ahead so a question never waits for its picture. */
const pictures = new Map<string, { image: HTMLImageElement; videoId: string; loaded: boolean }>();
export const quizPictureUrl = (question: Pick<WatchQuizQuestion, "videoId" | "stillMs">): string | null => (question.stillMs === null ? null : stillUrl(question.videoId, question.stillMs, true));
function loadPictures(video: WatchQuizVideo): void {
  for (const question of video.questions) {
    const url = quizPictureUrl(question);
    if (!url || pictures.has(url)) continue;
    const picture = { image: new Image(), videoId: video.videoId, loaded: false };
    pictures.set(url, picture);
    picture.image.onload = () => { picture.loaded = true; };
    // Forgotten, so it is tried again the next time the questions load.
    picture.image.onerror = () => { pictures.delete(url); };
    picture.image.src = url;
  }
}
/** Whether a question can be put now: one about a still only once that is there, as its words alone don't say enough. */
export function canAsk(question: WatchQuizQuestion): boolean {
  const url = quizPictureUrl(question);
  return url === null || pictures.get(url)?.loaded === true;
}

function loadSegments(instructionalId: string, videoIds: ReadonlySet<string>): void {
  window.rolla.watchQuiz.results(instructionalId)
    .then((saved) => { segments.set(instructionalId, { videoIds, list: saved.segments }); emit(); })
    .catch((error: unknown) => console.warn("Loading the quiz results failed", error));
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.rolla.watch.onChanged((change) => {
    if (change.what !== "quiz") return;
    for (const id of settings.keys()) if (!change.instructionalId || change.instructionalId === id) loadSetting(id);
    for (const id of shown.keys()) loadVideo(id);
    for (const [id, { videoIds }] of segments) if (!change.instructionalId || change.instructionalId === id) loadSegments(id, videoIds);
  });
}

/** An instructional's quiz setting (null until it has loaded), and a way to change it everywhere. */
export function useQuizSetting(instructionalId: string): [WatchQuizSetting | null, (patch: Partial<WatchQuizSetting>) => void] {
  useEffect(() => { listen(); if (!settings.has(instructionalId)) loadSetting(instructionalId); }, [instructionalId]);
  const setting = useSyncExternalStore(subscribe, () => settings.get(instructionalId) ?? null);
  const change = useCallback((patch: Partial<WatchQuizSetting>) => {
    const before = settings.get(instructionalId);
    if (before) { settings.set(instructionalId, { ...before, ...patch }); emit(); }
    window.rolla.watchQuiz.setSetting(instructionalId, patch)
      .then((saved) => { settings.set(instructionalId, saved); emit(); })
      .catch((error: unknown) => {
        if (before) { settings.set(instructionalId, before); emit(); }
        notifyError("Couldn’t change the quiz setting", error);
      });
  }, [instructionalId]);
  return [setting, change];
}

/**
 * A video's questions, once `wanted`: asking for them is what has them written, so a player asks
 * only with quizzes on and the video playing. Null until they have loaded.
 */
export function useQuizVideo(videoId: string | null, wanted: boolean): WatchQuizVideo | null {
  useEffect(() => {
    if (!videoId || !wanted) return;
    listen();
    shown.set(videoId, (shown.get(videoId) ?? 0) + 1);
    loadVideo(videoId);
    return () => {
      const count = (shown.get(videoId) ?? 1) - 1;
      if (count > 0) { shown.set(videoId, count); return; }
      shown.delete(videoId);
      for (const [url, picture] of pictures) if (picture.videoId === videoId) pictures.delete(url);
    };
  }, [videoId, wanted]);
  return useSyncExternalStore(subscribe, () => (videoId && wanted ? videos.get(videoId) ?? null : null));
}

const NO_SEGMENTS: QuizSegmentResult[] = [];
/** How the questions on each part of an instructional went, once `wanted`; empty until they have loaded. */
export function useQuizSegments(instructionalId: string, videoIds: readonly string[], wanted: boolean): QuizSegmentResult[] {
  const ids = videoIds.join("\n");
  useEffect(() => { if (wanted) { listen(); loadSegments(instructionalId, new Set(ids.split("\n"))); } }, [instructionalId, ids, wanted]);
  return useSyncExternalStore(subscribe, () => segments.get(instructionalId)?.list ?? NO_SEGMENTS);
}

/** Saves an answer (choice null: skipped), and counts it here at once so the next question moves on. */
export function answerQuiz(question: WatchQuizQuestion, choice: number | null): WatchQuizResult {
  const result = quizResult(question, choice);
  const now = Date.now();
  const video = videos.get(question.videoId);
  if (video) videos.set(question.videoId, { ...video, questions: withAnswer(video.questions, question.id, result, now) });
  for (const [id, { videoIds, list }] of segments) if (videoIds.has(question.videoId)) segments.set(id, { videoIds, list: withSegmentAnswer(list, question, result, now) });
  emit();
  window.rolla.watchQuiz.answer(question.id, choice).catch((error: unknown) => notifyError("Couldn’t save your answer", error));
  return result;
}

/** A question on its way to the viewer: the choices in the order shown this time. */
export type AskedQuestion = { question: WatchQuizQuestion; choices: Array<{ text: string; index: number }> };
