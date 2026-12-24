// Rolla's icon among the system's own, beside the clock, on Windows and Linux. Closing the window only hides
// it, so this is how to get it back and, on Windows, where the window has no menu bar, how to quit. macOS
// has the Dock and the menu bar for both. A Linux desktop without such icons still has File > Quit, and
// opening Rolla again brings the window back.
import { Menu, nativeImage, Tray, type NativeImage } from 'electron'
import { APP_NAME } from '../shared/app-config'

const SIZE = 16
/** The display scales Windows and Linux offer most; without these the icon would be blurred on them. */
const SCALES = [1, 1.25, 1.5, 2, 3]

/** The app icon at the size of a tray icon. */
export function trayImage(iconPath: string | undefined): NativeImage {
  const image = nativeImage.createEmpty()
  const icon = iconPath ? nativeImage.createFromPath(iconPath) : image
  if (icon.isEmpty()) return image
  for (const scaleFactor of SCALES) {
    const pixels = Math.round(SIZE * scaleFactor)
    image.addRepresentation({ scaleFactor, buffer: icon.resize({ width: pixels, height: pixels, quality: 'best' }).toPNG() })
  }
  return image
}

// An icon nothing refers to disappears.
let tray: Tray | null = null

export function addTray(iconPath: string | undefined, actions: { open: () => void; quit: () => void }): void {
  tray = new Tray(trayImage(iconPath))
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(Menu.buildFromTemplate([{ label: `Open ${APP_NAME}`, click: actions.open }, { type: 'separator' }, { label: `Quit ${APP_NAME}`, click: actions.quit }]))
  tray.on('click', actions.open)
}
