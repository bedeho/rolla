// ELK in a worker: laying out a large chart takes a second or more, which would stop the window.
import ELK from "elkjs/lib/elk-api";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";

let elk: InstanceType<typeof ELK> | null = null;
export const engine = () => (elk ??= new ELK({ workerUrl }));
