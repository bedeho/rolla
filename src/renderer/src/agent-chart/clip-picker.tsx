// Finding the moment of video that belongs to a box: an instructional, its videos and chapters, and a
// player to go to the very second.
import { type ReactElement, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, MonitorPlay, X } from "lucide-react";
import type { Citation, Video, VideoChapter } from "../../../shared/types";
import { type ClipControl, ClipVideo } from "../clip-video";
import { type PresenceState, useResource } from "../feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "../feedback-ui";
import { time } from "../ui-helpers";
import { useEscape } from "../use-escape";

/** A moment of a video; `at` is in seconds. */
export interface PickedMoment { videoId: string; title: string; at: number }

export function ClipPicker({ heading, action, start, near, presence, onPick, onClose }: {
  heading: string;
  /** What the button that takes the moment says. */
  action: string;
  /** The moment it has now, which plays at once. */
  start: Pick<PickedMoment, "videoId" | "at"> | null;
  /** A video of the instructional to begin in. */
  near: string | undefined;
  presence: PresenceState;
  onPick: (moment: PickedMoment) => void;
  onClose: () => void;
}): ReactElement {
  useEscape(onClose, presence !== "exiting");
  const library = useResource(() => window.rolla.library.list(), []);
  const [chosen, setChosen] = useState<string | null>(null);
  const [playing, setPlaying] = useState(start && { ...start, count: 0 });
  const control = useRef<ClipControl>(null);

  const instructionals = useMemo(() => [...(library.data?.instructionals ?? [])].sort((a, b) => a.title.localeCompare(b.title)), [library.data]);
  const ofVideo = (id: string | undefined) => library.data?.videos.find((video) => video.id === id)?.instructionalId;
  const instructional = chosen ?? ofVideo(start?.videoId) ?? ofVideo(near) ?? instructionals[0]?.id ?? null;
  const videos = library.data?.videos.filter((video) => video.instructionalId === instructional) ?? [];
  const outline = useResource(() => window.rolla.chapters.forInstructional(instructional!), [instructional], { enabled: instructional !== null });
  const chaptersOf = (video: Video): VideoChapter[] => (outline.data ?? []).filter((chapter) => chapter.videoId === video.id).sort((a, b) => a.startMs - b.startMs);
  const shown = library.data?.videos.find((video) => video.id === playing?.videoId);
  const go = (videoId: string, at: number) => setPlaying((now) => ({ videoId, at, count: (now?.count ?? 0) + 1 }));
  const citation = useMemo((): Citation | null => playing && { id: `pick-${playing.count}`, videoId: playing.videoId, startMs: playing.at * 1000, endMs: playing.at * 1000, excerpt: "" }, [playing]);
  const take = () => { if (playing && control.current) onPick({ videoId: playing.videoId, title: shown?.title ?? "", at: Math.round(control.current.leave() / 100) / 10 }); };

  return createPortal(
    <div className="modal-backdrop chart-details-backdrop" data-presence={presence} onMouseDown={onClose} onKeyDown={(event) => event.stopPropagation()}>
      <div className="modal clip-picker" role="dialog" aria-modal="true" aria-label={heading} onMouseDown={(event) => event.stopPropagation()}>
        <header className="label-editor-header">
          <div><h2>{heading}</h2><p>Find it with the chapters, play to the moment, and take it.</p></div>
          <button type="button" className="label-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        {library.error !== null && <ErrorNotice compact title="Couldn’t load your instructionals" error={library.error} onRetry={() => void library.reload()} retrying={library.loading} />}
        <div className="clip-picker-body">
          <div className="clip-picker-list">
            <select autoFocus value={instructional ?? ""} onChange={(event) => setChosen(event.target.value)} aria-label="Instructional">
              {instructionals.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
            {!library.data || (outline.loading && !outline.data) ? <LoadingRegion label="Loading the chapters">{[0, 1, 2, 3].map((index) => <Skeleton key={index} height={30} />)}</LoadingRegion> : (
              <ol>
                {videos.map((video) => (
                  <li key={video.id}>
                    <button type="button" className="video" onClick={() => go(video.id, 0)} aria-current={video.id === playing?.videoId || undefined}><strong>{video.title}</strong></button>
                    {chaptersOf(video).map((chapter) => <button key={chapter.id} type="button" onClick={() => go(video.id, chapter.startMs / 1000)}><span>{chapter.title}</span><small>{time(chapter.startMs)}</small></button>)}
                  </li>
                ))}
              </ol>
            )}
            {library.data && !instructionals.length && <p>There are no instructionals in your library yet.</p>}
          </div>
          <div className="clip-picker-player">
            {citation ? <ClipVideo key={citation.id} citation={citation} control={control} leadInMs={0} /> : <div className="clip-picker-empty"><MonitorPlay /><p>Choose a chapter to play it.</p></div>}
          </div>
        </div>
        <footer className="chart-details-actions">
          <button type="button" className="label-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="new" onClick={take} disabled={!playing}><Check /> {action}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
