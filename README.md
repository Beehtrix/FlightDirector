# FlightDirector

**Mission control for Claude Code.** Run a fleet of Claude Code sessions side by side, see at a glance which ones need you, and review what they changed, all from one window on Windows.

> **Status: pre-alpha, private.** Milestones M0 (skeleton) and M1 (many flights and layouts) are done. M2 (status and Houston), M3 (git panel), and M5 (lifecycle) are built and waiting for hands-on sign-off; M4 (launches and worktrees) is next. The full design is in [`docs/SPEC.md`](docs/SPEC.md).

## The problem

Running eight Claude Code sessions today means eight editor windows. Each one costs memory and screen space, and you have to keep checking them all to find the one that stopped to ask for permission. Most of your time goes on finding the window that needs you, not on the work itself.

FlightDirector replaces those windows with one **board**. Each session is a **flight**: the real `claude` CLI running in its own folder, with full fidelity (slash commands, skills, auth, permission modes). The board shows every flight's status, raises a **Houston** alert when a flight is blocked on you, and takes you to the next one with a single keystroke.

## What v1 does

| Feature | What you get |
| --- | --- |
| **Launches** | Start a batch of flights in one click, from a saved launch or ad hoc. Each flight can get its own git worktree. |
| **Board** | Live status for every flight: starting, working, needs you, done (finished, not yet seen), idle, exited. A compact list view for scanning many at once. |
| **Houston** | A Windows toast, taskbar badge, and tray dot when a flight needs you. `Ctrl+Alt+N` jumps to the next one from anywhere. |
| **Layouts** | 1, 2, 4, or 8 terminal tiles, or your own saved layouts. Drag, split, tab, and pop tiles out to another monitor. |
| **Git panel** | Read-only branch, changes, Monaco diffs, commits, and PR checks for the focused flight. |
| **Close vs Quit** | Closing the window keeps every flight running. Quit stops them cleanly and offers to resume each session next time. |

FlightDirector does not edit code, stage, commit, or open PRs. Claude does that inside each flight. The app is for watching, approving, and reviewing.

## How it works

```
+-------------------+        spawns / stops        +---------------------------+
|  Electron main    | ---------------------------> |  Daemon (Node)            |
|  window, tray,    |                              |  owns every PTY           |
|  toasts, hotkeys  | <------ HTTP + WebSocket --> |  flight state + status    |
+---------+---------+        127.0.0.1 + token     |  hook receiver            |
          | preload                                |  git queries              |
+---------v---------+                              +-------------+-------------+
|  Renderer (React) | <------- WebSocket ----------------------- |
|  board, tiles,    |                                            |
|  git panel        |                              +-------------v-------------+
+-------------------+                              |  claude, one per flight   |
                                                   |  hooks POST to daemon     |
                                                   +---------------------------+
```

- **The daemon is the source of truth.** It owns every terminal (through `node-pty`) and mirrors each one into a headless xterm. The UI can be closed, reloaded, or crash without touching a flight. When a tile reattaches, it gets a serialized snapshot and then live output, so nothing is lost or repeated.
- **Status comes from Claude Code hooks, not screen scraping.** Each flight starts with `claude --settings <generated file>`, whose hooks POST every event straight to the daemon over HTTP. No helper process runs per event, and the file holds no secrets. Your global `~/.claude/settings.json` is never modified.

| Event | Flight status |
| --- | --- |
| PTY spawned | `starting` |
| `SessionStart` | `idle` |
| `UserPromptSubmit` | `working` |
| `Notification` (permission prompt) | `needs-you` (raises Houston) |
| Tool use after a permission prompt | `working` |
| `Stop` | `done` until you look at it, then `idle` |
| PTY exits 0 / non-zero | `exited` / `error` |

## Security model

- The daemon listens on `127.0.0.1` only. A random token is generated for each run, kept in memory, and required on every HTTP, WebSocket, and hook request.
- The API cannot run arbitrary commands. The daemon only spawns `claude`, writes keystrokes to existing terminals, and runs fixed read-only `git` and `gh` queries with argument arrays (never shell strings).
- Extra `claude` arguments go through an allowlist (`--permission-mode`, `--model`, `--add-dir`). Flags that load config, such as `--settings` or `--mcp-config`, are rejected because they could run commands through hooks.
- Flights do not inherit environment variables from a parent Claude Code session.
- No telemetry.

