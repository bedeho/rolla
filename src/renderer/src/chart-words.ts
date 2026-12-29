// What the Flowcharts page and the editor's list of charts say about a chart.
import { mediaUrl, stillUrl } from "../../shared/media-url";
import type { MyChart, RollaChart } from "../../shared/my-chart";

export const count = (many: number, one: string): string => `${many} ${one}${many === 1 ? "" : "s"}`;

const FROM: Record<RollaChart["from"]["kind"], string> = { instructional: "From", conversation: "From the conversation", diagram: "Saved diagram" };
export const madeFrom = ({ from }: RollaChart): string => (from.kind === "diagram" ? FROM.diagram : `${FROM[from.kind]} “${from.title}”`);

/** Its cover, or a moment of its first position. */
export const pictureOf = (chart: MyChart | RollaChart): string | null =>
  "cover" in chart && chart.cover ? mediaUrl(chart.cover.path) : chart.still && stillUrl(chart.still.videoId, chart.still.atMs, true);
