// How the words in a chart are broken into lines. A box is made to fit them before it is drawn, so
// they are measured in the font they are drawn in (load it first: fontsReady).

export interface Font { size: number; weight: number; line: number }
const FAMILY = "Manrope, system-ui, sans-serif";

let pen: CanvasRenderingContext2D | null | undefined;
export function widthOf(text: string, { size, weight }: Font): number {
  if (pen === undefined) pen = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  // Without a canvas, as in tests: a little wider than most text is.
  if (!pen) return text.length * size * 0.56;
  pen.font = `${weight} ${size}px ${FAMILY}`;
  return pen.measureText(text).width;
}

export async function fontsReady(): Promise<void> {
  await Promise.all([500, 600, 700, 800].map((weight) => document.fonts.load(`${weight} 16px Manrope`))).catch(() => undefined);
}

export function wrap(text: string, width: number, font: Font): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && widthOf(longer, font) > width) { lines.push(line); line = word; }
    else line = longer;
  }
  return line ? [...lines, line] : lines;
}

/** The largest of these fonts the text fits a box in; the smallest cuts it short. */
export function wrapInto(text: string, width: number, height: number, fonts: Font[]): { lines: string[]; font: Font } {
  for (const font of fonts) {
    const lines = wrap(text, width, font);
    if (lines.length * font.line <= height && lines.every((line) => widthOf(line, font) <= width)) return { lines, font };
  }
  const font = fonts[fonts.length - 1];
  const lines = wrap(text, width, font);
  const most = Math.max(1, Math.floor(height / font.line));
  return { lines: lines.length > most ? [...lines.slice(0, most - 1), `${lines[most - 1]}…`] : lines, font };
}
