import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFixture, validate, importSSE, mismatch } from '../lib/fixture.js'
import { plan, encode } from '../lib/wire.js'

test('reads BOM and rejects ambiguous fixture options', () => {
  assert.equal(readFixture('\uFEFF{"steps":[{"chunks":[""]}]}').steps.length, 1)
  for (const s of [
    {},
    { chunks: [] },
    { chunks: [null] },
    { status: 200 },
    { status: 429, chunks: ['x'] },
    { chunks: ['x'], expect: { api: 'toString' } },
    { chunks: ['x'], expect: { stream: 'true' } },
    { chunks: ['x'], disconnectAfter: 2 },
    { chunks: ['x'], disconnectAfter: 1, expect: { stream: false } },
    { chunks: ['x'], delayMs: 61000 },
    { chunks: ['x'], tool: 'f' },
    { chunks: ['[]'], tool: 'f' },
  ])
    assert.throws(() => validate({ steps: [s] }))
  assert.throws(
    () => readFixture('{"private text": secret}'),
    (e) => !e.message.includes('secret'),
  )
  assert.throws(() => readFixture(' '.repeat(2 ** 21 + 1)), /2 MiB/)
})
test('input matcher understands both multipart shapes', () => {
  const s = { expect: { contains: 'test' } }
  for (const [api, key] of [
    ['chat', 'messages'],
    ['responses', 'input'],
  ]) {
    assert.equal(mismatch(s, api, { [key]: [{ content: [{ text: 'a test' }] }] }), undefined)
    assert.equal(mismatch(s, api, { [key]: [{ content: [{ type: 'image' }] }] }), 'contains')
    assert.equal(mismatch(s, api, { [key]: [{ content: [{ text: ['test'] }] }] }), 'contains')
  }
})
test('expectations must be possible to match on the server', () => {
  for (const expect of [{ api: ['chat'] }, { model: '  ' }, { model: 'a'.repeat(257) }]) {
    assert.throws(() => validate({ steps: [{ chunks: ['ok'], expect }] }))
  }
  validate({ steps: [{ chunks: ['ok'], expect: { model: 'a'.repeat(256) } }] })
})
test('recordings round trip through both wire formats without model or request metadata', () => {
  for (const api of ['responses', 'chat']) {
    const chunks = ['a\n', 'δ ', '🛠']
    const sse = plan({ chunks }, { api, includeUsage: true, model: 'private' }).map(encode).join('')
    assert.deepEqual(importSSE('\uFEFF: ping\r\n' + sse.replaceAll('\n', '\r\n')), {
      steps: [{ chunks }],
    })
  }
})
test('only a complete single text stream can become a fixture', () => {
  const sample = plan({ chunks: ['one', 'two'] })
    .map(encode)
    .join('')
  for (const s of [
    sample + sample,
    sample.slice(0, sample.indexOf('event: response.completed')),
    sample.replace('"delta":"one"', '"delta":"three"'),
    plan({ chunks: ['{}'], tool: 'f' })
      .map(encode)
      .join(''),
    'data: bad\n\n',
    'data: {"choices":[{"delta":{"content":"a"},"finish_reason":"length"}]}\n\ndata: [DONE]',
  ])
    assert.throws(() => importSSE(s))
})
test('timeline, event sequence and drop point agree', () => {
  const frames = plan({ chunks: ['a', 'b', 'c'], delayMs: 50, intervalMs: 120, disconnectAfter: 2 })
  assert.deepEqual(
    frames.slice(-3).map((f) => f.at),
    [50, 170, 200],
  )
  assert.equal(frames.at(-1).disconnect, true)
  assert.equal(frames.map(encode).join('').includes('response.completed'), false)
  frames.slice(0, -1).forEach(({ data }, i) => assert.equal(data.sequence_number, i))
})
test('non-streaming ignores chunk intervals when computing completion time', () => {
  const [out] = plan({ chunks: ['a', 'b'], intervalMs: 3000 }, { stream: false, created: 10 })
  assert.equal(out.data.completed_at, 10)
  assert.equal(out.data.output[0].content[0].text, 'ab')
})
