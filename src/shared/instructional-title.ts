// Library titles come from file and folder names, so they carry release noise
// ("[8] Gi (1080p)") and put the instructor in different places
// ("Gordon Ryan - Mount", "Game Theory by Tainan Dalpra"). Cards show a clean
// title and the instructor on their own line.

export interface DisplayTitle {
  title: string;
  instructor: string | null;
}

// Words that mark a brand or series rather than a person.
const NOT_A_NAME =
  /\b(bjj|jiu|jitsu|jiujitsu|demand|series|bullyproof|submeta|wave|fanatics|weekly|seminar|university|master|move|style|system|guard|the|online|program|essentials|belt|masterclass)\b/i;

const NOISE = [
  /\[\d+\](?:\s*Gi\b)?/g, // episode count, "[8] Gi"
  /\(\d+\)(?:\s*Gi\b)?/g, // episode count, "(3) Gi"
  /\((?:JiuJitsuX)\)/gi, // publisher tag
  /\s(?:WEB-?DL|[xh]\.?26[45])\b.*$/i, // release group tail, "WEB-DL H264 ZED"
  /\sMP4$/i,
  /\(?\b\d{3,4}p\b(?:\s*aac)?\)?/gi, // resolution, "(1080p aac)"
  /\b\d+h\d+m\b/gi, // runtime, "2h38m"
  /-\d+DOLLARS$/i, // release tag
];

function clean(raw: string): string {
  let text = raw.trim();
  // "Kendall.Cross.-.Dynamic.Wrestling" uses dots as spaces.
  if (!/\s/.test(text) && /[._]/.test(text)) text = text.replace(/[._]+/g, " ");
  text = text.replace(/：/g, ":");
  for (const pattern of NOISE) text = text.replace(pattern, " ");
  text = text
    .replace(/\s*[;_]\s+/g, ": ") // "Part 5_ Feeding Sleeves", "Part 1; Outside"
    .replace(/\s+/g, " ")
    .replace(/^\s*[-–:]\s*|\s*[-–:]\s*$/g, "")
    .trim();
  return text;
}

function personName(text: string, minWords = 2): string | null {
  const name = text.trim();
  const words = name.split(/\s+/);
  if (words.length < minWords || words.length > 6 || NOT_A_NAME.test(name)) return null;
  // Every word is capitalised, joined by "and" / "&" for pairs.
  const ok = words.every(
    (word) => /^(and|&)$/i.test(word) || /^[A-ZÀ-Þ][\p{L}'’.-]*$/u.test(word),
  );
  return ok ? name : null;
}

export function displayTitle(raw: string): DisplayTitle {
  const text = clean(raw);
  const byMatch = /^(.+?)\s+by\s+(.+)$/i.exec(text);
  if (byMatch) {
    const instructor = personName(byMatch[2], 1);
    if (instructor) return { title: byMatch[1].replace(/\s*-\s*$/, ""), instructor };
  }
  const dash = /^(.+?)\s+[-–]\s+(.+)$/.exec(text);
  if (dash) {
    const instructor = personName(dash[1]);
    if (instructor) return { title: dash[2], instructor };
  }
  return { title: text || raw.trim(), instructor: null };
}
