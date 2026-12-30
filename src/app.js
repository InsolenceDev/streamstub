import {
  createIcons,
  createElement,
  Activity,
  ArrowUpRight,
  Braces,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Info,
  Pause,
  Play,
  RotateCw,
  StepForward,
  Terminal,
  Unplug,
  Wrench,
  X,
} from 'lucide'
import { readFixture, importSSE, MAX_BYTES } from '../lib/fixture.js'
import { encode } from '../lib/wire.js'
import { timeline, inspect } from './timeline.js'
import retry from '../examples/retry.json'
import drop from '../examples/drop.json'
import tool from '../examples/function.json'

const $ = (id) => document.getElementById(id)
const presets = { retry, drop, tool }
const editor = $('editor')
const log = $('log')
const PAGE = 100
let fixture,
  view,
  visible = [],
  page = 0,
  cursor = -1,
  elapsed = 0,
  animation,
  lastTime,
  frames
createIcons({
  icons: {
    Activity,
    ArrowUpRight,
    Braces,
    Copy,
    Download,
    FolderOpen,
    Info,
    Play,
    RotateCw,
    StepForward,
    Terminal,
    Unplug,
    Wrench,
    X,
  },
})

function element(tag, text, cls = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
function save(name, content, type) {
  const a = element('a', '')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function dialog(title, description, body, recording) {
  pause()
  $('subject').textContent = title
  $('explain').textContent = description
  $('body').textContent = body
  $('feedback').textContent = ''
  frames = recording
  $('raw').hidden = !recording
  $('details').showModal()
  $('body').scrollTop = 0
}
function details(event) {
  const { track, label, at } = event
  const stream = track.stream && !track.step.status
  const summary = 'Request ' + (track.idx + 1) + ' · ' + track.path + ' · ' + time(at)
  const hint = stream
    ? track.step.disconnectAfter
      ? ' Download includes only events before the disconnect.'
      : ' Save the entire response as SSE.'
    : ''
  dialog(label, summary + '.' + hint, inspect(event), stream ? track.frames : null)
}
$('local').onclick = () =>
  dialog(
    'Run locally',
    'Save JSON and place fixture.json in the cloned repository. Use Node.js 22.12 or newer. Point your client at http://127.0.0.1:4010/v1 with a dummy key. Each matching request consumes one step.',
    'git clone https://github.com/InsolenceDev/streamstub.git\ncd streamstub\nnpm ci --ignore-scripts\nnode bin/streamstub.js serve fixture.json',
  )
$('close').onclick = () => $('details').close()
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('body').textContent)
    $('feedback').textContent = 'Copied'
  } catch {
    $('feedback').textContent = 'Select the text and copy it manually.'
  }
}
$('raw').onclick = () => save('response.sse', frames.map(encode).join(''), 'text/event-stream')
const time = (ms) =>
  ms >= 60000
    ? Math.floor(ms / 60000) + 'm ' + ((ms % 60000) / 1000).toFixed(2) + 's'
    : (ms / 1000).toFixed(3) + 's'
const pct = (ms) => (view.duration ? (100 * ms) / view.duration : 0)
function chart() {
  const bars = document.createDocumentFragment()
  let previous = -1
  for (const event of view.events) {
    const { kind, at, duration } = event
    if (!['bad', 'wait', 'text'].includes(kind)) continue
    const left = pct(at)
    if (kind === 'text' && left - previous < 0.18) continue
    const bar = element('b', '', kind)
    if (kind === 'text') previous = left
    bar.style.left = left + '%'
    if (duration !== undefined) bar.style.width = pct(duration) + '%'
    bars.append(bar)
  }
  $('bands').replaceChildren(bars)
  const count = view.duration >= 60000 ? 2 : 4
  $('ticks').replaceChildren(
    ...Array.from({ length: view.duration ? count + 1 : 1 }, (_, i) =>
      element('span', time(Math.round((view.duration * i) / count)).replace(/\.?0+s$/, 's')),
    ),
  )
}
function renderLog() {
  const start = page * PAGE
  const rows = visible.slice(start, start + PAGE).map((e, i) => {
    const row = element('button', '', 'row')
    row.append(
      element('span', time(e.at), 'stamp'),
      element('span', e.label, 'kind ' + e.kind),
      element('span', e.detail),
      createElement(ChevronRight),
    )
    row.onclick = () => details(e)
    if (start + i === cursor) row.setAttribute('aria-current', 'true')
    return row
  })
  log.replaceChildren(...rows)
  log.scrollTop = 0
  $('prev').disabled = !page
  $('more').disabled = start + PAGE >= visible.length
  $('counter').textContent = start + 1 + '–' + (start + rows.length) + ' of ' + visible.length
  $('counter').parentElement.hidden = visible.length <= PAGE
}

