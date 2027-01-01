// Puts the clips of an answer on lines of their own, whatever line the analyst wrote them on.
import type { Link, List, ListItem, Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import { PENDING_CLIP } from "../../shared/citations";

/** Clips that stand together between two stretches of text. */
type Clips = Paragraph & { data: { hName: "div"; hProperties: { className: string[] } } };
type Block = RootContent | ListItem;

const isClip = (node: PhrasingContent): node is Link => node.type === "link" && (node.url.startsWith("citation:") || node.url === PENDING_CLIP);
const isSpace = (node: PhrasingContent) => node.type === "break" || (node.type === "text" && !node.value.trim());
const isClips = (node: Block | undefined): node is Clips => node?.type === "paragraph" && Boolean((node as Partial<Clips>).data?.hProperties?.className.includes("clips"));
const clipsOf = (children: PhrasingContent[]): Clips => ({ type: "paragraph", children, data: { hName: "div", hProperties: { className: ["clips"] } } });

/** Takes the spaces off both ends of a stretch of text. */
function trimmed(nodes: PhrasingContent[]): PhrasingContent[] {
  const kept = nodes.slice();
  while (kept.length && isSpace(kept[0])) kept.shift();
  while (kept.length && isSpace(kept[kept.length - 1])) kept.pop();
  const first = kept[0];
  if (first?.type === "text") kept[0] = { ...first, value: first.value.trimStart() };
  const last = kept[kept.length - 1];
  if (last?.type === "text") kept[kept.length - 1] = { ...last, value: last.value.trimEnd() };
  return kept;
}

/** A paragraph as its text and its clips, in the order they were written. */
function split(paragraph: Paragraph): Paragraph[] {
  if (!paragraph.children.some(isClip)) return [paragraph];
  const parts: Array<{ clips: boolean; nodes: PhrasingContent[] }> = [];
  for (let node of paragraph.children) {
    const last = parts[parts.length - 1];
    const clip = isClip(node);
    // The full stop after a clip ends the sentence before it.
    const sentence = parts[parts.length - 2];
    const stop = last?.clips && sentence && node.type === "text" ? /^\s*([.,;:!?)]+)(?=\s|$)/.exec(node.value) : null;
    if (stop && node.type === "text") {
      sentence.nodes = [...trimmed(sentence.nodes), { type: "text", value: stop[1] }];
      node = { ...node, value: node.value.slice(stop[0].length) };
    }
    if (last?.clips && !clip && isSpace(node)) continue;
    if (last?.clips === clip) last.nodes.push(node);
    else parts.push({ clips: clip, nodes: [node] });
  }
  return parts.flatMap((part): Paragraph[] => {
    if (part.clips) return [clipsOf(part.nodes)];
    const children = trimmed(part.nodes);
    return children.length ? [{ type: "paragraph", children }] : [];
  });
}

const holdsClips = (node: Block): boolean => isClips(node) || ("children" in node && (node.children as Block[]).some(holdsClips));

/**
 * Several clips after a list's last point, and none at the others, show the list as a whole. They
 * are taken out of that point, to stand under the list.
 */
function clipsOfWholeList(list: List): Clips | null {
  const last = list.children[list.children.length - 1];
  const clips = last?.children[last.children.length - 1];
  if (list.children.length < 2 || !isClips(clips) || clips.children.length < 2) return null;
  if (list.children.slice(0, -1).some(holdsClips) || last.children.slice(0, -1).some(holdsClips)) return null;
  last.children.pop();
  return clips;
}

function place(parent: { children: Block[] }): void {
  parent.children = parent.children.flatMap((node): Block[] => {
    if (node.type === "paragraph") return split(node);
    if (node.type !== "list" && node.type !== "listItem" && node.type !== "blockquote") return [node];
    place(node);
    const clips = node.type === "list" ? clipsOfWholeList(node) : null;
    return clips ? [node, clips] : [node];
  });
}

/** A remark plugin: clips become `<div class="clips">` blocks between the paragraphs. */
export function clipBlocks() {
  return (tree: Root): void => place(tree);
}
