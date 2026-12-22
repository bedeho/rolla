// What the chart needs of the app's diagram drawer, which the website doesn't have.
import type { ReactElement } from "react";

export const DiagramSkeleton = ({ height }: { height: number }): ReactElement => <div className="skeleton" role="status" style={{ height }}><span className="visually-hidden">Drawing the chart</span></div>;
export const DiagramWorkspace = (): null => null;
