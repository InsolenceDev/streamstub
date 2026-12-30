import OpenAI from 'openai'

// Keep this example on the local stub even if a real API key is configured.
const baseURL = process.env.OPENAI_BASE_URL || 'http://127.0.0.1:4010/v1'
if (!/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(baseURL)) throw Error('Use the local stub URL')
const client = new OpenAI({ baseURL, apiKey: 'local-only', maxRetries: 1 })
const events = await client.responses.create({
  model: 'stub',
  input: 'Check the build',
  stream: true,
})
let complete = false
for await (const event of events) {
  if (event.type === 'response.output_text.delta') process.stdout.write(event.delta)
  if (event.type === 'response.completed') complete = true
}
if (!complete) throw Error('Stream interrupted')
console.log()