## Getting started (development)

### Requirements

- Windows 10 or 11
- Node.js 22 or later
- pnpm 10 (`corepack enable` picks up the pinned version)
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installed and signed in, with `claude` on your `PATH`
- The repo on an **NTFS or ReFS** drive. pnpm workspaces need symlinks and junctions, which exFAT does not support.

### Run it

Double-click **`FlightDirector.cmd`** in the repo folder. It installs dependencies on first run, builds (a few seconds), and opens the app. Click **+ Flight** to start a flight in any folder. Closing the window keeps your flights running in the tray; quit from the tray menu or with `Ctrl+Shift+Q`, and the next start offers to resume them. For a desktop icon, right-click the file and choose **Send to > Desktop (create shortcut)**.

A real installer (`FlightDirector Setup.exe`) comes after M1.

### Develop

```powershell
git clone https://github.com/TMHSDigital/FlightDirector.git
cd FlightDirector
pnpm install
pnpm hooks:install          # once per clone: pre-push runs pnpm verify

pnpm dev                    # daemon + UI (Vite, hot reload) + Electron

# Optional: start flights in these folders on launch (separate with ;)
$env:FD_DEV_CWD = 'C:\path\to\repo-a;D:\path\to\repo-b'
pnpm dev
```

### Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Builds the Node packages, starts the Vite dev server, and launches Electron. |
| `pnpm test` | Runs the Vitest suite. Never needs a real `claude` binary. |
| `pnpm lint` / `pnpm format` | Biome check, or check and fix. |
| `pnpm typecheck` | `tsc --noEmit` in every workspace. |
| `pnpm build` | Compiles every workspace. The NSIS installer comes later. |
| `pnpm verify` | Lint, typecheck, test, and build, stopping at the first failure. Run before every commit. |

## Repo layout

```
apps/
  desktop/    Electron main and preload: window, daemon supervisor
  ui/         React renderer: board, tiles, git panel, launches
packages/
  daemon/     PTYs, flight registry, hook receiver, git service, HTTP and WebSocket API
  shared/     Every daemon/UI message as a zod schema with inferred types
docs/
  SPEC.md     The v1 spec
```

## Roadmap

| # | Milestone | State | Done when |
| --- | --- | --- | --- |
| M0 | Skeleton | Done | The daemon spawns one `claude` PTY; the UI renders it and accepts input. |
| M1 | Many flights + layouts | Done | N flights, dockview tiles, presets, saved layouts, hidden tiles reattach from snapshot. |
| M2 | Status + Houston | Built, in review | Hook wiring, status badges, next-needs-you hotkey, toasts, tray dot. |
| M3 | Git panel | Built, in review | Collapsible shared panel, changes, Monaco diff, commits, PR. |
| M4 | Launches + worktrees | Next | Saved and ad hoc launches in the UI, optional worktree creation. |
| M5 | Lifecycle | Built, in review | Close vs Quit, daemon supervisor, resume after Quit. |
| v1 | Daily driver | Planned | Replaces an eight-editor-window workflow for a full week. |

**After v1:** Constellation, where several flights coordinate on one repo through a shared board, with conflict prediction and a merge queue. Also phone access over Tailscale.

## Contributing

The project is private and developed directly on `main` with small conventional commits (`feat:`, `fix:`, `docs:`, and so on). Every commit must pass `pnpm verify`, and the pre-push hook enforces it. Read [`CLAUDE.md`](CLAUDE.md) for the architecture rules and conventions, and [`docs/SPEC.md`](docs/SPEC.md) before any non-trivial change.

## Stack

TypeScript (strict, ESM), pnpm workspaces, Electron, React, Vite, node-pty, xterm.js, dockview, Monaco, zod, Vitest, Biome.

No license has been chosen yet. All rights reserved.
