#!/usr/bin/env node
// Makes the website's privacy policy, https://rolla.one/privacy, from docs/PRIVACY.md (npm run site).
// That file stays the only place the policy is written.
import { readFileSync, writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const file = path => new URL(`../${path}`, import.meta.url)
// The file's own title is for people browsing the repository. The stores want the page to say what it is.
const policy = readFileSync(file('docs/PRIVACY.md'), 'utf8').replace(/^# .*\n/, '')
if (/\]\((?!https:\/\/)/.test(policy)) throw new Error('docs/PRIVACY.md has a link that only works in the repository. Use its full address.')
const text = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, policy))

writeFileSync(file('site/privacy.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Rolla privacy policy</title>
  <meta name="description" content="What the Rolla apps for computers and phones keep, what they send, and to whom.">
  <meta name="theme-color" content="#111512">
  <link rel="icon" href="/assets/brand/rolla-app-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="nav">
    <div class="wrap nav-inner">
      <a class="nav-logo" href="/" aria-label="Rolla home">
        <img src="/assets/brand/rolla-lockup-dark.svg" alt="Rolla" width="96" height="32">
      </a>
    </div>
  </header>
  <main id="main" class="wrap policy">
    <h1>Rolla privacy policy</h1>
    <p>For Rolla on Mac, Windows and Linux, and the Rolla app for iPhone and Android.</p>
    ${text.replaceAll('<table>', '<div class="policy-table"><table>').replaceAll('</table>', '</table></div>')}
  </main>
</body>
</html>
`)
console.log('Wrote site/privacy.html')
