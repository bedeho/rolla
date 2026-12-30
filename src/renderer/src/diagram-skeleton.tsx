// A flow chart on its way: a gray canvas with a few boxes, joined like the real thing.
import type { ReactElement } from "react";
import { LoadingRegion, Skeleton } from "./feedback-ui";

// Where the boxes and the lines between them sit, as shares of the canvas.
const NODES = [
  { left: "6%", top: "40%", width: "20%" },
  { left: "38%", top: "14%", width: "22%" },
  { left: "38%", top: "64%", width: "22%" },
  { left: "72%", top: "40%", width: "21%" },
];
const LINKS = [
  { left: "26%", top: "45%", width: "12%", rotate: -32 },
  { left: "26%", top: "55%", width: "12%", rotate: 32 },
  { left: "60%", top: "28%", width: "12%", rotate: 32 },
  { left: "60%", top: "72%", width: "12%", rotate: -32 },
];

export function DiagramSkeleton({ label, height }: { label: string; height: number }): ReactElement {
  return (
    <LoadingRegion label={label} className="diagram-skeleton">
      <div className="diagram-skeleton-canvas" style={{ height }}>
        {LINKS.map(({ rotate, ...place }, index) => <Skeleton key={`link-${index}`} className="diagram-skeleton-link" height={2} style={{ ...place, transform: `rotate(${rotate}deg)` }} />)}
        {NODES.map((place, index) => <Skeleton key={index} className="diagram-skeleton-node" height={46} radius={8} style={place} />)}
      </div>
    </LoadingRegion>
  );
}
