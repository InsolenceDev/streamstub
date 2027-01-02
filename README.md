<p align="center">
  <img src="docs/hero.svg" alt="streamstub — Local OpenAI Responses and Chat Completions stub for HTTP 429 retries, dropped SSE streams, and tool calls" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/InsolenceDev/streamstub/actions/workflows/pages.yml">
    <img src="https://github.com/InsolenceDev/streamstub/actions/workflows/pages.yml/badge.svg" alt="CI status" />
  </a>
  <a href="https://insolencedev.github.io/streamstub/">
    <img src="https://img.shields.io/badge/live%20demo-playground-14b8a6?style=flat-square" alt="Live Playground" />
  </a>
  <a href="https://github.com/InsolenceDev/streamstub/releases/tag/v1.0.0">
    <img src="https://img.shields.io/badge/release-v1.0.0-38bdf8?style=flat-square" alt="Release v1.0.0" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square" alt="MIT License" />
  </a>
</p>

Test an AI client against a local HTTP server. Reproduce a rate limit, interrupt a response after three chunks, or stream a function call one argument fragment at a time. The included clients use the real OpenAI SDKs with a dummy key.

[Open the playground](https://insolencedev.github.io/streamstub/) · [Desktop preview](docs/preview.png) · [Mobile preview](docs/mobile.png) · [Example fixtures](examples/) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Test runs](https://github.com/InsolenceDev/streamstub/actions/workflows/pages.yml)

<p align="center">
  <a href="https://insolencedev.github.io/streamstub/">
    <img src="docs/demo.gif" alt="Recorded Streamstub browser playground stepping through HTTP 429 retries, streamed SSE deltas, protocol events, mid-stream disconnects, and function calls." width="900" />
  </a>
</p>

## Quick start

Use Node.js 22.12 or newer. CI uses Node.js 24.

```sh
git clone https://github.com/InsolenceDev/streamstub.git
cd streamstub
npm ci --ignore-scripts
node bin/streamstub.js run examples/retry.json -- node examples/client.js
```

The [first step](examples/retry.json) returns HTTP 429 with an 800 ms retry hint. The [JavaScript client](examples/client.js) retries once. The second step waits 240 ms and sends six text chunks, 120 ms apart. A successful run prints the answer and confirms both requests.

```text
The build passed on retry.
streamstub: matched 2 step(s)
```

Now try a connection failure. This example deliberately exits with a nonzero code. The client receives `First few words` and never sees a completion event.

```sh
node bin/streamstub.js run examples/drop.json -- node examples/client.js
```

The [Python example](examples/client.py) uses the same fixture. With the Python `openai` package installed (tested with 2.40.0), run the following command.

```sh
node bin/streamstub.js run examples/retry.json -- python examples/client.py
```

## Test your own client

`run` starts a fresh server on a free loopback port. It sets `OPENAI_BASE_URL` to that server’s URL, including `/v1`, and `OPENAI_API_KEY` to `local-only` for the child process. Replace `node examples/client.js` with your test command. Make sure it honors both variables. **The child inherits other environment variables and can still access the network.** Use synthetic inputs and disable any provider fallbacks in your tests.

For example, with a reviewed checkout at `tools/streamstub` and your app’s dependencies installed, add this step to a GitHub Actions job.

```yaml
- name: Verify retry handling
  run: |
    npm ci --prefix tools/streamstub --omit=dev --ignore-scripts
    node tools/streamstub/bin/streamstub.js run tools/streamstub/examples/retry.json -- node test/retry.js
```

A successful child must consume all steps with no unexpected requests. Otherwise `run` exits **1**, even if a later request matched. A nonzero child exit code passes through. Invalid fixtures, arguments or launch errors exit **2**. Assert the final output in your own test. Matching a request alone cannot tell whether your app read the entire response.

For a running app, start a persistent server and set the app’s base URL to `http://127.0.0.1:4010/v1` with a dummy API key.

```sh
node bin/streamstub.js serve examples/function.json --repeat
```

The [function fixture](examples/function.json) first returns a call to `get_build` with arguments `{"branch":"main"}`. Your client handles the call and sends a second request to receive `All checks passed.` The stub never executes a function.

- `--repeat` loops over the steps. Omit it to receive HTTP 409 after the last match.
- `--port 0` chooses a free port. The server prints its base URL to stdout.
- `--quiet` silences request metadata on stderr. `GET /health` on the same port, outside `/v1`, shows the step count, next step and request count.

Supply each server option once. Use `--help` on its own to print usage. Missing commands, repeated options and mixed help invocations exit with code 2.

## Fixture reference

A fixture is a UTF-8 JSON object with 1–100 ordered steps. Each step describes one HTTP request, including a retry. Use either `chunks` for a successful response or `status` for an error.

```json
{
  "steps": [
    {
      "expect": { "api": "responses", "model": "stub", "stream": true, "contains": "build" },
      "chunks": ["Build", " complete."],
      "delayMs": 200,
      "intervalMs": 60
    }
  ]
}
```

| Field | Behavior |
| --- | --- |
| `expect` | Optional. Match any combination of `api` (`responses` or `chat`), exact `model`, boolean `stream` and case-sensitive `contains` within a single input or message text part. |
| `delayMs` | Wait before the first response bytes. Default 0. |
| `chunks` | 1–5,000 strings. Include spaces where needed. For ordinary JSON responses, the strings are joined and returned together. |
| `intervalMs` | Time between streamed chunks. Default 80 ms. |
| `tool` | Function name of 1–64 letters, digits, underscores or hyphens (ASCII). The joined chunks must parse as a JSON object. |
| `disconnectAfter` | Close the stream after this many chunks, before final events. Requires a streaming request. |
| `status` | Integer HTTP error status from 400 to 599. |
| `message` | Optional error text. |
| `retryAfterMs` | On errors, set `retry-after-ms` and `retry-after` (rounded up to whole seconds). The client decides when to retry. |

All time fields accept whole milliseconds from 0 to 60,000. Fixtures, recordings and request bodies each have a 2 MiB limit. Check a file with `node bin/streamstub.js check examples/retry.json`. Use `-` for a file read from stdin.

Send a JSON POST with a `model` and either `input` for `/v1/responses` or `messages` for `/v1/chat/completions`. Set `stream: true` for server-sent events (SSE). Each matching request reserves the next step as soon as its body is read, before any delay. An expectation mismatch returns HTTP 409 and leaves the step available. Give concurrent tests separate server instances when order matters.

## Inspect or import a stream

In the [playground](https://insolencedev.github.io/streamstub/), choose **Retry 429**, **Disconnect** or **Tool call**. Replay the fixture or advance one event at a time. Select an event to inspect its payload. **Show protocol events** reveals the surrounding wire messages. **Save JSON** downloads the fixture for the CLI. The preview uses the same [event generator](lib/wire.js) as the HTTP server and assumes the requested retry delay. Actual SDK timing can differ.

The preview streams by default. Set `expect.stream` to `false` for a JSON response. The API selector applies when a step omits `expect.api`. To download the full event stream for a request, inspect a streamed event and choose **Save SSE**. The browser preview supports up to 25,000 chunks across a fixture.

Choose **Open JSON or SSE** or import a recording from the command line.

```sh
node bin/streamstub.js import examples/example.sse > fixture.json
node bin/streamstub.js check fixture.json
```

Supply one complete text stream without HTTP headers. Responses recordings need a single text part and `response.completed`. Chat recordings need a single choice and `[DONE]`. The importer keeps text chunks and discards timing, IDs and model metadata. Use a hand-written fixture for tool calls or interrupted streams.

The playground processes files in the tab. The CLI binds to `127.0.0.1`. Request history and server logs omit prompts, headers and model names. **Review recordings and fixtures before sharing.** Output text and match rules may still contain private information, and your own client controls its logs.

## Use the Node.js library

```js
import assert from 'node:assert/strict'
import OpenAI from 'openai'
import { startStub } from './lib/server.js'

const stub = await startStub({
  steps: [{ expect: { api: 'responses', stream: true }, chunks: ['All ', 'clear.'] }],
})
try {
  const client = new OpenAI({ baseURL: stub.baseURL, apiKey: 'local-only', maxRetries: 0 })
  const stream = client.responses.stream({ model: 'stub', input: 'Check the build' })
  assert.equal((await stream.finalResponse()).output_text, 'All clear.')
  assert.deepEqual(stub.history.map((entry) => entry.status), [200])
  stub.assertDone()
} finally {
  await stub.close()
}
```

`startStub(fixture, { port, repeat, onRequest })` accepts an optional options object. `stub.history` returns a snapshot of the last 1,000 matched or mismatched requests. `stub.remaining` counts steps until the end. Use `assertDone()` with finite fixtures only.

## Scope and development

Streamstub models a subset of [Responses streaming events](https://platform.openai.com/docs/api-reference/responses-streaming) and [Chat Completions](https://platform.openai.com/docs/api-reference/chat). Each success produces one text message or one function call. Token counts are placeholders set to zero. The server does not perform inference, validate full provider schemas, authenticate callers or implement hosted tools.

```sh
npm test
npm run build
npm run test:browser
npm run dev
```

Open the [local playground](http://127.0.0.1:4206/). The browser suite uses installed Chrome, or Edge on Windows. Set `BROWSER_CHANNEL=chrome` to select Chrome explicitly. To exercise both endpoints with the Python SDK, run `node bin/streamstub.js run scripts/sdk.json -- python scripts/sdk.py`.

## Credits

Streamstub is an independent [MIT-licensed](LICENSE) project by [Insolence](https://github.com/InsolenceDev). It uses [eventsource-parser](https://github.com/rexxars/eventsource-parser) to read SSE. The fixture format, matching, replay engine, CLI and playground are implemented here. The integration tests exercise the official [JavaScript](https://github.com/openai/openai-node) and [Python](https://github.com/openai/openai-python) SDKs.

The playground bundles [Lucide](https://github.com/lucide-icons/lucide) icons and self-hosts [Manrope](https://fontsource.org/fonts/manrope) and [IBM Plex Mono](https://fontsource.org/fonts/ibm-plex-mono) via Fontsource. The static build includes the [third-party license notices](https://insolencedev.github.io/streamstub/credits.txt).
