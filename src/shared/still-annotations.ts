import { z } from 'zod'

// Marks the analyst draws over a real still from an instructional. Positions
// are fractions of the frame (0 = left/top, 1 = right/bottom), so the same
// marks fit the model's analysis frame, the cached chat preview and any other
// rendition of that moment, whatever their pixel size.

export const STILL_ANNOTATION_ACTORS = ['you', 'opponent'] as const
export type StillAnnotationActor = (typeof STILL_ANNOTATION_ACTORS)[number]

export const MAX_STILL_ANNOTATIONS = 8
const LABEL_MAX = 40

const fraction = z.number().min(0).max(1)
const point = z.object({ x: fraction, y: fraction })
const actor = z.enum(STILL_ANNOTATION_ACTORS).nullable().optional()
  .describe('you = the athlete performing the technique being taught (blue); opponent = their partner (orange); null for a neutral mark.')
const label = z.string().trim().min(1).max(LABEL_MAX).nullable().optional()

export const stillAnnotationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('arrow'), from: point, to: point, label, actor,
    motion: z.boolean().nullable().optional().describe('true draws a dashed arrow for a direction of movement; otherwise it points at a detail.'),
  }).describe('Arrow whose head sits on the detail at "to". A label sits at the tail.'),
  z.object({
    type: z.literal('circle'), center: point, radius: z.number().min(0.01).max(0.5).describe('Fraction of the frame width.'), label, actor,
  }).describe('Ring around a grip, contact point or body part.'),
  z.object({
    type: z.literal('box'), x: fraction, y: fraction, width: z.number().min(0.01).max(1), height: z.number().min(0.01).max(1), label, actor,
  }).describe('Rectangle from its top-left corner, for a larger region such as a whole limb or a gap.'),
  z.object({
    type: z.literal('label'), at: point, text: z.string().trim().min(1).max(LABEL_MAX), actor,
  }).describe('Text centred on a point, with no other mark.'),
])
export type StillAnnotation = z.infer<typeof stillAnnotationSchema>

export const stillAnnotationsSchema = z.array(stillAnnotationSchema).min(1).max(MAX_STILL_ANNOTATIONS)

const COLORS: Record<StillAnnotationActor | 'neutral', string> = { you: '#4DB8FF', opponent: '#FF9A4D', neutral: '#D6FF62' }
const HALO = '#050905'

const escapeXml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const n = (value: number) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : 0)

/**
 * The marks as a complete SVG sized to a width × height frame. Pass the same
 * fit as the image under it ("contain" or "cover") so the marks line up with
 * it. Stored citations are re-checked here, so a malformed record draws
 * nothing instead of breaking the message.
 */
