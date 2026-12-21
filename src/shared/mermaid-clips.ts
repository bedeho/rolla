export type MermaidClipValidation = { valid: boolean; errors: string[] };

const MERMAID_BLOCK = /(```mermaid\s*\n)([\s\S]*?)(```)/gi;
const CLIP_MARKER = /\[clip:[A-Za-z0-9_-]+(?:\|[^\]]+)?\]/gi;
const QUOTED_STATE = /\b[A-Za-z][\w-]*\s*\[\s*"[^"\r\n]*"\s*\]/g;

const mermaidBlocks = (text: string): string[] => [...text.matchAll(MERMAID_BLOCK)].map(match => match[2]);

/** Blanks out every "…" string, so words inside labels are never read as node declarations. */
const withoutQuotedText = (source: string): string => source.replace(/"[^"\r\n]*"/g, '""');

/**
 * Rewrites the common near-misses of the required ID["label"] form into that form, so a
 * well-researched diagram is not rejected (or sent back to the model) over syntax alone:
 * typographic quotes around a label, and unquoted labels such as ID[Closed guard [clip:E1|Setup]],
 * whose nested clip marker Mermaid cannot parse. Text inside quoted strings is left alone, and a
 * bracket that opens a clip marker is never mistaken for a node.
 */
export function normalizeMermaidStates(text: string): string {
  return text.replace(MERMAID_BLOCK, (_block, open: string, source: string, close: string) => {
    const straightened = source.replace(/(\b[A-Za-z][\w-]*\s*\[\s*)[“”„]([^“”"\r\n]*)[“”]\s*\]/g, '$1"$2"]');
    let out = '';
    let index = 0;
    while (index < straightened.length) {
      const char = straightened[index];
      if (char === '"') {
        const end = straightened.indexOf('"', index + 1);
        const stop = end === -1 ? straightened.length : end + 1;
        out += straightened.slice(index, stop);
        index = stop;
        continue;
      }
      const declaration = /^([A-Za-z][\w-]*)(\s*)\[/.exec(straightened.slice(index));
      const startsWord = index === 0 || !/[\w-]/.test(straightened[index - 1]);
      if (declaration && startsWord) {
        const labelStart = index + declaration[0].length;
        const rest = straightened.slice(labelStart);
        // Leave clip markers, quoted labels and Mermaid's other bracketed shapes ([[…]], [(…)], [/…/]).
        if (!/^(?:clip:|evidence:|\s*["[(/\\])/i.test(rest)) {
          let depth = 1;
          let end = labelStart;
          for (; end < straightened.length && depth; end++) {
            const next = straightened[end];
            if (next === '\n' || next === '"') break;
            if (next === '[') depth++;
            if (next === ']') depth--;
          }
          if (!depth) {
            const label = straightened.slice(labelStart, end - 1).trim();
            out += `${declaration[1]}${declaration[2]}["${label}"]`;
            index = end;
            continue;
          }
        }
        out += straightened.slice(index, labelStart);
        index = labelStart;
        continue;
      }
      out += char;
      index++;
    }
    return `${open}${out}${close}`;
  });
}

/**
 * Mermaid does not expose a semantic node AST for all of its flowchart forms.
 * The constrained syntax required by the analyst (ID["label"]) gives us a
 * dependable, deliberately strict validation surface instead.
 */
export function validateMermaidStateClips(text: string, availableCitationIds: ReadonlySet<string>): MermaidClipValidation {
  const errors: string[] = [];
  for (const [blockIndex, source] of mermaidBlocks(text).entries()) {
    const block = `Mermaid block ${blockIndex + 1}`;
    // Only real declarations count: clip markers and words inside other labels are not states.
    const unquotedStateSource = withoutQuotedText(source.replace(QUOTED_STATE, '')).replace(CLIP_MARKER, '');
    for (const declaration of unquotedStateSource.matchAll(/\b([A-Za-z][\w-]*)\s*\[(?!\s*")/g)) {
      errors.push(`${block}: state ${declaration[1]} must use the required quoted rectangular form ID["…"].`);
    }
    const states = [...source.matchAll(/\b([A-Za-z][\w-]*)\s*\[\s*"([^"\r\n]*)"\s*\]/g)];
    if (!states.length) continue;
    const declaredStates = new Map<string, string>();
    for (const state of states) {
      const id = state[1];
      const label = state[2];
      const markers = [...label.matchAll(/\[clip:([A-Za-z0-9_-]+)(?:\|[^\]]+)?\]/gi)];
      if (declaredStates.has(id) && declaredStates.get(id) !== label) {
        errors.push(`${block}: state ${id} is declared with conflicting labels.`);
      }
      declaredStates.set(id, label);
      if (markers.length !== 1) {
        errors.push(`${block}: state ${id} must contain exactly one [clip:…] marker; found ${markers.length}.`);
        continue;
      }
      if (!availableCitationIds.has(markers[0][1])) {
        errors.push(`${block}: state ${id} refers to unavailable clip ${markers[0][1]}.`);
      }
    }
    // Each state shows its own moment: one clip under two states means one of them has the wrong one.
    const stateByClip = new Map<string, string>();
    for (const [id, label] of declaredStates) {
      const clip = /\[clip:([A-Za-z0-9_-]+)/i.exec(label)?.[1];
      if (!clip) continue;
      const other = stateByClip.get(clip);
      if (other) errors.push(`${block}: states ${other} and ${id} both use clip ${clip}; retrieve a clip that shows state ${id} itself.`);
      else stateByClip.set(clip, id);
    }
    const outsideStateSource = source.replace(QUOTED_STATE, '');
    for (const marker of outsideStateSource.match(CLIP_MARKER) ?? []) {
      errors.push(`${block}: ${marker} must be inside a rectangular state label.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

const GENERIC_CHOICE = /^(?:opponent(?:'s|’s)? (?:response|reaction)|your (?:choice|options?)|what happens next)\??$/i;

/**
 * Names a choice diamond after who decides its branches, read from the actor each branch label
 * starts with: all "You:" is your options, all "Opponent:" is the opponent's response, a mix is
 * what happens next. Only a diamond that already carries one of those generic names is renamed; a
 * diamond the analyst named for its own question is left as written.
 */
export function normalizeChoiceLabels(text: string): string {
  return text.replace(MERMAID_BLOCK, (_block, open: string, source: string, close: string) => {
    const actors = new Map<string, Set<string>>();
    for (const edge of source.matchAll(/(?:^|[\s;])([A-Za-z][\w-]*)(?:\{[^}\n]*\})?\s*[-=.]+>\s*\|\s*"?\s*(You|Opponent|Both|Result)\s*:/gm)) {
      actors.set(edge[1], (actors.get(edge[1]) ?? new Set()).add(edge[2]));
    }
    const renamed = source.replace(/\b([A-Za-z][\w-]*)\{\s*"?([^"}\n]*?)"?\s*\}/g, (declaration, id: string, label: string) => {
      const who = actors.get(id);
      if (!who || !GENERIC_CHOICE.test(label.trim())) return declaration;
      const name = who.size === 1 && who.has('You') ? 'Your options' : who.size === 1 && who.has('Opponent') ? 'Opponent response' : 'What happens next';
      return `${id}{"${name}"}`;
    });
    return `${open}${renamed}${close}`;
  });
}

/** How many rectangular states a diagram declares, counted across the answer's Mermaid blocks. */
export function mermaidStateCount(text: string): number {
  const ids = new Set<string>();
  for (const source of mermaidBlocks(text)) for (const state of source.matchAll(/\b([A-Za-z][\w-]*)\s*\[\s*"[^"\r\n]*"\s*\]/g)) ids.add(state[1]);
  return ids.size;
}

/**
 * An answer that was asked for a chart, cut down to the chart: the one short paragraph right before
 * the diagram (its perspective and scope) is kept, and anything written ahead of that is dropped.
 */
export function chartOnly(text: string): string {
  const at = text.search(/```mermaid/i);
  if (at < 0) return text;
  const lead = text.slice(0, at).trim().split(/\n\s*\n/).at(-1)?.trim() ?? '';
  const keep = lead.length <= 320 && !CLIP_MARKER.test(lead) && !/^#{1,6}\s/.test(lead) ? lead : '';
  CLIP_MARKER.lastIndex = 0;
  return `${keep ? `${keep}\n\n` : ''}${text.slice(at)}`;
}
