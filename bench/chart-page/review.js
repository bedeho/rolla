// The chart review page. charts.json and the drawings beside it come from `npm run bench -- charts
// page`; the reader's verdicts and comments live in the page's own database, where Claude reads them:
//   comments/<id>             { chart, version, view, box, text, at, reply? }
//   verdicts/<chart>--<version>  { chart, version, value: good | work | none, at }
{
  const $ = id => document.getElementById(id)
  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node }
  const day = at => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const WHOLE = 'the whole chart'
  const state = { charts: [], chart: null, version: null, view: null, compare: false, box: null, comments: [], verdicts: {}, db: null }
  const drawings = new Map()

  const newest = chart => chart.versions[chart.versions.length - 1]
  const verdictOf = (chart, version) => state.verdicts[`${chart.id}--${version.key}`]
  const name = chart => chart.area || chart.instructional
  const load = file => { if (!drawings.has(file)) drawings.set(file, fetch(file).then(reply => { if (!reply.ok) throw new Error('missing'); return reply.text() })); return drawings.get(file) }

  function drawList() {
    const done = state.charts.filter(chart => verdictOf(chart, newest(chart))).length
    $('progress').textContent = `${done} of ${state.charts.length} charts have your verdict on their latest version`
    $('list').replaceChildren(...state.charts.map(chart => {
      const comments = state.comments.filter(item => item.chart === chart.id).length
      const label = el('strong', { textContent: chart.instructional })
      const verdict = verdictOf(chart, newest(chart)); if (verdict) label.dataset.state = verdict.value
      const bits = [chart.area, chart.versions.length > 1 && `${chart.versions.length} versions`, comments && `${comments} comment${comments > 1 ? 's' : ''}`].filter(Boolean)
      const button = el('button', { type: 'button', onclick: () => open(chart) }, label, el('small', { textContent: bits.join(' · ') || day(newest(chart).at) }))
      button.setAttribute('aria-current', chart === state.chart)
      return button
    }))
  }

  function pick(node, root) {
    for (const other of $('canvases').querySelectorAll('.picked')) other.classList.remove('picked')
    state.box = null
    if (node && root) { node.classList.add('picked'); state.box = (node.querySelector('.nodeLabel') || node).textContent.replace(/\s+/g, ' ').trim().slice(0, 160) || null }
    $('about').textContent = state.box ? `“${state.box}”` : WHOLE
    $('whole').hidden = !state.box
    const system = node?.hasAttribute('data-rolla-system') ? viewsOf(state.version).find(view => state.box?.startsWith(view)) : null
    $('inside').hidden = !system
    $('inside').onclick = () => { state.view = system; show() }
  }

  /** The views of a version's chart, as in the app: the whole, inside each system, and all of it open. */
  const viewsOf = version => [...new Set(version.drawings.flatMap(views => views.map(view => view.name)))]
  function drawViews() {
    const names = viewsOf(state.version)
    if (!names.includes(state.view)) state.view = names[0] ?? null
    $('views').hidden = names.length < 2
    $('views').replaceChildren(...names.map(name => { const button = el('button', { type: 'button', textContent: name, onclick: () => { state.view = name; show() } }); button.setAttribute('aria-pressed', name === state.view); return button }))
  }

  /** One chart on a surface that scrolls, drags and zooms. */
  function canvas(svgText, caption, words, commentable) {
    const holder = el('div'); holder.innerHTML = svgText
    const svg = holder.querySelector('svg'); const view = svg.viewBox.baseVal
    const surface = el('div', { className: 'canvas', tabIndex: 0 }, holder)
    surface.setAttribute('aria-label', 'Chart: scroll or drag to move around')
    let scale = 1
    // A chart shorter than its surface takes only the height it needs.
    const settle = () => { surface.style.height = ''; surface.style.height = `${Math.min(surface.offsetHeight, view.height * scale + 46)}px` }
    const zoom = next => {
      const x = (surface.scrollLeft + surface.clientWidth / 2) / scale; const y = (surface.scrollTop + surface.clientHeight / 2) / scale
      scale = Math.min(2.5, Math.max(.12, next))
      svg.setAttribute('width', view.width * scale); svg.setAttribute('height', view.height * scale); settle()
      surface.scrollTo(x * scale - surface.clientWidth / 2, y * scale - surface.clientHeight / 2)
    }
    const fit = () => { surface.style.height = ''; zoom(Math.min(1, (surface.clientWidth - 30) / view.width, (surface.clientHeight - 30) / view.height)) }
    const tool = (text, label, onclick) => { const button = el('button', { type: 'button', textContent: text, onclick }); button.setAttribute('aria-label', label); return button }
    let from = null; let moved = false
    surface.addEventListener('pointerdown', event => { moved = false; if (event.pointerType === 'mouse' && event.button === 0) from = { x: event.clientX, y: event.clientY, left: surface.scrollLeft, top: surface.scrollTop } })
    surface.addEventListener('pointermove', event => {
      if (!from) return
      if (!event.buttons) { from = null; return }
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) { moved = true; surface.classList.add('drag') }
      if (moved) surface.scrollTo(from.left - event.clientX + from.x, from.top - event.clientY + from.y)
    })
    for (const type of ['pointerup', 'pointerleave']) surface.addEventListener(type, () => { from = null; surface.classList.remove('drag') })
    surface.addEventListener('wheel', event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoom(scale * Math.exp(-event.deltaY / 300)) } }, { passive: false })
    const choose = target => { const node = target.closest?.('g.node'); if (commentable && node) pick(node.classList.contains('picked') ? null : node, svg) }
    surface.addEventListener('click', event => { if (!moved) choose(event.target) })
    surface.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('g.node')) { event.preventDefault(); choose(event.target) } })
    const figure = el('figure', {}, el('figcaption', {}, el('span', { textContent: caption }), el('div', { className: 'tools' }, tool('Fit', 'Show the whole chart', fit), tool('−', 'Zoom out', () => zoom(scale / 1.3)), tool('+', 'Zoom in', () => zoom(scale * 1.3)))), surface)
    if (words) figure.append(el('details', { className: 'words' }, el('summary', { textContent: 'What Rolla wrote around the chart' }), el('p', { textContent: words })))
    // Opens readable rather than complete when the whole chart would be too small to read.
    figure.start = () => { fit(); if (scale < .45) { scale = .45; svg.setAttribute('width', view.width * scale); svg.setAttribute('height', view.height * scale); settle(); surface.scrollTo((view.width * scale + 28 - surface.clientWidth) / 2, 0) } }
    return figure
  }

  let drawing = 0
  async function drawCanvases() {
    const mine = ++drawing; const { chart, version } = state
    const before = chart.versions[chart.versions.indexOf(version) - 1]
    const shown = state.compare && before ? [[version, true], [before, false]] : [[version, true]]
    const figures = []
    for (const [item, current] of shown) {
      const caption = `${shown.length > 1 ? (current ? 'This version: ' : 'Before: ') : ''}${item.label}, ${day(item.at)}${item.costUsd ? `, cost $${item.costUsd.toFixed(2)}` : ''}`
      if (!item.drawings.length) { figures.push(el('figure', {}, el('figcaption', { textContent: caption }), el('p', { className: 'note', textContent: item.error ? 'This chart could not be drawn.' : `Rolla drew no chart and answered:\n${item.words}` }))); continue }
      for (const [index, views] of item.drawings.entries()) {
        const { file } = views.find(view => view.name === state.view) ?? views[0]
        try { figures.push(canvas(await load(file), item.drawings.length > 1 ? `${caption} (chart ${index + 1} of ${item.drawings.length})` : caption, index ? '' : item.words, current)) } catch { figures.push(el('figure', {}, el('p', { className: 'note', textContent: 'This chart did not load. Reload the page to try again.' }))) }
      }
    }
    if (mine !== drawing) return
    $('canvases').classList.toggle('compared', shown.length > 1)
    $('canvases').replaceChildren(...figures)
    for (const figure of figures) figure.start?.()
  }

  function drawFeedback() {
    const { chart, version } = state; if (!chart) return
    const verdict = verdictOf(chart, version)?.value
    for (const button of document.querySelectorAll('[data-verdict]')) { button.setAttribute('aria-pressed', button.dataset.verdict === verdict); button.disabled = !state.db }
    document.querySelector('#form .primary').disabled = !state.db
    const mine = state.comments.filter(item => item.chart === chart.id).sort((a, b) => String(b.at).localeCompare(String(a.at)))
    $('comments').replaceChildren(...mine.map(item => {
      const on = chart.versions.find(entry => entry.key === item.version)
      const row = el('li', {}, el('small', { textContent: [item.box ? `About “${item.box}”` : 'About the whole chart', item.view && item.view !== 'Whole chart' && `in ${item.view}`, on && on !== version && `on the version from ${day(on.at)}`, day(item.at)].filter(Boolean).join(' · ') }), el('p', { textContent: item.text }))
      if (item.reply) row.append(el('p', { className: 'reply', textContent: item.reply }))
      row.append(el('button', { type: 'button', textContent: 'Delete', onclick: () => save(() => state.db.doc(`comments/${item.id}`).delete(), 'Comment deleted') }))
      return row
    }))
  }

  function drawMap() {
    const areas = state.version.map?.areas
    $('found').hidden = !areas
    if (!areas) return
    $('map').replaceChildren(...areas.map(area => el('section', {},
      el('h4', { textContent: area.name }), el('p', { textContent: `Starting position: ${area.anchor}` }),
      el('p', { textContent: area.entries.length ? `Ways in: ${area.entries.join('; ')}` : 'No ways in found.' }),
      el('ul', {}, ...area.options.map(option => el('li', { textContent: `${option.trigger} → ${option.result}` }))))))
  }

  function show() {
    const { chart, version } = state; const place = chart.versions.indexOf(version)
    $('main').hidden = false
    $('name').textContent = name(chart)
    $('why').textContent = [chart.area && chart.instructional, chart.noChart && 'Taught as sequences, so the right answer may be no chart at all.'].filter(Boolean).join('. ')
    $('version').replaceChildren(...chart.versions.map((item, index) => el('option', { value: item.key, textContent: `${index + 1}. ${item.label}, ${day(item.at)}${item === newest(chart) ? ' (latest)' : ''}` })).reverse())
    $('version').value = version.key
    $('compare').hidden = place < 1
    $('compare').setAttribute('aria-pressed', state.compare)
    drawViews(); pick(null); drawList(); drawFeedback(); drawMap(); void drawCanvases()
  }
  function open(chart, version = newest(chart)) { if (state.chart !== chart) state.view = null; state.chart = chart; state.version = version; $('status').textContent = ''; show(); $('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }

  async function save(write, done) {
    $('status').textContent = 'Saving…'
    try { await write(); $('status').textContent = done; return true } catch { $('status').textContent = 'That was not saved. Check your connection and try again.'; return false }
  }

  $('version').addEventListener('change', event => { state.version = state.chart.versions.find(item => item.key === event.target.value); show() })
  $('compare').addEventListener('click', () => { state.compare = !state.compare; show() })
  $('whole').addEventListener('click', () => pick(null))
  for (const button of document.querySelectorAll('[data-verdict]')) button.addEventListener('click', () => {
    const { chart, version } = state; const doc = state.db.doc(`verdicts/${chart.id}--${version.key}`); const value = button.dataset.verdict
    void (verdictOf(chart, version)?.value === value
      ? save(() => doc.delete(), 'Verdict removed')
      : save(() => doc.set({ chart: chart.id, version: version.key, value, at: new Date().toISOString() }), 'Verdict saved'))
  })
  $('form').addEventListener('submit', async event => {
    event.preventDefault()
    const text = $('comment').value.trim(); if (!text || !state.db) { $('comment').focus(); return }
    const button = document.querySelector('#form .primary'); button.disabled = true
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const saved = await save(() => state.db.doc(`comments/${id}`).set({ chart: state.chart.id, version: state.version.key, view: state.view, box: state.box, text, at: new Date().toISOString() }), 'Comment saved')
    button.disabled = false
    if (saved) { $('comment').value = ''; pick(null) }
  })

  async function connect() {
    const db = await window.claude?.use?.('db')
    if (!db) { $('status').textContent = 'Comments can’t be saved in this view. Tell Claude in the chat instead.'; drawFeedback(); return }
    state.db = db
    const failed = () => { $('status').textContent = 'Saved comments did not load. Reload the page to try again.' }
    db.collection('comments').onSnapshot(snap => { state.comments = snap.docs.map(doc => ({ ...doc.data(), id: doc.id })); drawList(); drawFeedback() }, failed)
    db.collection('verdicts').onSnapshot(snap => { state.verdicts = Object.fromEntries(snap.docs.map(doc => [doc.id, doc.data()])); drawList(); drawFeedback() }, failed)
    drawFeedback()
  }

  async function start(kept) {
    try { state.charts = JSON.parse(await load('charts.json')) } catch { $('progress').textContent = 'The charts did not load. Reload the page to try again.'; return }
    if (!state.charts.length) { $('progress').textContent = 'There are no charts to review yet.'; return }
    // Opens on what was made last: the newest round is what there is to look at.
    const chart = state.charts.find(item => item.id === kept?.chart) ?? state.charts.reduce((last, item) => (newest(item).at > newest(last).at ? item : last))
    open(chart, chart.versions.find(item => item.key === kept?.version))
    if (kept?.text) { $('comment').value = kept.text; if (kept.box) { state.box = kept.box; $('about').textContent = `“${kept.box}”`; $('whole').hidden = false } }
    window.claude?.hot?.snapshot?.(() => ({ chart: state.chart.id, version: state.version.key, box: state.box, text: $('comment').value }))
    void connect().catch(() => { $('status').textContent = 'Comments can’t be saved right now. Reload the page to try again.' })
  }
  if (window.claude?.hot?.ready) window.claude.hot.ready(start); else void start(window.claude?.hot?.data)
}
