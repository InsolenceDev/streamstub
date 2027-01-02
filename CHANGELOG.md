# Changelog

All notable changes to **streamstub** are documented in this file.

## [Unreleased]

### Added
- Animated dark-card hero banner (`docs/hero.svg`) illustrating HTTP 429 retry backoff and streamed SSE chunks with `prefers-reduced-motion` support.
- Recorded interactive browser playground walkthrough (`docs/demo.gif`) and Open Graph social preview card (`docs/social-preview.png`).
- `SECURITY.md`, `CHANGELOG.md`, and SHA-pinned GitHub Release workflow (`.github/workflows/release.yml`) producing verified release archives and `SHA256SUMS.txt`.

### Changed
- Upgraded `README.md` with status badges, hero visual, and animated playground walkthrough while preserving all CLI, fixture, library, and development references.

## [1.0.0]

### Added
- Local HTTP stub server and Node.js library (`startStub`) supporting OpenAI `/v1/responses` and `/v1/chat/completions` streaming and JSON responses.
- CLI (`streamstub serve`, `run`, `check`, `import`) with deterministic step matching, HTTP 429 retry headers, mid-stream disconnects, and streamed function-call argument deltas.
- Offline browser playground (`dist/`) with step-by-step replay, payload inspection, protocol event toggle, and JSON/SSE import & export.
- Unit and official OpenAI SDK integration test suite (`npm test`), Playwright + axe-core browser verification (`npm run test:browser`), and GitHub Pages CI workflow.
