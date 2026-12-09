# FlightDirector

Windows-first desktop app for running many Claude Code sessions ("flights") at once, with a status board, flexible tiled terminals, launches (with optional git worktrees), missions led by a Flight Director, and a side panel with a Files view (with a simple editor) and a read-only Git view. Full spec: `docs/SPEC.md`. Read it before any non-trivial change.

## Architecture rules

- **The daemon is the source of truth.** It owns PTYs, flight state, hook events, git queries, and persistence. The UI renders daemon state and sends intents. Never put flight state that must survive a UI reload in the renderer.
- **UI close must never kill flights.** Only Quit stops the daemon and its PTYs. A stray error in the daemon (an uncaught exception or unhandled rejection once it has started) is logged and told to the board, and the daemon carries on.
- **All daemon/UI messages are defined once** in `packages/shared` as zod schemas with inferred types. Validate at the boundary on both sides.
- **No arbitrary command execution** from the API. The daemon only spawns `claude` (for flights; and, for Claude Code's sign-in, the fixed `claude auth status --json` and `claude auth login`, the second in a tile with no hooks; it never reads Claude Code's credentials), writes to existing PTYs, and runs fixed read-only `git`/`gh` queries with argument arrays (never shell strings; `git merge-tree --write-tree` for constellation conflict checks only adds unreachable objects). Its only git writes are `git worktree add` and `git worktree remove` for launches and missions; `git clone` into a new folder the user named, from an https or ssh URL the user gave (the URL after `--`, `GIT_ALLOW_PROTOCOL=https:ssh`, no submodules, no prompts; credentials stay with git's own helper); and when a Flight Director lands a mission the user started and approved, moving the base forward fast-forward only (`git merge --ff-only` in a checkout of it with no uncommitted changes, or `git update-ref` with the old value when it is checked out nowhere) and, once a mission has landed, the user has abandoned it, or its Director failed to start, `git branch -d` on that mission's own branches. Never a push, never a force, never a non-fast-forward move; all fixed argument arrays with validated branch names, with the repo's own git hooks, fsmonitor, and filter drivers off. A mission's agents may start flights only through `start_member`, for members of a plan the user approved in the app, within its member cap. Its only file writes are the clone's own new folder (and deleting it when that clone fails or is cancelled: the folder did not exist before the clone started), the Files view editor's saves (existing text files inside the flight's root, never in `.git`, refused if the file changed since it was read), deleting a forgotten mission's own log (`missions\<id>.jsonl` in its app data, for the validated id of a record being dropped), and, when `git worktree remove` has dropped a mission worktree but could not delete its folder, deleting that folder: only one inside the worktree folder for that repo, no longer listed by git, with no `.git` in it.
- **Never modify the user's global Claude config** (`~/.claude/settings.json`). Hooks are injected per flight via `claude --settings <generated file>`, and a constellation member's board, and the Assistant's tools, via `claude --mcp-config <generated file>`.
- Daemon binds `127.0.0.1` only and requires the per-run token on every request.
- The renderer has no Node access. OS-level actions (folder picker, toasts, opening links, opening the logs folder or a flight's folder (by flight id), opening a flight's folder in VS Code (by flight id: its own Code.exe, found on PATH or in its install folder, run with the folder as its only argument and no shell), opening the app's own `LICENSE.md` or `THIRD-PARTY-NOTICES.txt` (by a fixed name, from the app folder), pop-outs, hotkey registration, quitting, updates, and telling main the user took over from the Assistant) go through the preload's small IPC surface (and the preload gives the page one thing more: the path of a file dropped on a tile, from Electron's `webUtils`, nothing else of the file), and Electron main validates every message and its sender (only `https://github.com` links are opened, plus the one fixed donation link in `packages/shared/src/links.ts`, matched exactly).
- Electron main runs an installer only from this repo's newest GitHub release, downloaded over https from GitHub's public API and release downloads (the fixed repo, no account or token, redirects followed only to GitHub's own hosts) into a new private folder under temp, and only after it is the one installer there and its size and SHA-512 match that release's `update.json`, whose version matches the release tag. The page can never name a repo, a release, or a file.
- Hooks reach the daemon as Claude Code `http` hooks (plus one `curl` command hook for `SessionStart`, which has no `http` support). Hook delivery must never block or break a Claude session, and the generated settings file must never contain the token. Every flight sends `PermissionRequest` (it drives `needs-you`). It is the one hook that waits, for every flight: held (up to 600 seconds) while the user answers its card in the app, with Claude Code's own prompt shown in the tile meanwhile, where answering still works; any other outcome (the tile answers first, the turn ends, the flight exits, the time runs out) answers it with no decision. A mission flight's card is under its mission; any other flight's is at the top of the flight list, with Allow or Deny for that one call only: "Allow like this" and its rules exist only for a mission's flights, in that mission's record. A question to the user (`AskUserQuestion`) is never a card, nor is a request from a flight that has exited: both are answered at once with no decision. Only the user answers a permission, through the app's own routes; no MCP tool or flight token can, with the one written exception below (the Assistant in Full).
- The constellation board is an MCP server in the daemon (`/mcp/<flightId>`), reachable only with that flight's own hook token, read from `${FD_TOKEN}` in the generated MCP config, which must never contain a token. For members it reads flight state and keeps notes in memory. A mission's Director also gets its own tools there (plan, start and steer members, ownership, log, land), listed and answered only for the Director; none can approve a plan or a permission.
- **The Assistant's Full level is the one exception to "only the user answers a permission or approves a plan"**, and it is exactly this wide: the flight whose role is `assistant` only; only while the level the daemon holds is `full`, which the user alone turns on in Settings behind a confirm; through `answer_card`, `approve_plan`, `land_mission`, `abandon_mission`, and `set_settings` only, each calling the same function as the app's own route. Never in Limited, never for any other flight, never its own permission cards, never an "Assistant asks" card. It is never self-granted: no tool changes `assistant.enabled` or `assistant.mode`; `set_settings` refuses the `assistant` section and `hotkeys`; the level is held in the daemon's memory, starts Limited on every run, and changes only through `POST /assistant/level` (the app's token), never through a settings save (`PUT /settings` writes `assistant.mode` as the daemon holds it) and never from `settings.json`, which only records the choice so the board can ask the user once after a restart whether to keep Full; the daemon serves settings from memory after its first read; a start by the Assistant that reaches the app's data folder asks the user first; and the Assistant's own PreToolUse hook refuses its edits and shell commands that reach the app's data outside `assistant\` (`assistant-guard.ts`). Every tool call reads the level again, so Limited applies from the next call. Do not widen any of this without the owner saying so.
- **Window control for the Assistant** goes from the daemon to Electron main over the daemon process's own stdio (a JSON line on its stdout, the answer on its stdin): no listening socket, no DevTools port, no token. Main looks at (`capturePage`) and sends input to (`sendInputEvent`) the app's own windows only, and decides: `window_look` in either level; clicks, typing, keys, and scrolls in Full only (the daemon's gate, before main is asked). Controls marked `data-assistant-protected` (the Assistant's row, tile, tab, pop-out, cards, and notes, Settings' Assistant and Hotkeys pages, the warning before Full) refuse a click that would land on them and keys while they have focus; keys are an allowlist with no Ctrl, Alt, or function keys, so no app hotkey can be sent. The user's own input, or Stop on the banner, makes the Assistant's stand down. Mark any new control that could change the Assistant's power, stop it, or quit the app. The Assistant's flight (role `assistant`, at most one, in `%APPDATA%\FlightDirector\assistant\`) gets its own tools there instead, listed and answered only for it: they read the app's state (flights, missions, cards, settings, launches, a repo's issues), and act only through the services the app's own routes use (start a launch or a mission, type a prompt, stop or close a flight, remove an exited flight's worktree), within the limits in `packages/daemon/src/assistant-limits.ts`, decided by the daemon from the request and settings, never from what the Assistant says. Past a limit a request waits on an "Assistant asks" card; only the user answers one, through the app's own routes (no MCP tool or flight token can), and the Assistant never types into a flight that needs the user. Each action is written to `assistant-log.jsonl`.

## Conventions

- TypeScript strict, ESM, pnpm workspaces. Node 22.12+ (even releases).
- Windows is the primary target. Use `node:path` for paths, never hardcode `/`. Test path handling with drive letters and spaces.
- Shell examples and scripts in docs use PowerShell.
- Biome for lint and format. Vitest for tests.
- Code with restraint: no speculative abstractions, no unrequested refactors, no new dependencies without a reason stated in the commit message. A shipped dependency must be under a licence `scripts/notices.mjs` allows (MIT, ISC, BSD, Apache-2.0); FlightDirector itself is source-available under PolyForm Strict 1.0.0 (`LICENSE.md`).
- Prefer small, pure functions in the daemon (status transitions, layout math, git output parsing) and unit test them.
- Status transitions live in one reducer in `packages/daemon`. Do not set flight status anywhere else.
- Git panel is read-only. Do not add stage/commit/push actions. A mission's landing is the one daemon git write beyond worktrees, with the limits above; the Director's own merges are Claude running git in its own worktree.

## Commands

```powershell
pnpm install
pnpm hooks:install   # once per clone: pre-push runs pnpm verify
pnpm dev             # daemon + ui (vite) + electron; FD_DEV_CWD='C:\a;D:\b' optionally starts flights; $env:FD_PROFILE='dev' runs it beside the installed app with its own data
.\FlightDirector.cmd # what users double-click: build, then run the built app without vite
pnpm test            # vitest run
pnpm coverage        # vitest with v8 coverage: a summary, and an HTML report in coverage\; not part of verify
pnpm lint            # biome check
pnpm format          # biome check --write
pnpm typecheck       # tsc --noEmit in every workspace
pnpm verify          # lint + privacy check + typecheck + test + build, run before every commit
pnpm build           # compile every workspace
pnpm package         # release\dist\FlightDirector Setup <version>.exe + update.json (NSIS), with LICENSE.md and THIRD-PARTY-NOTICES.txt (scripts/notices.mjs; stops on a dependency licence it does not allow); slow, not part of verify
pnpm update-app      # on main with a clean tree only: verify, bump patch version (or pnpm update-app 1.0.0), commit chore(release), tag vX.Y.Z; the push starts the Release workflow
pnpm publish-release # run by the Release workflow (by hand only if it cannot): create the vX.Y.Z GitHub release from its CHANGELOG.md section, with the installer and update.json attached; installed apps update from it
pnpm icons           # redraw apps/desktop/assets (app, installer, and tray icons); commit the results
pnpm brand           # redraw docs/brand (mark, lockup, banner, social card) with Electron; Windows only
pnpm demo            # after pnpm build: isolated app (own --user-data-dir, temp demo repos, stand-in claude first on PATH); never touches %APPDATA%\FlightDirector
pnpm demo:drive      # the scripted tour over the DevTools port (mission, then flights); starts its own instance if pnpm demo is not running
pnpm site            # preview the website in site/ at http://127.0.0.1:4321 (images and brand served from docs/); keep it in step with the README; .github/workflows/pages.yml deploys it on push
pnpm demo:shots      # retake the README screenshots in docs/images from a fresh demo instance; look at each before committing
pnpm demo:load       # after pnpm build: how many flights at once (pnpm demo:load 10 50 100): time to working and done, memory, page long tasks; stand-in claude, so not real sessions' memory
gitleaks git --log-opts=--all  # optional secret scan of all history (and gitleaks dir . for the tree), from the repo root; .gitleaks.toml allowlists only the test fixtures; expect no findings
pnpm e2e             # smoke test of the built app with the stand-in claude: two flights reach done, one through needs-you; Windows only, not part of verify
```

- The repo must live on NTFS (or ReFS). pnpm workspaces need symlinks and junctions, which exFAT does not support.
- Workspace packages resolve to their TypeScript source through the `@fd/source` export condition for typecheck, Vite, and Vitest, and to `dist` at runtime. Each package has `tsconfig.json` (typecheck) and `tsconfig.build.json` (emit).
- Biome does not touch Markdown. Keep doc tables hand-formatted.
- `pnpm verify` and tests must never need a real `claude` or `gh`. Inject a fake PTY instead (see `packages/daemon/src/flights.test.ts`). The git service tests do run real `git` against a temporary repo (`packages/daemon/src/git.test.ts`), and set `GIT_CEILING_DIRECTORIES` where a folder must be outside any repo, since a temp folder can sit inside one.
- Run tests from the repo root (`pnpm test`). Running vitest inside a package directory resolves `@fd/shared` to its stale `dist` instead of its source.
- App data lives in `%APPDATA%\FlightDirector`: `layouts.json`, `flights.json`, `settings.json`, `launches.json`, `recent.json`, `worktree-repos.json`, `missions.json`, `missions\` (one `.jsonl` log per mission), `assistant.json` and `assistant\` (the Assistant's last session and the folder it runs in), `assistant-log.jsonl` (what the Assistant did), `window-state.json`, `hooks\`, and `logs\` (`daemon.log`). The dev app, `FlightDirector.cmd`, and the installed app all share it, so a dev build exits (and says why) while the installed app runs, unless `FD_PROFILE` is set: `FD_PROFILE=dev` gives a dev build its own `%APPDATA%\FlightDirector-dev`.

## Git

- Work directly on `main`. No feature branches, no pull requests.
- Small conventional commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`), one logical change each.
- Run `pnpm verify` and make sure it passes before every commit.
- Add user-facing changes to `CHANGELOG.md` under Unreleased. When releasing with `pnpm update-app`, first move them under the new version (commit that before the release, since it needs a clean tree), then push with `git push --follow-tags`.
- Every version gets a GitHub release, not only a tag, with the installer and `update.json` attached: installed apps update only from GitHub Releases. The pushed tag starts `.github/workflows/release.yml`: a `build` job with a read-only token builds both on GitHub's Windows runner, then an `attest-and-publish` job that installs nothing attests their build provenance and runs `pnpm publish-release` (as `node scripts/publish-release.mjs`). Watch it finish (`gh run watch`); run `pnpm publish-release` by hand only if the workflow cannot, and never upload a local build over the workflow's files.

## CI

- `pnpm verify` runs lint, the privacy check (no real email address or home folder in a tracked file, `scripts/privacy-check.mjs`), typecheck, tests, and build in that order and fails on the first error.
- A `pre-push` git hook runs `pnpm verify` so broken code never reaches origin. Install it with `pnpm hooks:install` (sets `core.hooksPath` to `.githooks`).
- GitHub Actions runs the same `pnpm verify` on `windows-latest` for every push to `main` and every pull request (`.github/workflows/ci.yml`, read-only, actions pinned to commit SHAs). Keep any workflow to fixed steps with the least permissions it needs, and pin new actions by SHA.

## Brand

- Follow `docs/BRAND.md`: the wall-of-screens mark, the FLIGHT DIRECTOR wordmark in Bahnschrift, and the Ops Black palette. Red is only for "needs you". No tagline.
- Brand artwork and icons are generated by `pnpm brand` and `pnpm icons`. Change the scripts, not the output files.

## Writing style for docs and UI copy

- Plain and direct. No emojis. No em dashes.
- Use the vocabulary from the spec consistently: flight, launch, board, Houston, constellation, Flight Director, mission, member, Assistant.
