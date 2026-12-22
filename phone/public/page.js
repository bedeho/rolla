// The page behind Rolla's QR code, for a phone that scans it with its own camera: opens the Rolla app
// with the code, or says where to get the app. The code is in the address's fragment, which never
// reaches a server (src/shared/phone-pairing.ts).
const show = (id, href) => { const link = document.getElementById(id); link.href = href; link.hidden = false }
const agent = navigator.userAgent
const ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)
const android = /Android/.test(agent)
const { hash } = location

if (/^#pair=[^&]+$/.test(hash) && (ios || android)) {
  document.getElementById('text').textContent = 'Have the app? Open it to pair this phone. If not, get it first, then scan the code again.'
  show('open', `rolla://pair?server=${encodeURIComponent(location.origin)}${hash}`)
} else if (/^#[kd]=/.test(hash)) {
  document.getElementById('text').textContent = 'Rolla is an app now, and no longer plays in the browser. Get the app, then scan the code in Rolla on your computer once.'
}

fetch('/status').then(answer => answer.json()).then(({ app }) => {
  // Each phone its own store. On a computer, both.
  if (app.ios && !android) show('ios', app.ios)
  if (app.android && !ios) show('android', app.android)
  document.getElementById('soon').hidden = Boolean((app.ios && !android) || (app.android && !ios))
}).catch(() => undefined)

// Another code opened in the same tab changes only the fragment, which doesn't load the page again.
addEventListener('hashchange', () => location.reload())
