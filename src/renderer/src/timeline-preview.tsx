import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { PreviewPicture } from "../../shared/timeline-preview";

/** What a timeline shows over the place pointed at: the picture there when there is one, and what it is. `at` is how far along the timeline, from 0 to 1. */
export function TimelineTip({ picture, at, title, time, children }: { picture: PreviewPicture | "loading" | null; at: number; title?: string; time: string; children?: ReactNode }): ReactElement {
  const box = picture === "loading" ? { "--ratio": 16 / 9 } : picture && { "--ratio": picture.ratio, backgroundImage: `url("${picture.url}")`, backgroundSize: picture.size, backgroundPosition: picture.position };
  return (
    <div className={`player-tip${box ? " pictured" : ""}`} style={{ "--at": at } as CSSProperties}>
      {box && <div className="timeline-preview" style={box as CSSProperties} />}
      <div className="tip-text">
        {title && <span>{title}</span>}
        <time>{time}</time>
      </div>
      {children}
    </div>
  );
}
