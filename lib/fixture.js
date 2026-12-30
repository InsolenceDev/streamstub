import { createParser } from 'eventsource-parser'

export const MAX_BYTES = 2 * 1024 * 1024
export const routes = { responses: '/v1/responses', chat: '/v1/chat/completions' }

function check(condition, why) {
  if (!condition) throw new Error(why)
}

function shape(value, keys, label) {
  check(value && typeof value === 'object' && !Array.isArray(value), label + ' must be an object')
  const invalid = Object.keys(value).find((k) => !keys.includes(k))
  check(invalid === undefined, label + ' accepts only ' + keys.join(', '))
}

export function validate(fixture) {
  shape(fixture, ['steps'], 'Fixture')
  check(
    Array.isArray(fixture.steps) && fixture.steps.length && fixture.steps.length <= 100,
    'Provide 1 to 100 steps',
  )
  check(
    new TextEncoder().encode(JSON.stringify(fixture)).length <= MAX_BYTES,
    'Fixture exceeds 2 MiB',
  )
  fixture.steps.forEach((s, i) => {
    const label = 'Step ' + (i + 1)
    const ok = (value, why) => check(value, label + ' — ' + why)
    const failure = s?.status !== undefined
    shape(
      s,
      [
        'expect',
        'delayMs',
        ...(failure
          ? ['status', 'message', 'retryAfterMs']
          : ['chunks', 'tool', 'intervalMs', 'disconnectAfter']),
      ],
      label,
    )
    if (s.expect !== undefined) {
      shape(s.expect, ['model', 'stream', 'api', 'contains'], label + ' expect')
      const e = s.expect
      ok(
        e.api === undefined || (typeof e.api === 'string' && Object.hasOwn(routes, e.api)),
        'api must be responses or chat',
      )
      ok(
        e.model === undefined || validModel(e.model),
        'model must contain non-whitespace text and be at most 256 characters',
      )
      ok(e.stream === undefined || typeof e.stream === 'boolean', 'stream must be true or false')
      ok(
        e.contains === undefined || (typeof e.contains === 'string' && e.contains.length),
        'contains must be a nonempty string',
      )
    }
    for (const k of ['delayMs', 'intervalMs', 'retryAfterMs']) {
      if (s[k] !== undefined)
        ok(
          Number.isInteger(s[k]) && s[k] >= 0 && s[k] <= 60000,
          k + ' must be a whole number between 0 and 60000',
        )
    }
    if (failure) {
      ok(
        Number.isInteger(s.status) && s.status >= 400 && s.status <= 599,
        'status must be an error code from 400 to 599',
      )
      ok(s.message === undefined || typeof s.message === 'string', 'message must be a string')
      return
    }
    ok(
      Array.isArray(s.chunks) &&
        s.chunks.length >= 1 &&
        s.chunks.length <= 5000 &&
        s.chunks.every((c) => typeof c === 'string'),
      'use 1 to 5000 string chunks',
    )
    if (s.tool !== undefined) {
      ok(
        typeof s.tool === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s.tool),
        'invalid function name',
      )
      let args
      try {
        args = JSON.parse(s.chunks.join(''))
      } catch {}
      ok(
        args && typeof args === 'object' && !Array.isArray(args),
        'tool chunks must form a JSON object',
      )
    }
    if (s.disconnectAfter !== undefined) {
      ok(
        Number.isInteger(s.disconnectAfter) &&
          s.disconnectAfter > 0 &&
          s.disconnectAfter <= s.chunks.length,
        'disconnectAfter must be a valid chunk count',
      )
      ok(s.expect?.stream !== false, 'disconnectAfter requires streaming')
    }
  })
  return fixture
}

export function validModel(value) {
  return typeof value === 'string' && value.length <= 256 && value.trim().length > 0
}

export function readFixture(input) {
  check(new TextEncoder().encode(input).length <= MAX_BYTES, 'Fixture exceeds 2 MiB')
  let obj
  try {
    obj = JSON.parse(input.replace(/^\uFEFF/, ''))
  } catch (e) {
    const at = e.message.match(/position \d+|line \d+ column \d+/)
    throw new Error(
      'Invalid JSON' + (at ? ' at ' + at[0] : '') + '. Check commas, quotes and brackets.',
    )
  }
  return validate(obj)
}

