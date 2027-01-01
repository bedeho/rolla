// How far along the person is in something with a few steps, as when exporting a chart or adding a device.
import { Check } from "lucide-react";
import type { ReactElement } from "react";
import "./steps.css";

/** now: the step they are on, or null once all are done. onGo: pressing a step that is done goes back to it. */
export function Steps<Step extends string>({ steps, now, onGo }: { steps: ReadonlyArray<{ id: Step; name: string }>; now: Step | null; onGo?: (step: Step) => void }): ReactElement {
  const at = now === null ? steps.length : steps.findIndex((step) => step.id === now);
  return (
    <nav aria-label="Steps">
      <ol className="progress-steps">
        {steps.map(({ id, name }, index) => {
          const mark = index < at ? <><i><Check /></i>{name}</> : <><i>{index + 1}</i>{name}</>;
          return (
            <li key={id} className={index < at ? "done" : index === at ? "now" : undefined} aria-current={index === at ? "step" : undefined}>
              {index < at && onGo ? <button type="button" onClick={() => onGo(id)} aria-label={`${name}, done. Go back to it`}>{mark}</button> : <span>{mark}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
