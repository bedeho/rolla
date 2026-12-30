import { describe, expect, it } from "vitest";
import { addFlowchartStartMarker, capsuleDecisions, namespaceCollidingMermaidSubgraphs, splitActorTransitionLabels } from "../src/site/drawing/mermaid";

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

describe("Mermaid transition labels", () => {
  it("puts who moves on a line of its own, above what happens", () => {
    const source = 'flowchart TD\n  A -->|"Opponent: turns away"| B\n  A -->|you: insert the knee| C';
    const result = splitActorTransitionLabels(source);

    expect(result).toContain('A -->|"Opponent WW<br/>Turns away"| B');
    expect(result).toContain('A -->|"You WW<br/>Insert the knee"| C');
  });

  it("leaves a label without an actor, and a state's own words, as they are", () => {
    const source = 'flowchart TD\n  A["You: on top CITATION_E1"] -->|"if space remains"| B';
    expect(splitActorTransitionLabels(source)).toBe(source);
  });
});

describe("Mermaid decisions", () => {
  it("draws a decision as a capsule owned by whoever moves on every arrow out of it", () => {
    const source = [
      "flowchart TD",
      '  S["Start"] --> R{"Opponent response"}',
      '  R -->|"Opponent: stays square"| P["Pass"]',
      '  R -->|"Opponent: turns away"| B["Back"]',
      '  P --> O{Your options}',
      '  O -->|"You: finish"| F["Mount"]',
      '  O -->|"Result: reset"| S',
    ].join("\n");
    const result = capsuleDecisions(source);

    expect(result).toContain('R(["Opponent response"])');
    expect(result).toContain('O(["Your options"])');
    expect(result).toContain("class R rollaJunctionOpponent");
    expect(result).toContain("class O rollaJunctionOpen");
    expect(result).not.toContain("{");
  });

  it("does not give a decision to one side when an arrow out of it names nobody", () => {
    const result = capsuleDecisions('flowchart TD\n  W{"Next"} -->|"You: hooks in"| K["Back"]\n  W --> F["Mount"]');
    expect(result).toContain("class W rollaJunctionOpen");
  });

  it("leaves a diagram without decisions, and a hexagon, unchanged", () => {
    const source = 'flowchart TD\n  A["Start"] --> B{{"Prepare"}}';
    expect(capsuleDecisions(source)).toBe(source);
  });
});
