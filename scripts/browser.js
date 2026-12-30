import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { run } from './check.js'
import { readFixture, importSSE } from '../lib/fixture.js'
import { plan, encode } from '../lib/wire.js'

const example = async (name) => readFixture(await readFile('examples/' + name + '.json', 'utf8'))

await run(async ({ get, page, click, fit, download, scan }) => {
  const rows = get('log').locator('button')
  const event = (text) => rows.filter({ hasText: text }).first()
  const output = async (text) => assert.equal(await get('output').textContent(), text)
  const upload = async (name, buffer) => {
    await get('file').setInputFiles({ name, buffer, mimeType: 'text/plain' })
  }
  const inspect = async (text) => {
    await event(text).click()
    assert.ok(await get('details').isVisible())
    return get('body').textContent()
  }
  const retry = await example('retry')
  await output('The build passed on retry.')
  assert.equal(await get('time').textContent(), '1.640s / 1.640s')
  const saved = await download('save')
  assert.equal(saved.name, 'fixture.json')
  assert.deepEqual(readFixture(saved.bytes.toString()), retry)
  const error = JSON.parse(await inspect('HTTP 429'))
  assert.equal(error.headers['retry-after-ms'], '800')
  assert.equal(error.body.error.type, 'rate_limit_error')
  assert.ok(await get('raw').isHidden())
  await page.keyboard.press('Escape')
  await click('next')
  await output('Waiting for response…')
  await click('next')
  await output('HTTP 429 · Rate limit reached')
  await click('next')
  await output('Retry in 800 ms')
  await get('speed').selectOption('5')
  await click('play')
  await get('play').filter({ hasText: 'Replay' }).waitFor()
  await output('The build passed on retry.')

  for (const api of ['responses', 'chat']) {
    await click('retry')
    await get('api').selectOption(api)
    await get('all').check()
    assert.ok(await event('Protocol').isVisible())
    await inspect('Text delta')
    const sse = await download('raw')
    assert.equal(sse.name, 'response.sse')
    const expected = plan(retry.steps[1], { api, id: 2 }).map(encode).join('')
    assert.equal(sse.bytes.toString(), expected)
    assert.deepEqual(importSSE(expected), { steps: [{ chunks: retry.steps[1].chunks }] })
    await click('close')
    await click('drop')
    await output('First few words  [disconnected]')
    assert.match(await inspect('Dropped'), /after 3 chunks/)
    const partial = await download('raw')
    assert.throws(() => importSSE(partial.bytes.toString()), /Incomplete/)
    await click('close')
    await upload(partial.name, partial.bytes)
    await get('notice').filter({ hasText: 'Incomplete' }).waitFor()
    await output('First few words  [disconnected]')
    await upload(sse.name, sse.bytes)
    await get('notice').filter({ hasText: 'Imported' }).waitFor()
    await output('The build passed on retry.')
    assert.deepEqual(JSON.parse(await get('editor').inputValue()), importSSE(expected))
    await click('tool')
    assert.match(
      await inspect('Arguments'),
      api === 'chat' ? /tool_calls/ : /function_call_arguments/,
    )
    await click('close')
    await output('All checks passed.')
    await get('all').uncheck()
  }

  await get('editor').fill('{')
  assert.ok(await get('save').isDisabled())
  assert.ok(await get('play').isDisabled())
  assert.equal(await rows.count(), 0)
  await upload(saved.name, saved.bytes)
  await get('valid').filter({ hasText: '2 requests' }).waitFor()
  await click('format')
  assert.deepEqual(JSON.parse(await get('editor').inputValue()), retry)
  await get('editor').fill(
    JSON.stringify({
      steps: [{ expect: { api: 'responses', stream: false }, chunks: ['one', ' two'] }],
    }),
  )
  await output('one two')
  const json = JSON.parse(await inspect('HTTP 200'))
  assert.equal(json.body.output[0].content[0].text, 'one two')
  assert.ok(await get('raw').isHidden())
  await click('close')

  await fit(320)
  await get('editor').fill(
    JSON.stringify({ steps: [{ chunks: Array(120).fill('x'), intervalMs: 0 }] }),
  )
  await click('more')
  assert.equal(await get('counter').textContent(), '101–123 of 123')
  await click('prev')
  assert.equal(await rows.count(), 100)
  await click('drop')
  await fit(320)
  await inspect('Dropped')
  await fit(320)
  await click('close')
  await click('local')
  assert.match(await get('body').textContent(), /serve fixture.json/)
  await scan()
  await click('close')
})
