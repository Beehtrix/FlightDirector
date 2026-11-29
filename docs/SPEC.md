# FlightDirector v1 Spec

FlightDirector is a Windows-first desktop app for running many Claude Code sessions at once, watching them work, and reviewing what they changed, without a VS Code window per session.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Flight** | One Claude Code session running in one folder (a repo or a worktree). |
| **Launch** | Starting one or more flights. A **saved launch** is a reusable batch. |
| **Board** | The main view: every flight, its status, and its terminal tiles. |
| **Houston** | An alert raised when a flight is blocked on the user. |
| **Constellation** | v2 swarm mode: several flights coordinating on one repo. |

## Goals (v1)

1. Launch batches of flights from saved launches or ad hoc, one click.
2. Run the real `claude` CLI in each flight, with full fidelity (slash commands, skills, auth, auto mode).
3. Show live status for every flight and get the user to the next flight that needs them in one keystroke.
4. Flexible layouts: 1, 2, 4, 8 tiles or custom, each switch one or two clicks.
5. Read-only git visibility (status, diffs, commits, PR) without opening an editor.
6. Flights survive closing the UI. Quitting stops everything cleanly.

## Non-goals (v1)

- Editing code in the app. Diffs and git are read-only.
- Git actions (stage, commit, merge, PR create). Claude does those.
- Multi-agent coordination on one repo (Constellation, v2).
- Remote or phone access (v2, via Tailscale).
- A unified approval queue. Approvals happen in each flight's terminal.
- macOS/Linux packaging. Code should not block it, but Windows is the only v1 target.

## Architecture

Three processes:

```
+-------------------+        spawns / stops        +---------------------------+
|  Electron main    | ---------------------------> |  Daemon (Node)            |
|  - window, tray   |                              |  - owns all PTYs          |
|  - toasts         | <------ HTTP + WebSocket --> |  - flight registry/state  |
|  - global hotkeys |        127.0.0.1 + token     |  - hook receiver          |
+---------+---------+                              |  - git watcher + queries  |
          |                                        |  - persistence            |
          | IPC (preload)                          +-------------+-------------+
+---------v---------+                                            |
|  Renderer (React) |  <------- WebSocket (same API) ------------+
|  - board, tiles   |                                            |
|  - git panel      |                              +-------------v-------------+
|  - launches UI    |                              |  claude (one per flight)  |
+-------------------+                              |  hooks POST to daemon     |
                                                   +---------------------------+
```

- **Daemon** is the source of truth. It owns every PTY and every flight's state. The UI is a view and can be closed, reloaded, or crash without affecting flights.
- **Electron main** starts the daemon if it is not running, owns the tray icon, toasts, and global hotkeys.
- **Renderer** talks to the daemon over WebSocket directly, so the same API can serve a phone client in v2.

### Lifecycle: Close vs Quit

| Action | Trigger | Effect |
| --- | --- | --- |
| **Close** | Window X button | Window hides. Daemon and flights keep running. Tray shows active count and a red dot if any flight needs the user. |
| **Open** | Tray click, app launch | Window shows and reattaches to the running daemon. |
| **Quit** | Tray menu "Quit FlightDirector", `Ctrl+Shift+Q` | Confirms if any flight is `working`. Stops every PTY, stops the daemon, exits. Each flight's folder, flags, and Claude session ID are already saved (see Resume). |
| **Resume** | Next app start after Quit, a crash, or a reboot | A banner lists the previous flights with "Resume all", a resume button per flight, and "Dismiss". Nothing restarts without asking. Resuming runs `claude --resume <sessionId>` in the same folder with the same flags. |

No autostart at login. No Windows service. No idle auto-shutdown. The daemon exists only between app start and Quit.

The daemon lives exactly as long as Electron main. Close only hides the window, so Electron main keeps running; Quit ends Electron main, which stops the daemon. If Electron main crashes, the daemon exits with it and the next start offers Resume. There is no reattach to an orphaned daemon in v1. If the daemon exits unexpectedly, Electron main says so and offers to restart it; the restarted daemon offers Resume.

- The daemon keeps `flights.json` in `userData`: every live flight with a session ID, plus previous flights still waiting to be resumed or dismissed. It is rewritten whenever a flight starts, exits, or gets its session ID, so a crash or reboot loses nothing resumable. A flight the user ends (for example with `/exit`) drops out of it; flights stopped by Quit stay in it.
- On Windows a ConPTY cannot be asked to exit gracefully, so Quit stops PTYs directly. Claude Code writes its transcript as it goes, so `--resume` picks up where the flight was.

### Terminal state

- Each flight's PTY output is mirrored into an `@xterm/headless` instance in the daemon.
- When a tile attaches, the daemon sends a snapshot via `@xterm/addon-serialize`, then streams live output.
- Tiles that are not visible detach and stop rendering. Their flights keep running. Reattaching is instant from the snapshot.

## Status model

States: `starting`, `working`, `needs-you`, `done`, `idle`, `exited`, `error`.

