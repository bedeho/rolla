// The fonts a chart's labels are measured in, for the page its PDF is printed from. Without them the
// words are set in another font, run wider than their cards and wrap behind what is under them.
import manrope500 from '@fontsource/manrope/files/manrope-latin-500-normal.woff2?inline'
import manrope600 from '@fontsource/manrope/files/manrope-latin-600-normal.woff2?inline'
import manrope700 from '@fontsource/manrope/files/manrope-latin-700-normal.woff2?inline'
import manrope800 from '@fontsource/manrope/files/manrope-latin-800-normal.woff2?inline'
import mono400 from '@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2?inline'
import mono500 from '@fontsource/dm-mono/files/dm-mono-latin-500-normal.woff2?inline'

const face = (family: string, weight: number, url: string): string => `@font-face{font-family:"${family}";font-weight:${weight};src:url(${url}) format("woff2")}`

export const PDF_FONTS = [face('Manrope', 500, manrope500), face('Manrope', 600, manrope600), face('Manrope', 700, manrope700), face('Manrope', 800, manrope800), face('DM Mono', 400, mono400), face('DM Mono', 500, mono500)].join('\n')
