import type { ReactElement } from "react";
import { Play } from "lucide-react";
import type { Topic } from "../../shared/topic";

/** Over a clip that paused because its topic ended: what ended, and the way on into the next. */
export function TopicEnd({ topic, onContinue }: { topic: Topic; onContinue: () => void }): ReactElement {
  return (
    <div className="topic-end" role="status">
      <span>End of <b>{topic.title}</b></span>
      <button type="button" onClick={onContinue}><Play size={13} fill="currentColor" aria-hidden="true" /> Keep playing</button>
      {topic.next && <small>Next: {topic.next}</small>}
    </div>
  );
}
