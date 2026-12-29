// The name, cover and labels of a chart someone makes their own: asked for when it is made, and changed later.
import { type ReactElement, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, LoaderCircle, X } from "lucide-react";
import { mediaUrl } from "../../shared/media-url";
import type { ChartDetails, MyChart } from "../../shared/my-chart";
import type { LabelAssignment } from "../../shared/types";
import { type PresenceState } from "./feedback";
import { ErrorNotice } from "./feedback-ui";
import { LabelFields } from "./labels";
import type { LabelState } from "./label-state";
import "./flowcharts.css";

export function ChartDetailsDialog({ heading, about, action, start, labels, presence, onSave, onClose }: {
  heading: string;
  about?: string;
  /** What the button that saves says. */
  action: string;
  start: Pick<MyChart, "name" | "cover" | "labelIds">;
  labels: LabelState;
  presence: PresenceState;
  /** Closes the dialog itself once it has saved. */
  onSave: (details: ChartDetails) => Promise<void>;
  onClose: () => void;
}): ReactElement {
  const [name, setName] = useState(start.name);
  const [cover, setCover] = useState(start.cover);
  const [labelIds, setLabelIds] = useState(start.labelIds);
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ title: string; reason: unknown } | null>(null);

  // Before the chart under the dialog hears it, which closes on Escape too. On its way out the dialog lets keys by.
  const leaving = presence === "exiting";
  const close = useRef(onClose);
  close.current = () => { if (!saving) onClose(); };
  useEffect(() => {
    if (leaving) return;
    const pressed = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close.current();
    };
    document.addEventListener("keydown", pressed, true);
    return () => document.removeEventListener("keydown", pressed, true);
  }, [leaving]);

  const choose = async () => {
    setChoosing(true);
    setError(null);
    try { setCover((await window.rolla.myCharts.pickCover()) ?? cover); } catch (reason) { setError({ title: "The cover wasn’t added", reason }); }
    setChoosing(false);
  };
  const save = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try { await onSave({ name, coverId: cover?.id ?? null, labelIds }); } catch (reason) { setError({ title: "The flow chart wasn’t saved", reason }); }
    setSaving(false);
  };
  const applied = labelIds.map((labelId): LabelAssignment => ({ instructionalId: "", labelId, status: "user", evidence: null, score: 0 }));
  return createPortal(
    <div className="modal-backdrop chart-details-backdrop" data-presence={presence} onMouseDown={() => close.current()} onKeyDown={(event) => event.stopPropagation()}>
      <div className="modal label-editor chart-details" role="dialog" aria-modal="true" aria-label={heading} onMouseDown={(event) => event.stopPropagation()}>
        <header className="label-editor-header">
          <div>
            <h2>{heading}</h2>
            {about && <p title={about}>{about}</p>}
          </div>
          <button type="button" className="label-icon-button" aria-label="Close" onClick={() => close.current()}><X size={16} /></button>
        </header>
        <label className="chart-details-field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={120} placeholder="Name your flow chart" onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void save(); }} />
        </label>
        <div className="chart-details-field">
          <span>Cover <small>optional</small></span>
          <div className="chart-details-cover">
            <button type="button" className="chart-details-picture" onClick={() => void choose()} disabled={choosing} aria-label={cover ? "Choose another cover" : "Choose a cover"}>
              {cover ? <img src={mediaUrl(cover.path)} alt="" /> : choosing ? <LoaderCircle className="spin" /> : <ImagePlus />}
            </button>
            <div>
              <button type="button" className="label-secondary" onClick={() => void choose()} disabled={choosing}>{cover ? "Choose another" : "Choose a picture"}</button>
              {cover && <button type="button" className="label-secondary" onClick={() => setCover(null)}>Remove</button>}
              {!cover && <p>Without one, the card shows the chart’s first position.</p>}
            </div>
          </div>
        </div>
        <div className="chart-details-field chart-details-labels">
          <span>Labels <small>optional</small></span>
          <LabelFields state={labels} applied={applied} onSet={(labelId, on) => setLabelIds((current) => (on ? [...current.filter((id) => id !== labelId), labelId] : current.filter((id) => id !== labelId)))} />
        </div>
        {error && <ErrorNotice compact title={error.title} error={error.reason} />}
        <footer className="chart-details-actions">
          <button type="button" className="label-secondary" onClick={() => close.current()} disabled={saving}>Cancel</button>
          <button type="button" className="new" onClick={() => void save()} disabled={!name.trim() || saving} aria-busy={saving || undefined}>{saving && <LoaderCircle className="spin" />} {action}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
