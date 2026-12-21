import { describe, expect, it } from "vitest";
import { mermaidStateCount, normalizeChoiceLabels, normalizeMermaidStates, validateMermaidStateClips } from "../src/shared/mermaid-clips";

describe("Mermaid state clip validation", () => {
  const evidence = new Set(["E1", "E2"]);

  it("requires one available inline clip for every rectangular state, including inline declarations", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
flowchart TD
  A["Control [clip:E1|Hip position]"] --> B["Pass [clip:E2|Chest connection]"]
\`\`\``, evidence);
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it("rejects citations outside a state and states without clips", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
flowchart TD
  A["Control"] --> B["Pass [clip:E3|Chest connection]"]
  A -->|[clip:E1|Wrong place]| B
\`\`\``, evidence);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("state A must contain exactly one");
    expect(result.errors.join(" ")).toContain("unavailable clip E3");
    expect(result.errors.join(" ")).toContain("must be inside a rectangular state label");
  });

  it("rejects unquoted state declarations that cannot be reliably decorated", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
flowchart TD
  A[Control] --> B["Pass [clip:E1|Chest connection]"]
\`\`\``, evidence);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("state A must use the required quoted rectangular form");
  });

  it("does not read words before a clip marker in other labels as unquoted states", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
flowchart TD
  G["Closed guard; posture broken [clip:E1|Breaking posture]"] --> R{"Opponent posts a hand near your chest?"}
  R -->|"Opponent: posts the arm"| K["Kimura grip secured [clip:E2|Figure-four grip]"]
\`\`\``, evidence);
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it("reports a clip marker in a decision label as misplaced, not as a broken state", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
flowchart TD
  G["Closed guard [clip:E1|Setup]"] --> R{"Elbow tight to chest [clip:E2|Elbow]"}
\`\`\``, evidence);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).not.toContain("state chest");
    expect(result.errors.join(" ")).toContain("[clip:E2|Elbow] must be inside a rectangular state label");
  });

  it("still accepts a state diagram whose clips cannot be previewed per state", () => {
    const result = validateMermaidStateClips(`\`\`\`mermaid
stateDiagram-v2
  guard : Closed guard [clip:E1|Setup]
  guard --> arm : opponent posts
  arm : Arm extended [clip:E2|Armbar entry]
\`\`\``, evidence);
    expect(result.valid).toBe(true);
  });
});

describe("Mermaid state normalization", () => {
  const evidence = new Set(["E1", "E2"]);

  it("quotes unquoted labels that contain a clip marker, and straightens typographic quotes", () => {
    const text = `Intro [clip:E1|kept as is]
\`\`\`mermaid
flowchart TD
  guard[Closed guard [clip:E1|Setup]] --> R{"Opponent reacts"}
  R -->|"posts"| arm[“Arm extended [clip:E2|Armbar entry]”]
\`\`\``;
    const normalized = normalizeMermaidStates(text);
    expect(normalized).toContain('guard["Closed guard [clip:E1|Setup]"]');
    expect(normalized).toContain('arm["Arm extended [clip:E2|Armbar entry]"]');
    expect(normalized.startsWith("Intro [clip:E1|kept as is]")).toBe(true);
    expect(validateMermaidStateClips(normalized, evidence)).toEqual({ valid: true, errors: [] });
  });

  it("leaves Mermaid's other bracketed shapes for the validator to judge", () => {
    const text = '```mermaid\nflowchart TD\n  done[["Subroutine"]] --> db[("Store")]\n```';
    expect(normalizeMermaidStates(text)).toBe(text);
  });

  it("leaves labels that are already in the required form untouched", () => {
    const text = `\`\`\`mermaid
flowchart TD
  A["Control [clip:E1|Hip position]"] -->|"Opponent: turns"| B["Pass [clip:E2|Chest connection]"]
\`\`\``;
    expect(normalizeMermaidStates(text)).toBe(text);
  });
});

describe('chart checks made in code', () => {
  const chart = (body: string) => '```mermaid\nflowchart TD\n' + body + '\n```'
  it('rejects two states that share one clip', () => {
    const shared = chart('  A["Hub [clip:E1|Hub]"] --> D{"Opponent response"}\n  D -->|"You: sweep"| B["Swept [clip:E1|Sweep]"]\n  D -->|"You: back"| C["Back [clip:E2|Back]"]')
    const result = validateMermaidStateClips(shared, new Set(['E1', 'E2']))
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toContain('states A and B both use clip E1')
    expect(validateMermaidStateClips(shared.replace('[clip:E1|Sweep]', '[clip:E3|Sweep]'), new Set(['E1', 'E2', 'E3'])).valid).toBe(true)
  })
  it('names a choice after who decides its branches', () => {
    const yours = normalizeChoiceLabels(chart('  A["Hub [clip:E1|Hub]"] --> D{"Opponent response"}\n  D -->|"You: sweep"| B["Swept [clip:E2|x]"]\n  D -->|"You: back"| C["Back [clip:E3|y]"]'))
    expect(yours).toContain('D{"Your options"}')
    const mixed = normalizeChoiceLabels(chart('  D{Your choice}\n  D -->|"You: sweep"| B["Swept [clip:E2|x]"]\n  D -->|"Opponent: posts"| C["Back [clip:E3|y]"]'))
    expect(mixed).toContain('D{"What happens next"}')
    const theirs = normalizeChoiceLabels(chart('  D{"Your options"}\n  D -->|"Opponent: stacks"| B["Stacked [clip:E2|x]"]'))
    expect(theirs).toContain('D{"Opponent response"}')
    // A diamond named for its own question is left alone.
    const own = chart('  D{"Is the far leg in reach?"}\n  D -->|"You: grab it"| B["Leg held [clip:E2|x]"]')
    expect(normalizeChoiceLabels(own)).toBe(own)
    expect(mermaidStateCount(yours)).toBe(3)
  })
})
