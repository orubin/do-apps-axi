# do-apps-axi

An AXI CLI (see SPEC.md) for DigitalOcean App Platform. Read-only. TypeScript in `src/`, one file per concern:
`api.ts` (HTTP client, app lookup), `logs.ts` (parse and group log lines), `redact.ts`, `commands.ts`, `cli.ts` (help text, wiring).

- `npm run check` must pass before any commit: build, the SKILL.md and the plugin bundle are up to date, all tests.
- `plugin/do-apps-axi.mjs` and `skills/do-apps-axi/SKILL.md` are generated (`npm run build:plugin`, `npm run build:skill`). Commit them, never edit them.
- Tests run the built CLI against `test/fake/server.mjs`, a fake of the App Platform API with made-up apps. Never add real logs, app names, domains, ids or tokens to fixtures.
- Every new output path: TOON via the returned object, a definite empty state, `help` lines with real arguments, free text through `redact()`.
- Never print the token, never add a write call (POST, PUT, PATCH, DELETE) to the API client.
