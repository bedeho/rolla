import { describe, expect, it } from "vitest";
import { addFlowchartStartMarker, namespaceCollidingMermaidSubgraphs } from "../src/shared/mermaid";

describe("Mermaid subgraph identifiers", () => {
  it("namespaces subgraphs that collide with node identifiers", () => {
    const source = `flowchart TD
      A --> R["A node"]
      R --> S{"A decision"}
      subgraph R["A group"]
        X --> Y
      end
      subgraph S["Another group"]
        Y --> Z
      end`;

    expect(namespaceCollidingMermaidSubgraphs(source)).toContain('subgraph subgraph_R["A group"]');
    expect(namespaceCollidingMermaidSubgraphs(source)).toContain('subgraph subgraph_S["Another group"]');
    expect(namespaceCollidingMermaidSubgraphs(source)).toContain('A --> R["A node"]');
  });

  it("leaves distinct identifiers unchanged", () => {
    const source = "flowchart TD\nsubgraph phase\n  A[Start]\nend\nA --> B[End]";
    expect(namespaceCollidingMermaidSubgraphs(source)).toBe(source);
  });
});

describe("Mermaid flowchart entry markers", () => {
  it("adds a conventional start marker linked to the first declared node", () => {
    const source = "flowchart TD\nsubgraph phase\n  A[Initial control]\nend\nA --> B[Result]";
    const result = addFlowchartStartMarker(source);

    expect(result).toContain("ROLLA_START((●))");
    expect(result).toContain("ROLLA_START --> A");
    expect(result).toContain("style ROLLA_START fill:#d6ff62");
  });

  it("does not add a second marker", () => {
    const source = "flowchart TD\nROLLA_START((●))\nROLLA_START --> A\nA[Initial control]";
    expect(addFlowchartStartMarker(source)).toBe(source);
  });
});
