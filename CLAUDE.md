# FlightDirector

Windows-first desktop app for running many Claude Code sessions ("flights") at once, with a status board, flexible tiled terminals, and a read-only git panel. Full spec: `docs/SPEC.md`. Read it before any non-trivial change.

## Architecture rules

- **The daemon is the source of truth.** It owns PTYs, flight state, hook events, git queries, and persistence. The UI renders daemon state and sends intents. Never put flight state that must survive a UI reload in the renderer.
- **UI close must never kill flights.** Only Quit stops the daemon and its PTYs.
- **All daemon/UI messages are defined once** in `packages/shared` as zod schemas with inferred types. Validate at the boundary on both sides.
- **No arbitrary command execution** from the API. The daemon only spawns `claude`, writes to existing PTYs, and runs fixed read-only `git`/`gh` queries with argument arrays (never shell strings).
- **Never modify the user's global Claude config** (`~/.claude/settings.json`). Hooks are injected per flight via `claude --settings <generated file>`.
- Daemon binds `127.0.0.1` only and requires the per-run token on every request.
- `fd-hook` must stay tiny, exit fast, and always exit 0. It must never block or break a Claude session.

## Conventions

- TypeScript strict, ESM, pnpm workspaces. Node 22+.
- Windows is the primary target. Use `node:path` for paths, never hardcode `/`. Test path handling with drive letters and spaces.
- Shell examples and scripts in docs use PowerShell.
- Biome for lint and format. Vitest for tests.
- Code with restraint: no speculative abstractions, no unrequested refactors, no new dependencies without a reason stated in the PR.
- Prefer small, pure functions in the daemon (status transitions, layout math, git output parsing) and unit test them.
- Status transitions live in one reducer in `packages/daemon`. Do not set flight status anywhere else.
- Git panel is read-only in v1. Do not add stage/commit/push actions.

## Commands

Not scaffolded yet. Once M0 lands, document here:

```powershell
pnpm install
pnpm dev          # daemon + ui + electron
pnpm test
pnpm lint
pnpm build        # NSIS installer via electron-builder
```

## Git

- Branch per milestone or feature: `m0-skeleton`, `m2-status-hooks`, `fix/<thing>`.
- Conventional commit messages (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`).
- Keep PRs scoped to one milestone item.

## Writing style for docs and UI copy

- Plain and direct. No emojis. No em dashes.
- Use the vocabulary from the spec consistently: flight, launch, board, Houston, constellation.
