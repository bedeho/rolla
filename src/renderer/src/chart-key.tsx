// What the lines in a chart mean, in its top left corner. It stays there while the drawing scrolls,
// moves or zooms under it, so nobody has to remember the colours.
import type { ReactElement } from "react";
import type { DiagramActor } from "../../shared/diagram-actors";
import { lineKey } from "./mermaid-svg";

export function ChartKey({ actors, yours }: { actors: DiagramActor[]; /** Something in the chart was added by the reader. */ yours: boolean }): ReactElement {
  return (
    <ul className="chart-key" aria-label="What the lines mean">
      {lineKey(actors, "screen", yours).map(({ words, color, dashes }) => (
        <li key={words}>
          <svg viewBox="0 0 26 10" aria-hidden="true" stroke={color} fill={color}>
            <path d="M1.5 5H18" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={dashes ?? undefined} />
            <path d="M18 1.2 25 5l-7 3.8z" stroke="none" />
          </svg>
          {words}
        </li>
      ))}
    </ul>
  );
}