export function stillAnnotationSvg(
  input: unknown,
  width: number,
  height: number,
  fit: 'contain' | 'cover' = 'contain',
): string {
  const parsed = stillAnnotationsSchema.safeParse(input)
  if (!parsed.success || !(width > 0) || !(height > 0)) return ''
  const s = Math.max(width, height) / 640
  const stroke = 4 * s
  const font = 17 * s
  const px = (p: { x: number; y: number }) => ({ x: p.x * width, y: p.y * height })
  const shapes: string[] = []
  const texts: string[] = []
  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = []

  const text = (value: string, x: number, y: number, align: 'start' | 'middle' | 'end', color: string) => {
    // Estimate the text width, then keep the whole label inside the frame.
    const estimated = value.length * font * 0.58
    const left = align === 'start' ? x : align === 'end' ? x - estimated : x - estimated / 2
    const clampedLeft = clamp(left, 6 * s, Math.max(6 * s, width - 6 * s - estimated))
    // Marks drawn close together would stack their labels on top of each
    // other. Move a colliding label up first, away from the mark it sits above.
    const step = font * 1.25
    const fits = (top: number) => !placed.some(box => clampedLeft < box.right && clampedLeft + estimated > box.left && top < box.bottom && top + step > box.top)
    const preferred = clamp(y, font + 4 * s, height - 6 * s)
    const baseline = [0, -1, -2, -3, 1, 2, 3]
      .map(k => preferred + k * step)
      .find(b => b >= font + 4 * s && b <= height - 6 * s && fits(b - font)) ?? preferred
    placed.push({ left: clampedLeft, right: clampedLeft + estimated, top: baseline - font, bottom: baseline - font + step })
    texts.push(`<text x="${n(clampedLeft)}" y="${n(baseline)}" fill="${color}" stroke="${HALO}" stroke-width="${n(5 * s)}" stroke-linejoin="round" paint-order="stroke" font-family="Manrope, system-ui, sans-serif" font-weight="800" font-size="${n(font)}">${escapeXml(value)}</text>`)
  }
  // Each shape is drawn twice, a dark halo under the colour, so it stays
  // visible on both light mats and dark gis.
  const twice = (element: (color: string, width: number) => string, color: string) => {
    shapes.push(element(HALO, stroke + 4 * s), element(color, stroke))
  }

  for (const mark of parsed.data) {
    const color = COLORS[mark.actor ?? 'neutral']
    if (mark.type === 'arrow') {
      const from = px(mark.from)
      const to = px(mark.to)
      const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
      const ux = (to.x - from.x) / length
      const uy = (to.y - from.y) / length
      const head = Math.min(18 * s, length * 0.6)
      const base = { x: to.x - ux * head, y: to.y - uy * head }
      const wing = head * 0.55
      const points = `${n(to.x)},${n(to.y)} ${n(base.x - uy * wing)},${n(base.y + ux * wing)} ${n(base.x + uy * wing)},${n(base.y - ux * wing)}`
      const dash = mark.motion ? ` stroke-dasharray="${n(11 * s)} ${n(8 * s)}"` : ''
      twice((c, w) => `<line x1="${n(from.x)}" y1="${n(from.y)}" x2="${n(base.x)}" y2="${n(base.y)}" stroke="${c}" stroke-width="${n(w)}" stroke-linecap="round"${dash}/>`, color)
      twice((c, w) => `<polygon points="${points}" fill="${c}" stroke="${c}" stroke-width="${n(w - stroke + s)}" stroke-linejoin="round"/>`, color)
      if (mark.label) text(mark.label, from.x - ux * 8 * s, from.y - uy * 8 * s + font * 0.35, ux >= 0 ? 'end' : 'start', color)
    } else if (mark.type === 'circle') {
      // A ring around a detail at the edge of the frame would be cut off by
      // it. Keep the whole ring, halo included, inside: shift it inward,
      // which still encloses the point it was centred on, and shrink it only
      // when it is larger than the frame.
      const margin = (stroke + 4 * s) / 2
      const r = Math.min(mark.radius * width, width / 2 - margin, height / 2 - margin)
      const wanted = px(mark.center)
      const center = { x: clamp(wanted.x, r + margin, width - r - margin), y: clamp(wanted.y, r + margin, height - r - margin) }
      twice((c, w) => `<circle cx="${n(center.x)}" cy="${n(center.y)}" r="${n(r)}" fill="none" stroke="${c}" stroke-width="${n(w)}"/>`, color)
      if (mark.label) {
        const above = center.y - r - 8 * s
        text(mark.label, center.x, above - font > 0 ? above : center.y + r + font + 6 * s, 'middle', color)
      }
    } else if (mark.type === 'box') {
      const x = mark.x * width
      const y = mark.y * height
      const w = Math.min(mark.width, 1 - mark.x) * width
      const h = Math.min(mark.height, 1 - mark.y) * height
      twice((c, sw) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(4 * s)}" fill="none" stroke="${c}" stroke-width="${n(sw)}"/>`, color)
      if (mark.label) text(mark.label, x, y - 8 * s - font > 0 ? y - 8 * s : y + font + 6 * s, 'start', color)
    } else {
      const at = px(mark.at)
      text(mark.text, at.x, at.y + font * 0.35, 'middle', color)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" preserveAspectRatio="xMidYMid ${fit === 'cover' ? 'slice' : 'meet'}" aria-hidden="true">${shapes.join('')}${texts.join('')}</svg>`
}

/** Pixel size of a baseline or progressive JPEG, read from its frame header. */
export function jpegSize(jpeg: Uint8Array): { width: number; height: number } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < jpeg.length) {
    if (jpeg[offset] !== 0xff) { offset++; continue }
    const marker = jpeg[offset + 1]
    // Standalone markers carry no length field.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { offset += 2; continue }
    const length = (jpeg[offset + 2] << 8) | jpeg[offset + 3]
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = (jpeg[offset + 5] << 8) | jpeg[offset + 6]
      const width = (jpeg[offset + 7] << 8) | jpeg[offset + 8]
      return width && height ? { width, height } : null
    }
    offset += 2 + length
  }
  return null
}
