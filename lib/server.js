import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAX_BYTES, validate, validModel, mismatch, routes } from './fixture.js'
import { plan, encode } from './wire.js'

export { validate, readFixture, importSSE } from './fixture.js'

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function fail(res, status, message) {
  reply(res, status, {
    error: { message, type: 'invalid_request_error', param: null, code: 'fixture_mismatch' },
  })
}

async function requestBody(req) {
  let length = 0
  const bytes = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > MAX_BYTES) {
      req.resume()
      return null
    }
    bytes.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(bytes).toString('utf8'))
  } catch {
    return null
  }
}

// Reserve the next step synchronously when a full request matches.
// The only durable record here is metadata. Never retain headers or prompts.
export async function startStub(fixture, { port = 0, repeat = false, onRequest = () => {} } = {}) {
  const { steps } = structuredClone(validate(fixture))
  const history = []
  let cursor = 0,
    seen = 0,
    unexpected = false
  function record(entry) {
    if (entry.mismatch) unexpected = true
    if (history.length === 1000) history.shift()
    history.push(entry)
    onRequest({ ...entry })
  }
  async function handle(req, res) {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(req.headers.host ?? ''))
      return fail(res, 403, 'Use the loopback URL')
    const path = req.url.split('?')[0]
    if (path === '/health' && req.method === 'GET')
      return reply(res, 200, {
        steps: steps.length,
        next: cursor < steps.length ? cursor + 1 : null,
        requests: seen,
      })
    const api = Object.keys(routes).find((key) => routes[key] === path)
    const invalid = (status, why) => {
      unexpected = true
      return fail(res, status, why)
    }
    if (!api) return invalid(404, 'Use /v1/responses or /v1/chat/completions')
    if (req.method !== 'POST') return invalid(405, 'Use POST')
    const body = await requestBody(req)
    if (
      !body ||
      !validModel(body.model) ||
      (body.stream !== undefined && typeof body.stream !== 'boolean') ||
      (api === 'chat'
        ? !Array.isArray(body.messages) || body.messages.length === 0
        : typeof body.input !== 'string' && !Array.isArray(body.input))
    )
      return invalid(
        400,
        'Send JSON up to 2 MiB with model, input or messages, and an optional boolean stream',
      )
    if (res.destroyed) return
    const stream = body.stream === true
    const step = steps[cursor]
    const reason = step ? mismatch(step, api, body) : 'exhausted'
    const id = ++seen
    const entry = {
      id,
      step: step ? cursor + 1 : null,
      api,
      stream,
      status: reason ? 409 : (step.status ?? 200),
    }
    if (reason) {
      record({ ...entry, mismatch: reason })
      return fail(
        res,
        409,
        step ? 'Step ' + (cursor + 1) + ' did not match ' + reason : 'No steps remain',
      )
    }
    cursor++
    if (repeat && cursor === steps.length) cursor = 0
    record({ ...entry, disconnectAfter: step.disconnectAfter ?? null })
    const frames = plan(step, {
      api,
      stream,
      model: body.model,
      includeUsage: body.stream_options?.include_usage === true,
      id,
      created: Math.floor(Date.now() / 1000),
    })
    const cancel = new AbortController()
    const signal = cancel.signal
    res.once('close', () => cancel.abort())
    res.setHeader('x-request-id', 'req_local_' + id)
    const begin = performance.now()
    for (const frame of frames) {
      // Keep the gap after the last write even if a timer ran late. End TCP
      // without the HTTP terminator so the client sees the deltas and an error.
      const wait = frame.disconnect ? frame.gapMs : frame.at - (performance.now() - begin)
      if (wait > 0) await sleep(Math.ceil(wait), undefined, { signal })
      if (res.destroyed) return
      if (frame.disconnect) {
        res.socket.end()
        return
      }
      if (step.retryAfterMs !== undefined) {
        res.setHeader('retry-after-ms', String(step.retryAfterMs))
        res.setHeader('retry-after', String(Math.ceil(step.retryAfterMs / 1000)))
      }
      if (step.status || !stream) return reply(res, entry.status, frame.data)
      if (!res.headersSent)
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        })
      if (!res.write(encode(frame))) await once(res, 'drain', { signal })
    }
    res.end()
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.destroyed && !res.headersSent) fail(res, 500, 'Local stub error')
      else res.destroy()
    })
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
    get history() {
      return structuredClone(history)
    },
    get remaining() {
      return steps.length - cursor
    },
    assertDone() {
      if (repeat) throw new Error('assertDone requires a finite fixture')
      if (unexpected) throw new Error('Unexpected request in fixture')
      if (cursor !== steps.length) throw new Error(steps.length - cursor + ' unconsumed step(s)')
    },
    async close() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
}