// Import text only. Discard request IDs, model metadata and any echoed instructions.
export function importSSE(input) {
  check(new TextEncoder().encode(input).length <= MAX_BYTES, 'Recording exceeds 2 MiB')
  const chunks = []
  let api,
    complete = false,
    stopped = false,
    itemId,
    streamId
  const parser = createParser({
    onEvent({ data, event }) {
      if (data === '[DONE]') {
        check(api === 'chat' && !complete, 'Unexpected [DONE] marker')
        complete = true
        return
      }
      let obj
      try {
        obj = JSON.parse(data)
      } catch {
        throw new Error('Invalid JSON in SSE event')
      }
      check(obj && typeof obj === 'object' && !complete, 'Expected a single SSE recording')
      const kind = obj.type || event
      const family = kind?.startsWith?.('response.')
        ? 'responses'
        : Array.isArray(obj.choices)
          ? 'chat'
          : null
      check(
        family && (!api || api === family) && !obj.error,
        'Expected text events from one Responses or Chat stream',
      )
      api = family
      const id = obj.id ?? obj.response?.id
      if (id !== undefined) {
        check(streamId === undefined || streamId === id, 'Multiple responses in one recording')
        streamId = id
      }
      if (family === 'chat') {
        check(Array.isArray(obj.choices), 'Expected a Chat choice')
        const [choice] = obj.choices
        if (!choice && obj.usage) return
        check(
          !stopped &&
            obj.choices.length === 1 &&
            (choice?.index ?? 0) === 0 &&
            choice?.delta &&
            !choice.delta.tool_calls &&
            !choice.delta.function_call &&
            !choice.delta.refusal &&
            !choice.delta.audio,
          'Only a single text choice is supported',
        )
        if (choice.delta.content != null) {
          check(typeof choice.delta.content === 'string', 'Expected a text chunk')
          if (choice.delta.content) chunks.push(choice.delta.content)
        }
        if (choice.finish_reason != null) {
          check(choice.finish_reason === 'stop', 'Only normal text completion is supported')
          stopped = true
        }
      } else if (kind === 'response.output_text.delta') {
        check(
          (obj.output_index ?? 0) === 0 &&
            (obj.content_index ?? 0) === 0 &&
            typeof obj.delta === 'string' &&
            (itemId === undefined || obj.item_id === itemId),
          'Only one text part is supported',
        )
        itemId = obj.item_id
        chunks.push(obj.delta)
      } else if (kind === 'response.completed') {
        check(
          !obj.response?.status || obj.response.status === 'completed',
          'Expected completed response',
        )
        const output = obj.response?.output
        if (output !== undefined) {
          check(
            Array.isArray(output) &&
              output.length === 1 &&
              output[0]?.type === 'message' &&
              output[0]?.content?.length === 1 &&
              output[0].content[0]?.type === 'output_text' &&
              output[0].content[0].text === chunks.join(''),
            'Final text does not match the recorded deltas',
          )
        }
        complete = true
      } else {
        check(
          (obj.output_index ?? 0) === 0 && (obj.content_index ?? 0) === 0,
          'Only one text part is supported',
        )
        check(
          [
            'response.created',
            'response.in_progress',
            'response.output_item.added',
            'response.content_part.added',
            'response.output_text.done',
            'response.content_part.done',
            'response.output_item.done',
          ].includes(kind) &&
            (!obj.item || obj.item.type === 'message') &&
            (!obj.part || obj.part.type === 'output_text'),
          'Unsupported event. Use a single text-only stream.',
        )
      }
    },
    onError() {
      throw new Error('Invalid SSE. Supply the raw event stream without HTTP headers.')
    },
  })
  parser.feed(input.replace(/^\uFEFF/, '') + '\n\n')
  check(
    complete && chunks.length,
    'Incomplete recording. Include text deltas and response.completed or [DONE].',
  )
  return validate({ steps: [{ chunks }] })
}

export function mismatch(step, api, body) {
  const e = step.expect || {}
  if (e.api && e.api !== api) return 'api'
  if (e.model && e.model !== body.model) return 'model'
  if (
    (step.disconnectAfter && !body.stream) ||
    (e.stream !== undefined && e.stream !== (body.stream === true))
  )
    return 'stream'
  if (e.contains) {
    const input = api === 'chat' ? body.messages : body.input
    const texts = Array.isArray(input) ? input.map((m) => m?.content ?? m) : [input]
    if (
      !texts.flat().some((t) => {
        const text = typeof t === 'string' ? t : t?.text
        return typeof text === 'string' && text.includes(e.contains)
      })
    )
      return 'contains'
  }
}