function pause() {
  cancelAnimationFrame(animation)
  animation = undefined
  $('play').replaceChildren(
    createElement(Play),
    cursor >= 0 && cursor < visible.length - 1 ? 'Resume' : 'Replay',
  )
}
function setClock() {
  $('time').textContent = time(elapsed) + ' / ' + time(view.duration)
  $('needle').style.left = pct(elapsed) + '%'
}
function move(index, follow = true) {
  const event = visible[index]
  cursor = index
  if (event) {
    let text = ''
    for (let i = index; i >= 0 && visible[i].track === event.track; i--) {
      const e = visible[i]
      if (e.kind === 'text') text = e.detail + text
      if (e.frame?.data?.error) text = e.label + ' · ' + e.detail
    }
    if (event.kind === 'wait') text = 'Retry in ' + event.detail
    if (event.frame?.disconnect) text += '  [disconnected]'
    if (event.track.step.tool && text) text = event.track.step.tool + '(' + text + ')'
    $('output').textContent = text || 'Waiting for response…'
    $('output').scrollTop = $('output').scrollHeight
  } else $('output').textContent = 'Ready'
  if (follow && page !== Math.floor(index / PAGE)) {
    page = Math.floor(index / PAGE)
    renderLog()
  }
  log.querySelector('[aria-current]')?.removeAttribute('aria-current')
  const row = log.children[index - page * PAGE]
  if (row && follow) {
    row.setAttribute('aria-current', 'true')
    const offset = row.getBoundingClientRect().top - log.getBoundingClientRect().top
    if (offset < 0 || offset + row.offsetHeight > log.clientHeight)
      log.scrollTop += offset - log.clientHeight / 2
  }
  setClock()
}
function tick(now) {
  elapsed = Math.min(
    view.duration,
    elapsed + Math.max(0, now - lastTime) * Number($('speed').value),
  )
  lastTime = now
  let target = cursor
  while (visible[target + 1]?.at <= elapsed) target++
  if (target !== cursor) move(target)
  else setClock()
  if (cursor === visible.length - 1) pause()
  else animation = requestAnimationFrame(tick)
}
$('play').onclick = () => {
  if (animation !== undefined) return pause()
  if (cursor === visible.length - 1) {
    elapsed = 0
    move(0)
  }
  $('play').replaceChildren(createElement(Pause), 'Pause')
  lastTime = performance.now()
  animation = requestAnimationFrame(tick)
}
$('next').onclick = () => {
  const next = (cursor + 1) % visible.length
  elapsed = visible[next].at
  move(next)
  pause()
}
$('prev').onclick = () => {
  pause()
  page--
  renderLog()
}
$('more').onclick = () => {
  pause()
  page++
  renderLog()
}
function reset() {
  visible = view.events.filter((e) => $('all').checked || e.kind !== 'protocol')
  cursor = visible.length - 1
  page = 0
  elapsed = view.duration
  renderLog()
  move(cursor, false)
  pause()
}
$('all').onchange = reset
function update(selected) {
  pause()
  for (const id of Object.keys(presets)) $(id).setAttribute('aria-pressed', String(id === selected))
  $('notice').textContent = ''
  view = fixture = null
  try {
    fixture = readFixture(editor.value)
    view = timeline(fixture, $('api').value)
    const n = fixture.steps.length
    $('valid').textContent = 'Valid · ' + n + (n === 1 ? ' request' : ' requests')
    chart()
    reset()
  } catch (e) {
    $('valid').textContent = e.message
    $('output').textContent = fixture ? 'Preview unavailable' : 'Check the fixture'
    $('time').textContent = ''
    $('needle').style.left = '0'
    for (const id of ['bands', 'ticks', 'log']) $(id).replaceChildren()
    $('counter').parentElement.hidden = true
  }
  $('valid').classList.toggle('invalid', !view)
  editor.setAttribute('aria-invalid', String(!fixture))
  for (const id of ['play', 'next', 'all', 'speed']) $(id).disabled = !view
  $('format').disabled = $('save').disabled = !fixture
}
function format(f) {
  const pretty = JSON.stringify(f, null, 2).replace(
    /\[\n(\s*"(?:[^"\\]|\\.)*"(?:,\n\s*"(?:[^"\\]|\\.)*")*)\n\s*\]/g,
    (array, values) =>
      values.length < 130 ? '[' + values.trim().replace(/,\n\s*/g, ', ') + ']' : array,
  )
  return new Blob([pretty]).size <= MAX_BYTES ? pretty : JSON.stringify(f)
}
function load(f, id) {
  editor.value = format(f)
  editor.scrollTop = editor.scrollLeft = 0
  update(id)
}
for (const id of Object.keys(presets)) $(id).onclick = () => load(presets[id], id)
editor.oninput = () => update()
$('format').onclick = () => load(fixture)
$('save').onclick = () => save('fixture.json', format(fixture), 'application/json')
$('api').onchange = () => update(document.querySelector('.presets [aria-pressed=true]')?.id)
$('open').onclick = () => $('file').click()
$('file').onchange = async () => {
  const file = $('file').files[0]
  if (!file) return
  $('file').value = ''
  try {
    if (file.size > MAX_BYTES) throw Error('Choose a file of 2 MiB or less.')
    const data = await file.text()
    const json = /\.json$/i.test(file.name) || /^\s*[\[{]/.test(data)
    load(json ? readFixture(data) : importSSE(data))
    if (!json)
      $('notice').textContent = 'Imported text deltas only. Review their contents before sharing.'
  } catch (e) {
    $('notice').textContent = 'Could not open file. ' + e.message
  }
}
load(retry, 'retry')
