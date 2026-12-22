// How to put the phone page on the Home Screen, for the browser it is open in. No browser lets a page
// do it by itself: some Android browsers offer an install prompt (app.ts shows it when there is one),
// and everywhere else the person does it from the browser's menu, which is somewhere else in each.

/** Pictures of the buttons to look for: people's phones are in many languages, the pictures are not. */
export type GuideIcon = 'lines' | 'dots' | 'dots-vertical' | 'share' | 'chevron' | 'add'
export interface GuideStep { icon: GuideIcon | null; /** `**…**` marks a button's name. */ text: string }
export interface HomeScreenGuide {
  browser: string
  /** False in a page opened inside another app, which can't add one: the steps then lead to a real browser. */
  canAdd: boolean
  steps: GuideStep[]
  /** What to try when the button isn't there. */
  hint: string | null
}

const step = (icon: GuideIcon | null, text: string): GuideStep => ({ icon, text })
const ADD = step('add', 'Tap **Add to Home Screen**, then **Add**.')
const EDIT_ACTIONS = "Not in the list? Scroll to the end, tap **Edit Actions** and add it."

/** The steps for this browser, or null on a computer. `touchPoints` tells an iPad from the Mac it says it is. */
export function homeScreenGuide(userAgent: string, touchPoints: number): HomeScreenGuide | null {
  const has = (pattern: RegExp) => pattern.test(userAgent)
  if (has(/iPhone|iPod|iPad/) || (has(/Macintosh/) && touchPoints > 1)) return appleGuide(userAgent, !has(/iPhone|iPod/))
  if (has(/Android/)) return androidGuide(userAgent)
  return null
}

function appleGuide(userAgent: string, pad: boolean): HomeScreenGuide {
  const has = (pattern: RegExp) => pattern.test(userAgent)
  const other = (browser: string, first: GuideStep[]): HomeScreenGuide =>
    ({ browser, canAdd: true, steps: [...first, ADD], hint: `${EDIT_ACTIONS} Or open this page in Safari.` })
  if (has(/CriOS\//)) return other('Chrome', [step('share', 'Tap **Share**, in the address bar.')])
  if (has(/FxiOS\//)) return other('Firefox', [step(null, "Open Firefox's menu."), step('share', 'Tap **Share**.')])
  if (has(/EdgiOS\//)) return other('Edge', [step('lines', "Open Edge's menu."), step('share', 'Tap **Share**.')])
  if (has(/FBAN|FBAV|Instagram|Line\/|GSA\//) || !has(/Safari\//)) {
    return {
      browser: 'this app', canAdd: false, hint: null,
      steps: [step(null, "Open your phone's **Camera** and scan the code in Rolla on your computer again."), step(null, 'When the page opens in your browser, look here again.')],
    }
  }
  if (has(/OPT\/|OPiOS|DuckDuckGo|Ddg\/|Brave|YaBrowser/)) return other('your browser', [step('share', "Find **Share**, in the address bar or the browser's menu.")])
  // Safari's own version: since iOS 26 the system version in the address it gives stands still.
  const version = Number(/Version\/(\d+)/.exec(userAgent)?.[1] ?? 0)
  const open = pad || version < 26
    ? [step('share', pad ? "Tap **Share**, at the top of Safari. If it isn't there, it is in the menu by the address." : 'Tap **Share**, at the bottom of Safari.')]
    : [version === 26 ? step('dots', 'Tap the three dots, right of the address.') : step('lines', 'Tap the three lines, left of the address.'), step('share', 'Tap **Share**.')]
  return {
    browser: 'Safari', canAdd: true, hint: EDIT_ACTIONS,
    steps: [...open, ...(version >= 26 ? [step('chevron', 'Tap **View More**.')] : []), ADD],
  }
}

function androidGuide(userAgent: string): HomeScreenGuide {
  const has = (pattern: RegExp) => pattern.test(userAgent)
  const menu = (browser: string, steps: GuideStep[]): HomeScreenGuide => ({ browser, canAdd: true, steps, hint: 'Not in the menu? Open this page in Chrome instead.' })
  if (has(/; wv\)|FBAN|FBAV|Instagram|Line\//)) {
    return {
      browser: 'this app', canAdd: false, hint: null,
      steps: [step('dots-vertical', 'Open the menu and choose to open the page in your browser.'), step(null, 'When it opens there, look here again.')],
    }
  }
  if (has(/SamsungBrowser\//)) return menu('Samsung Internet', [step('lines', 'Tap the menu, at the bottom right.'), step('add', 'Tap **Add page to** or **Add to**, then **Home screen**.')])
  if (has(/Firefox\//)) return menu('Firefox', [step('dots-vertical', 'Tap the menu, by the address.'), step('add', 'Tap **Add to Home screen**. It may be under **More**.')])
  if (has(/EdgA\//)) return menu('Edge', [step('lines', 'Tap the menu, at the bottom.'), step('add', 'Tap **Add to phone** or **Add to Home screen**.')])
  if (has(/OPR\/|DuckDuckGo|YaBrowser/)) return menu('your browser', [step('dots-vertical', "Open the browser's menu."), step('add', 'Tap **Add to Home screen**, or **Install app**.')])
  return { ...menu('Chrome', [step('dots-vertical', 'Tap the three dots, by the address.'), step('add', 'Tap **Add to Home screen** or **Install app**, then **Install**.')]), hint: null }
}
