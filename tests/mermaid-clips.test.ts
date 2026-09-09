import { describe, expect, it } from "vitest";
import { validateMermaidStateClips } from "../src/shared/mermaid-clips";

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
});
