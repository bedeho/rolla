// What the lines in a chart mean, in its top left corner. It stays there while the drawing scrolls,
// moves or zooms under it, so nobody has to remember the colours. Rolla's logo is in the same box: a
// screenshot is cropped to what is needed to read the chart, and the key is.
import type { ReactElement } from "react";
import lockup from "../../../resources/brand/rolla-lockup-dark.svg";

export function KeyBox({ lines }: { lines: Array<{ words: string; color: string; dashes: string | null }> }): ReactElement {
  return (
    <div className="chart-key">
      <img src={lockup} alt="Rolla" draggable={false} />
      {lines.length > 0 && (
        <ul aria-label="What the lines mean">
          {lines.map(({ words, color, dashes }) => (
            <li key={words}>
              <svg viewBox="0 0 26 10" aria-hidden="true" stroke={color} fill={color}>
                <path d="M1.5 5H18" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={dashes ?? undefined} />
                <path d="M18 1.2 25 5l-7 3.8z" stroke="none" />
              </svg>
              {words}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
