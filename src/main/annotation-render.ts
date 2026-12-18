import { BrowserWindow, type NativeImage } from 'electron'
import { jpegSize, stillAnnotationSvg, type StillAnnotation } from '../shared/still-annotations'

const PAINT_TIMEOUT_MS = 8_000

/**
 * Draw annotation marks onto a frame with the same SVG the chat shows, in a
 * hidden offscreen window, so the analyst can see where its marks landed.
 *
 * An offscreen window delivers its pixels through paint events. capturePage
 * fails on it ("UnknownVizError") whenever no ordinary window is open, so
 * this waits for the first paint after the page has loaded instead.
 */
export async function renderAnnotatedFrame(jpeg: Buffer, annotations: StillAnnotation[]): Promise<Buffer | null> {
  const size = jpegSize(jpeg)
  if (!size) return null
  const svg = stillAnnotationSvg(annotations, size.width, size.height)
  if (!svg) return null
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>html,body{margin:0;width:${size.width}px;height:${size.height}px;overflow:hidden;background:#000}img,svg{position:absolute;inset:0;width:100%;height:100%}</style></head><body><img src="data:image/jpeg;base64,${jpeg.toString('base64')}">${svg}</body></html>`
  const window = new BrowserWindow({
    show: false, width: size.width, height: size.height, useContentSize: true, frame: false,
    webPreferences: { offscreen: true, sandbox: true, javascript: false, partition: 'rolla-annotation-render' },
  })
  let timer: NodeJS.Timeout | undefined
  try {
    let loaded = false
    const painted = new Promise<NativeImage | null>(resolve => {
      timer = setTimeout(() => resolve(null), PAINT_TIMEOUT_MS)
      window.webContents.on('paint', (_event, _dirty, image) => {
        // Frames painted before the page finished loading can miss the image.
        if (loaded && !image.isEmpty()) resolve(image)
      })
    })
    window.webContents.setZoomFactor(1)
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    loaded = true
    window.webContents.invalidate()
    const image = await painted
    if (!image) return null
    const scaled = image.getSize().width === size.width ? image : image.resize({ width: size.width, height: size.height, quality: 'best' })
    return scaled.toJPEG(88)
  } finally {
    clearTimeout(timer)
    if (!window.isDestroyed()) window.destroy()
  }
}