| Source | Transition |
| --- | --- |
| PTY spawned | -> `starting` |
| `SessionStart` hook | -> `idle` |
| `UserPromptSubmit` hook | -> `working` |
| `Notification` hook with `notification_type` `permission_prompt` | -> `needs-you` (raises Houston) |
| `PreToolUse` or `PostToolUse` hook while `needs-you` | -> `working` (the prompt was answered) |
| `Stop` hook | -> `done` |
| The user focuses a `done` flight | -> `idle` |
| PTY exit code 0 / non-zero | -> `exited` / `error` |

- `needs-you` means blocked: Claude cannot continue without the user. It raises Houston (toast, taskbar badge, tray dot).
- `done` means a run finished and the user has not looked at it yet, like an unread mark. It shows a badge on the board but raises no toast. Focusing the flight turns it into `idle`.
- Other notification types (for example `idle_prompt`, sent after Claude has waited about a minute) change nothing.
- Exited flights ignore hook events.
- Ordering for "next flight": `needs-you` first, then `done`, oldest first within each, skipping the focused flight. `idle` flights are not visited.

### Hook wiring

- The daemon spawns each flight with env vars `FD_FLIGHT_ID`, `FD_DAEMON_URL`, `FD_TOKEN`.
- Flight environments drop variables inherited from a parent Claude Code session (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_MESSAGING_*`, and similar) and `ELECTRON_RUN_AS_NODE`, so a flight never thinks it is a child session or runs as plain Node.
- Hooks are injected per flight with `claude --settings <generated-file>`. The user's global `~/.claude/settings.json` is never modified.
- Every event except `SessionStart` uses an `http` hook: Claude Code POSTs the hook JSON to `FD_DAEMON_URL/hooks/<flightId>` with `Authorization: Bearer $FD_TOKEN`. The token is read from the environment through `allowedEnvVars`, so the generated file holds no secret. No process is spawned per event.
- `SessionStart` does not deliver `http` hooks, so it uses one `command` hook: `curl` (shipped with Git for Windows and Windows 10+) posts stdin to the same URL with a short timeout, discards output, and always exits 0. Claude Code runs command hooks in Git Bash on Windows.
- Hook delivery must never block or break a session. If the daemon is unreachable, Claude Code reports the failed hook and continues.
- Every hook payload carries `session_id`, `transcript_path`, `cwd`, and `hook_event_name`. `Notification` adds `message` and `notification_type` (for example `permission_prompt`). `Stop` adds `last_assistant_message`. `SessionEnd` adds `reason`.
- Status is driven by `hook_event_name` and `notification_type`, never by parsing `message`. `message` is display text for the Houston toast only.
- The daemon records `session_id` from hook payloads for resume. `SessionStart` is the primary source; `SessionEnd` is the backup if the start event was missed.

## Layouts

- Docking via **dockview**: drag, split, tab, resize, pop out to a new window (another monitor).
- Presets: 1, 2, 4 (2x2), 8 (4x2). One click on the toolbar or `Ctrl+Alt+1/2/4/8`.
- Custom layouts can be saved, named, and switched from a dropdown. Last layout is restored on open. The daemon stores layouts as JSON in `userData`, next to launches.
- A flight can be shown in a tile or kept hidden in the flight list. Any flight can be dropped into any tile. A flight is in at most one tile; dropping it into another tile moves it, so two tiles never fight over one PTY's size.
- Board also has a compact **list view** (no live terminals) for scanning many flights.

## Git panel

- One shared panel on the right, following the focused flight.
- Collapsible and expandable like VS Code's sidebar: toggle with `Ctrl+Alt+B`, drag to resize, width remembered.
- Sections (each collapsible):
  - **Branch**: name, upstream, ahead/behind.
  - **Changes**: changed files tree (staged and unstaged). Click opens a Monaco diff editor in the panel or a popped-out tile.
  - **Commits**: recent commits on the branch vs its base, click for the commit diff.
  - **PR**: current branch's PR via `gh pr view --json`, with checks status and a link out.
- Read-only. Data from `git` and `gh` CLIs run by the daemon.
- Refresh on file changes (Node's recursive `fs.watch`, which on Windows is the OS change feed with no up-front scan of the tree; debounced 500ms; ignores `.git/objects`, `.git/logs`, `node_modules`, build output) and on every `Stop` hook. One watcher per repo, shared by its flights.

## Launches

- Managed in the UI. Stored as JSON in Electron `userData` (`%APPDATA%\FlightDirector`).
- **Saved launch**: a named list of flight templates. Launch all or pick a subset.
- **Ad hoc**: pick a folder (or several), optional prompt, go.
- Flight template fields:

```ts
interface FlightTemplate {
  name: string;            // display name, unique within the launch
  repoPath: string;        // absolute path to the repo
  worktree?: {             // optional isolated worktree
    branch: string;        // created from `base` if it does not exist
    base?: string;         // default: current HEAD of repoPath
  };
  prompt?: string;         // optional initial prompt
  claudeArgs?: string[];   // allowlisted flags only, see Security
  color?: string;          // tile accent, auto-assigned if omitted
}
```

- Worktrees are created under a configurable root (default `<repoParent>\.flights\<repo>\<name>`). Removing a worktree is an explicit action with a confirm and a dirty-tree warning.

## Notifications (Houston)

- Windows toast on `needs-you`, showing flight name and the hook message. Click focuses the app on that flight.
- Taskbar badge and tray red dot while any flight needs the user.
- Per-flight mute.

## Hotkeys (defaults, all rebindable)

| Keys | Action |
| --- | --- |
| `Ctrl+Alt+N` (global) | Focus the next flight that needs you |
| `Ctrl+Alt+Space` (global) | Show/hide FlightDirector |
| `Ctrl+K` | Flight switcher (fuzzy search) |
| `Ctrl+Alt+1/2/4/8` | Layout presets |
| `Ctrl+Alt+B` | Toggle git panel |
| `Ctrl+Shift+L` | New launch |
| `Ctrl+Shift+Q` | Quit (stop everything) |

FlightDirector replaces Electron's default menu. Keys a terminal needs, such as `Ctrl+R` (Claude's reverse history search) and `Ctrl+W` (delete the previous word), always go to the focused flight. Reload (`Ctrl+Shift+R`) and DevTools (`F12`) exist only in dev builds.

## Security

- Daemon binds to `127.0.0.1` only. A random token is generated per daemon run and required on every HTTP/WS request and hook POST. It is passed in memory: daemon to Electron main over stdout, main to the renderer through the preload, and to flights through `FD_TOKEN`. It is never written to disk, since the daemon never outlives Electron main.
- No telemetry.
- The daemon never runs commands from WebSocket input except: spawning `claude` in a configured folder, writing keystrokes to an existing PTY, and fixed read-only `git`/`gh` queries. No arbitrary shell endpoint.
- `claudeArgs` from the API are checked against an allowlist of flags and rejected otherwise. Flags that load config (`--settings`, `--mcp-config`, `--plugin-dir`, and the like) can run arbitrary commands through hooks or MCP servers, so they are never accepted. Initial allowlist: `--permission-mode <mode>`, `--model <name>`, `--add-dir <path>`. `--settings` and `--resume` are set by the daemon itself.

## Stack

- TypeScript (strict) everywhere, pnpm workspaces.
- Daemon: Node 22+, `node-pty`, `@xterm/headless`, `@xterm/addon-serialize`, `ws`, `zod`.
- UI: React, Vite, `@xterm/xterm` (+ fit, webgl addons), `dockview`, `monaco-editor` (diff only), Zustand for client state.
- Desktop: Electron, `electron-builder` (NSIS installer, added later; `pnpm build` only compiles the workspaces for now).
- Tests: Vitest. Lint/format: Biome.
- CI: local only (`pnpm verify` + a `pre-push` hook) while the repo is private. GitHub Actions on `windows-latest` once public.

## Repo layout

```
apps/
  desktop/        Electron main + preload (window, tray, toasts, hotkeys, daemon supervisor)
  ui/             React renderer (board, tiles, git panel, launches)
packages/
  daemon/         PTYs, flight registry, hook receiver, git service, persistence, API
  shared/         Protocol types and zod schemas shared by daemon and UI
docs/
  SPEC.md
```

## Milestones

| # | Milestone | Done when |
| --- | --- | --- |
| M0 | Skeleton | Daemon spawns one `claude` PTY; UI renders it in xterm and accepts input. |
| M1 | Many flights + layouts | N flights, dockview tiles, presets, saved layouts, hidden tiles reattach from snapshot, own app menu. Pop-out windows and the NSIS installer follow right after. |
| M2 | Status + Houston | Hook wiring, status badges, next-needs-you hotkey, toasts, tray dot. |
| M3 | Git panel | Collapsible shared panel, changes, Monaco diff, commits, PR. |
| M4 | Launches + worktrees | Saved and ad hoc launches in UI, optional worktree creation. |
| M5 | Lifecycle | Close vs Quit, daemon supervisor, resume after Quit. |
| v1 | Daily driver | Replaces the 8-Cursor-window workflow for a full week. |

## v2 (not in scope)

- **Constellation**: multiple flights on one repo, each in its own worktree, a shared board via an MCP server hosted by the daemon (`list_flights`, `post_note`, `what_is_everyone_doing`), conflict prediction with `git merge-tree`, and a merge queue.
- Phone/remote client over Tailscale.
- Optional Agent SDK flights with a unified approval queue.

## Verified in M0

- `claude --settings <file>` merges hooks with the other settings sources and does not modify `~/.claude/settings.json`.
- Spawning through `node-pty` resolves `claude.exe` (native install). The `claude.cmd` path (npm install, run through `cmd.exe` with escaped arguments) was proven with a fake npm-style shim.
- `node-pty` 1.1.0 loads under Electron 45 (Node 24) from its stock prebuild. No `@electron/rebuild` step is needed.
- Hook payload fields match current Claude Code. See Hook wiring for the observed fields.
