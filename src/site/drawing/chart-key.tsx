import type { ReactElement } from "react";
import { KeyBox } from "../../renderer/src/chart-key";
import type { DiagramActor } from "./diagram-actors";
import { lineKey } from "./mermaid-svg";

export const ChartKey = ({ actors }: { actors: DiagramActor[] }): ReactElement => <KeyBox lines={actors.length > 0 ? lineKey(actors, "screen") : []} />;
