// Both the HTTP server and the fixture editor use the same ordered frames.
export function plan(
  step,
  {
    api = 'responses',
    stream = true,
    model = 'stub',
    includeUsage = false,
    id = 1,
    created = 0,
  } = {},
) {
  const at = step.delayMs ?? 0
  if (step.status) {
    const type =
      step.status === 429
        ? 'rate_limit_error'
        : step.status >= 500
          ? 'server_error'
          : 'invalid_request_error'
    const error = {
      message:
        step.message ??
        (step.status === 429 ? 'Rate limit reached' : 'Simulated HTTP ' + step.status),
      type,
      param: null,
      code: step.status === 429 ? 'rate_limit_exceeded' : null,
    }
    return [{ at, data: { error } }]
  }
  const text = step.chunks.join('')
  const name = step.tool
  const call_id = 'call_local_' + id
  const frames = []
  const each = (send) => {
    let t = at
    for (const [i, chunk] of step.chunks.entries()) {
      if (i) t += step.intervalMs ?? 80
      send(t, chunk)
      if (step.disconnectAfter === i + 1) {
        const gapMs = 30
        frames.push({ at: t + gapMs, disconnect: true, gapMs })
        return null
      }
    }
    return t
  }
  if (api === 'chat') {
    const base = { id: 'chatcmpl-local-' + id, model, created }
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    const tool = { id: call_id, type: 'function', function: { name, arguments: text } }
    const message = {
      role: 'assistant',
      content: name ? null : text,
      ...(name ? { tool_calls: [tool] } : {}),
    }
    const finish = name ? 'tool_calls' : 'stop'
    if (!stream)
      return [
        {
          at,
          data: {
            ...base,
            object: 'chat.completion',
            choices: [{ index: 0, message, finish_reason: finish, logprobs: null }],
            usage,
          },
        },
      ]
    const chunk = (t, delta, finish_reason = null) => {
      frames.push({
        at: t,
        data: {
          ...base,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason, logprobs: null }],
          ...(includeUsage ? { usage: null } : {}),
        },
      })
    }
    chunk(at, {
      role: 'assistant',
      ...(name
        ? { tool_calls: [{ index: 0, ...tool, function: { name, arguments: '' } }] }
        : { content: '' }),
    })
    const end = each((t, c) =>
      chunk(t, name ? { tool_calls: [{ index: 0, function: { arguments: c } }] } : { content: c }),
    )
    if (end !== null) {
      chunk(end, {}, finish)
      if (includeUsage)
        frames.push({
          at: end,
          data: { ...base, object: 'chat.completion.chunk', choices: [], usage },
        })
      frames.push({ at: end, data: '[DONE]' })
    }
    return frames
  }

  const response = {
    id: 'resp_local_' + id,
    object: 'response',
    created_at: created,
    status: 'in_progress',
    completed_at: null,
    error: null,
    incomplete_details: null,
    instructions: null,
    model,
    output: [],
    parallel_tool_calls: false,
    store: false,
    temperature: 1,
    tool_choice: 'auto',
    tools: [],
    top_p: 1,
    text: { format: { type: 'text' } },
  }
  const item_id = (name ? 'fc_' : 'msg_') + 'local_' + id
  const item = name
    ? { type: 'function_call', name, arguments: '', call_id, id: item_id, status: 'in_progress' }
    : { type: 'message', role: 'assistant', content: [], id: item_id, status: 'in_progress' }
  const part = { type: 'output_text', text: '', annotations: [], logprobs: [] }
  const done = {
    ...item,
    status: 'completed',
    ...(name ? { arguments: text } : { content: [{ ...part, text }] }),
  }
  const completed = {
    ...response,
    status: 'completed',
    completed_at:
      created +
      Math.floor((at + (stream ? (step.chunks.length - 1) * (step.intervalMs ?? 80) : 0)) / 1000),
    output: [done],
    usage: {
      input_tokens: 0,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 0,
    },
  }
  if (!stream) return [{ at, data: completed }]
  function emit(t, kind, fields) {
    const type = 'response.' + kind
    frames.push({ at: t, event: type, data: { type, sequence_number: frames.length, ...fields } })
  }
  const pos = { output_index: 0, item_id, ...(name ? {} : { content_index: 0 }) }
  emit(at, 'created', { response })
  emit(at, 'in_progress', { response })
  emit(at, 'output_item.added', { output_index: 0, item })
  if (!name) emit(at, 'content_part.added', { ...pos, part })
  const end = each((t, delta) =>
    name
      ? emit(t, 'function_call_arguments.delta', { ...pos, delta })
      : emit(t, 'output_text.delta', { ...pos, delta, logprobs: [] }),
  )
  if (end !== null) {
    if (name) emit(end, 'function_call_arguments.done', { ...pos, name, arguments: text })
    else {
      emit(end, 'output_text.done', { ...pos, text, logprobs: [] })
      emit(end, 'content_part.done', { ...pos, part: done.content[0] })
    }
    emit(end, 'output_item.done', { output_index: 0, item: done })
    emit(end, 'completed', { response: completed })
  }
  return frames
}

export function encode(frame) {
  if (frame.disconnect) return ''
  const data = frame.data === '[DONE]' ? frame.data : JSON.stringify(frame.data)
  return (frame.event ? 'event: ' + frame.event + '\n' : '') + 'data: ' + data + '\n\n'
}
