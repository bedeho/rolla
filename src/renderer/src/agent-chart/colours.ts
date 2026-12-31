// The chart's colours, on screen and on paper. What you do is green and what they do is red; actions and
// lines are muted, so that the positions stand out. On screen the boxes are dark on a pale ground, so what
// is drawn on the ground itself has colours of its own: `ink` for words, `mark` for the outline of a box
// that is a start, won, picked or pointed at, and the `-lit` ones for the lines from a box pointed at.
export type Palette = "screen" | "print";

export const COLOURS = {
  screen: {
    ground: "#dbe3d6", ink: "#1b211a", mark: "#7c9f1a", card: "#121712", edge: "#5d6b5b", text: "#eff1ed", soft: "#b9c3b5", accent: "#d6ff62", "accent-text": "#d6ff62", band: "#0b0e0b",
    action: "#1c231d", "action-edge": "#3b473d", "action-text": "#c3cbc0", rule: "#2e382f",
    junction: "#ffffff", "junction-text": "#111512", frame: "#6c7a6b", many: "#6c7a6b",
    you: "#2fc46b", they: "#ff5650", "on-title": "#111512", "you-line": "#2f7d50", "they-line": "#b8403a", "you-lit": "#0b7a37", "they-lit": "#c9201a",
  },
  print: {
    ground: "#ffffff", ink: "#111512", mark: "#5f7d12", card: "#ffffff", edge: "#5d6b5b", text: "#1b211a", soft: "#51604e", accent: "#5f7d12", "accent-text": "#4c650c", band: "#e6ebe2",
    action: "#f6f8f4", "action-edge": "#b9c3b5", "action-text": "#2b3328", rule: "#d5dccf",
    junction: "#e3e9dd", "junction-text": "#111512", frame: "#8ea08d", many: "#7c8a7b",
    you: "#12803f", they: "#c0211c", "on-title": "#ffffff", "you-line": "#3f8a5e", "they-line": "#b85a55", "you-lit": "#12803f", "they-lit": "#c0211c",
  },
} as const;

/** `color` is for a key in a dark box, `onGround` for one drawn on the ground. */
export const KEY = (palette: Palette) => [
  { words: "What you do", color: COLOURS[palette].you, onGround: COLOURS[palette]["you-lit"], dashes: null },
  { words: "What they do", color: COLOURS[palette].they, onGround: COLOURS[palette]["they-lit"], dashes: null },
];
/** What the printouts are drawn with (print/), which set each colour where they use it. */
export const INK = { ...COLOURS.print, lime: "#d6ff62" };

const variables = (palette: Palette) => Object.entries(COLOURS[palette]).map(([name, value]) => `--${name}:${value}`).join(";");

/** The drawing carries its own styles, so it looks the same on screen, in a picture and in a PDF. */
export const sceneStyle = (palette: Palette): string => `
.ac{${variables(palette)};font-family:Manrope,system-ui,sans-serif}
.ac text{fill:var(--text)}
.ac .card{fill:var(--card);stroke:var(--edge);stroke-width:2}
.ac .edge{fill:none}
.ac :is(.start,.won) .card{stroke:var(--mark)}.ac .lost .card{stroke:var(--they)}
.ac .foot{fill:var(--accent-text)}.ac .lost .foot{fill:var(--they)}.ac .ways,.ac .note{fill:var(--soft)}
.ac .band{fill:var(--band)}
.ac .junction .card{fill:var(--junction);stroke:none}.ac .junction text{fill:var(--junction-text)}.ac .junction .ring{fill:none;stroke:var(--ink);stroke-width:5;opacity:.16}
.ac .frame rect{fill:var(--ink);fill-opacity:.04;stroke:var(--frame);stroke-width:1.5;stroke-dasharray:6 5}
.ac .frame .tab rect{fill:var(--ground);fill-opacity:1;stroke-dasharray:none}.ac .frame text{fill:var(--ink)}
.ac .action .card{fill:var(--action);stroke:var(--action-edge);stroke-width:1}.ac .action text{fill:var(--action-text)}
.ac .action .rule{stroke:var(--rule)}.ac .action .who.you{fill:var(--you)}.ac .action .who.they{fill:var(--they)}.ac .action .who.calm{fill:var(--soft)}
.ac .default{--by:var(--you)}.ac .default.they{--by:var(--they)}
.ac .action.default .card{stroke:var(--by);stroke-width:2}.ac .default .title{fill:var(--by)}.ac .action.default .titled{fill:var(--on-title)}
.ac .play path{fill:var(--accent)}
.ac .line{fill:none;stroke-width:calc(1.5px*var(--thick,1))}.ac .you .line{stroke:var(--you-line)}.ac .they .line{stroke:var(--they-line)}.ac .many .line{stroke:var(--many)}
.ac .head{stroke:var(--ground);stroke-width:1;paint-order:stroke;transform:scale(var(--thick,1))}.ac .head.along{transform:scale(calc(var(--thick,1)*.5))}.ac .you .head{fill:var(--you-line)}.ac .they .head{fill:var(--they-line)}.ac .many .head{fill:var(--many)}
.ac .you .pill{fill:var(--you-line)}.ac .they .pill{fill:var(--they-line)}.ac .many .pill{fill:var(--many)}.ac .action.default .pill{fill:var(--by);stroke:var(--text);stroke-width:4}
.ac .veil{fill:#121712;fill-opacity:.8}.ac .veiled{fill:#eff1ed}
.ac .flow,.ac .far,.ac .head.on-far{display:none}
`;
