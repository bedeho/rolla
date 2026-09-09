export type MermaidClipValidation = { valid: boolean; errors: string[] };

const mermaidBlocks = (text: string): string[] => {
  const blocks: string[] = [];
  for (const match of text.matchAll(/```mermaid\s*\n([\s\S]*?)```/gi)) blocks.push(match[1]);
  return blocks;
};

/**
 * Mermaid does not expose a semantic node AST for all of its flowchart forms.
 * The constrained syntax required by the analyst (ID["label"]) gives us a
 * dependable, deliberately strict validation surface instead.
 */
export function validateMermaidStateClips(text: string, availableCitationIds: ReadonlySet<string>): MermaidClipValidation {
  const errors: string[] = [];
  for (const [blockIndex, source] of mermaidBlocks(text).entries()) {
    const quotedStatePattern = /\b[A-Za-z][\w-]*\s*\[\s*"[^"\r\n]*"\s*\]/g;
    const unquotedStateSource = source.replace(quotedStatePattern, "");
    for (const declaration of unquotedStateSource.matchAll(/\b([A-Za-z][\w-]*)\s*\[(?!\s*")/g)) {
      errors.push(`Mermaid block ${blockIndex + 1}: state ${declaration[1]} must use the required quoted rectangular form ID["…"].`);
    }
    const states = [...source.matchAll(/\b([A-Za-z][\w-]*)\s*\[\s*"([^"\r\n]*)"\s*\]/g)];
    if (!states.length) continue;
    const declaredStates = new Map<string, string>();
    for (const state of states) {
      const id = state[1];
      const label = state[2];
      const markers = [...label.matchAll(/\[clip:([A-Za-z0-9_-]+)(?:\|[^\]]+)?\]/gi)];
      if (declaredStates.has(id) && declaredStates.get(id) !== label) {
        errors.push(`Mermaid block ${blockIndex + 1}: state ${id} is declared with conflicting labels.`);
      }
      declaredStates.set(id, label);
      if (markers.length !== 1) {
        errors.push(`Mermaid block ${blockIndex + 1}: state ${id} must contain exactly one [clip:…] marker; found ${markers.length}.`);
        continue;
      }
      if (!availableCitationIds.has(markers[0][1])) {
        errors.push(`Mermaid block ${blockIndex + 1}: state ${id} refers to unavailable clip ${markers[0][1]}.`);
      }
    }
    const outsideStateSource = source.replace(quotedStatePattern, "");
    for (const marker of outsideStateSource.match(/\[clip:[A-Za-z0-9_-]+(?:\|[^\]]+)?\]/gi) ?? []) {
      errors.push(`Mermaid block ${blockIndex + 1}: ${marker} must be inside a rectangular state label.`);
    }
  }
  return { valid: errors.length === 0, errors };
}
