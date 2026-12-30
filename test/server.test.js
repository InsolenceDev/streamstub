import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import OpenAI from 'openai'
import { startStub, readFixture } from '../lib/server.js'

const example = async (name) =>
  readFixture(await readFile(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'))
const request = { model: 'stub', input: 'Check the build' }
const chat = { model: 'stub', messages: [{ role: 'user', content: 'Check' }] }
async function setup(t, fixture, opts = {}) {
  const stub = await startStub(fixture, opts)
  t.after(() => stub.close())
  const client = new OpenAI({
    apiKey: 'dummy',
    baseURL: stub.baseURL,
    maxRetries: 0,
    timeout: 5000,
  })
  return {
    stub,
    client,
    post: (body, headers = {}) =>
      fetch(stub.baseURL + '/responses', { method: 'POST', body: JSON.stringify(body), headers }),
  }
}
test('official SDK retries a 429 and accumulates the Responses stream', async (t) => {
  const { client, stub } = await setup(t, await example('retry'))
  const r = await client.responses.stream(request, { maxRetries: 1 }).finalResponse()
  assert.equal(r.output_text, 'The build passed on retry.')
  assert.deepEqual(
    stub.history.map((h) => h.status),
    [429, 200],
  )
  stub.assertDone()
})
test('official SDK accumulates streamed Responses tool arguments', async (t) => {
  const { client, stub } = await setup(t, await example('function'))
  const result = await client.responses.stream(request).finalResponse()
  assert.equal(result.output[0].name, 'get_build')
  assert.deepEqual(JSON.parse(result.output[0].arguments), { branch: 'main' })
  const end = await client.responses.create({
    ...request,
    input: [{ type: 'function_call_output', call_id: result.output[0].call_id, output: 'ok' }],
  })
  assert.equal(end.output_text, 'All checks passed.')
  stub.assertDone()
})
test('official Chat SDK combines function argument deltas and reads JSON text', async (t) => {
  const { client, stub } = await setup(t, await example('function'))
  const msg = await client.chat.completions.stream(chat).finalMessage()
  assert.deepEqual(JSON.parse(msg.tool_calls[0].function.arguments), { branch: 'main' })
  const r = await client.chat.completions.create(chat)
  assert.equal(r.choices[0].message.content, 'All checks passed.')
  stub.assertDone()
})
test('Chat includes optional usage only after finish', async (t) => {
  const { client } = await setup(t, { steps: [{ chunks: ['a', 'b'], intervalMs: 0 }] })
  const stream = await client.chat.completions.create({
    ...chat,
    stream: true,
    stream_options: { include_usage: true },
  })
  const chunks = await Array.fromAsync(stream)
  assert.equal(chunks.at(-2).choices[0].finish_reason, 'stop')
  assert.equal(chunks.at(-1).choices.length, 0)
  assert.equal(chunks.at(-1).usage.total_tokens, 0)
})
test('HTTP error with retry metadata is surfaced by the SDK', async (t) => {
  const { client } = await setup(t, {
    steps: [{ status: 503, retryAfterMs: 1250, message: 'try later' }],
  })
  await assert.rejects(
    client.responses.create(request),
    (e) =>
      e.status === 503 &&
      e.headers.get('retry-after-ms') === '1250' &&
      e.headers.get('retry-after') === '2',
  )
})
test('disconnect leaves an incomplete, observable partial response', async (t) => {
  const { client } = await setup(t, await example('drop'))
  let text = '',
    completed = false
  const events = await client.responses.create({ ...request, stream: true })
  await assert.rejects(async () => {
    for await (const event of events) {
      if (event.type === 'response.output_text.delta') text += event.delta
      if (event.type === 'response.completed') completed = true
    }
  })
  assert.equal(text, 'First few words')
  assert.equal(completed, false)
})
test('wrong requests leave the step available and fail the final assertion', async (t) => {
  const { stub, post } = await setup(t, {
    steps: [
      {
        chunks: ['ok'],
        expect: { api: 'responses', model: 'stub', contains: 'build', stream: false },
      },
    ],
  })
  assert.throws(() => stub.assertDone(), /unconsumed/)
  for (const bad of [{ input: 'hello' }, { model: 'different' }, { stream: true }]) {
    assert.equal((await post({ ...request, ...bad })).status, 409)
    assert.equal(stub.remaining, 1)
  }
  assert.equal((await post(request)).status, 200)
  assert.equal((await post(request)).status, 409)
  assert.throws(() => stub.assertDone(), /Unexpected/)
})
test('history, request logs, errors and health exclude headers, input and model', async (t) => {
  const logs = []
  const { stub, post } = await setup(
    t,
    { steps: [{ expect: { model: 'stub' }, chunks: ['OK'] }] },
    { onRequest: (data) => logs.push(data) },
  )
  const r = await post(
    { input: 'private prompt', model: 'private name' },
    { 'x-custom': 'private header' },
  )
  const health = await fetch(new URL('/health', stub.baseURL)).then((r) => r.json())
  assert.deepEqual(health, { steps: 1, next: 1, requests: 1 })
  assert.doesNotMatch(JSON.stringify([logs, stub.history, await r.text(), health]), /private/)
  stub.history[0].step = 10
  assert.equal(stub.history[0].step, 1)
})
test('bad route, oversized input and malformed JSON fail without advancing', async (t) => {
  const { stub, post } = await setup(t, { steps: [{ chunks: ['ok'] }] })
  assert.equal((await fetch(stub.baseURL + '/unknown')).status, 404)
  assert.equal((await fetch(stub.baseURL + '/responses')).status, 405)
  assert.equal((await post({ model: 'stub', input: 'x'.repeat(2 ** 21) })).status, 400)
  assert.equal(
    (await fetch(stub.baseURL + '/responses', { method: 'POST', body: '{' })).status,
    400,
  )
  assert.equal(stub.remaining, 1)
  assert.throws(() => stub.assertDone(), /Unexpected/)
})
test('parallel requests reserve separate steps before delayed responses', async (t) => {
  const { stub, post } = await setup(t, {
    steps: [{ chunks: ['a'], delayMs: 120 }, { chunks: ['b'] }],
  })
  const out = await Promise.all([post(request), post(request)])
  const ids = out.map((r) => r.headers.get('x-request-id'))
  assert.equal(new Set(ids).size, 2)
  assert.deepEqual(
    (await Promise.all(out.map(async (r) => (await r.json()).output[0].content[0].text))).sort(),
    ['a', 'b'],
  )
  stub.assertDone()
})
test('repeat loops and never claims finite coverage', async (t) => {
  const { stub, post } = await setup(
    t,
    { steps: [{ status: 403 }, { chunks: ['ok'] }] },
    { repeat: true },
  )
  for (const status of [403, 200, 403]) assert.equal((await post(request)).status, status)
  assert.throws(() => stub.assertDone(), /finite/)
})
