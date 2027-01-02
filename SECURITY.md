# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` | Yes |

## Security model

- **Loopback binding**: `streamstub serve` and `streamstub run` bind strictly to `127.0.0.1` and do not expose a public network listener.
- **Child process scope**: `streamstub run` sets `OPENAI_BASE_URL` and a dummy `OPENAI_API_KEY` for the child command, but the child inherits the rest of the environment and is not network-sandboxed. Use synthetic fixtures and disable fallback endpoints in tests.
- **Input bounds**: Fixtures, SSE recordings, and HTTP request bodies are capped at 2 MiB, with bounded step and chunk counts. Request history and logs omit prompts, headers, and model names.
- **Browser playground**: Processes all fixtures and SSE files locally in the browser tab without outbound network requests.

## Reporting a vulnerability

If you discover a security vulnerability in `streamstub` (for example, request-handling denial of service, SSE parser issues, or accidental data leakage in server logs or playground output), please report it privately via GitHub Security Advisories on the `InsolenceDev/streamstub` repository rather than opening a public issue.

Please include:

- Affected `streamstub` version and Node.js / OS environment
- Minimal reproduction steps, fixture JSON, or SSE recording
- Expected vs. observed behavior

We aim to acknowledge reports within 72 hours and publish a fix promptly once verified.
