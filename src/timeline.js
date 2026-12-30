import { plan, encode } from '../lib/wire.js'
import { routes } from '../lib/fixture.js'

// Offsets are simulated. A new request starts after the preceding step ends
// and any explicit retry delay elapses. There is no implicit SDK backoff.
export function timeline(fixture, fallback = 'responses') {
  const events = []
  const tracks = []
  let clock = 0
  if (fixture.steps.reduce((n, s) => n + (s.chunks?.length || 0), 0) > 25000)
    throw new Error(
      'Preview supports 25,000 chunks. Save the fixture and run larger recordings locally.',
    )
  for (const [idx, step] of fixture.steps.entries()) {
    const api = step.expect?.api ?? fallback
    const stream = step.expect?.stream ?? true
    const model = step.expect?.model ?? 'stub'
    const frames = plan(step, { api, stream, model, id: idx + 1 })
    const track = { api, stream, frames, idx, step, start: clock, path: routes[api] }
    tracks.push(track)
    const push = (at, kind, label, detail, extra = {}) => {
      events.push({ at, kind, label, detail, track, ...extra })
    }
    push(clock, 'request', 'Request ' + (idx + 1), 'POST ' + track.path)
    const at = clock + frames[0].at
    if (step.status) {
      push(at, 'bad', 'HTTP ' + step.status, frames[0].data.error.message, { frame: frames[0] })
    } else if (!stream) {
      push(at, 'text', 'HTTP 200', step.chunks.join(''), { frame: frames[0] })
    } else {
      push(at, 'open', 'HTTP 200', step.tool ? 'Function · ' + step.tool : 'text/event-stream')
      for (const frame of frames) {
        const time = clock + frame.at
        const choice = frame.data?.choices?.[0]
        const delta =
          frame.data?.delta ??
          choice?.delta?.content ??
          choice?.delta?.tool_calls?.[0]?.function?.arguments
        if (frame.disconnect)
          push(time, 'bad', 'Dropped', 'Connection closed before completion', { frame })
        else if (frame.event === 'response.completed' || frame.data === '[DONE]')
          push(time, 'finish', 'Complete', frame.event ?? '[DONE]', { frame })
        else if (typeof delta === 'string' && !choice?.delta?.role)
          push(time, 'text', step.tool ? 'Arguments' : 'Text delta', delta, { frame })
        else
          push(time, 'protocol', 'Protocol', frame.event ?? choice?.finish_reason ?? 'assistant', {
            frame,
          })
      }
    }
    clock += frames.at(-1).at
    if (step.retryAfterMs !== undefined && idx + 1 < fixture.steps.length) {
      push(clock, 'wait', 'Retry in', step.retryAfterMs + ' ms', { duration: step.retryAfterMs })
      clock += step.retryAfterMs
    }
  }
  return { events, tracks, duration: clock }
}

export function inspect({ track, frame, kind }) {
  const { step, stream, path, idx, frames } = track
  const headers = { 'x-request-id': 'req_local_' + (idx + 1) }
  if (step.retryAfterMs !== undefined) {
    headers['retry-after-ms'] = String(step.retryAfterMs)
    headers['retry-after'] = String(Math.ceil(step.retryAfterMs / 1000))
  }
  headers['content-type'] =
    stream && !step.status ? 'text/event-stream; charset=utf-8' : 'application/json'
  if (kind === 'request')
    return JSON.stringify({ method: 'POST', path, stream, expect: step.expect ?? {} }, null, 2)
  if (kind === 'wait' || kind === 'open') return JSON.stringify(headers, null, 2)
  if (frame.disconnect)
    return (
      'Connection closed after ' + step.disconnectAfter + ' chunks. No completion event was sent.'
    )
  if (step.status || !stream) return JSON.stringify({ headers, body: frames[0].data }, null, 2)
  return encode(frame)
}
