<p align="center"><img src="docs/brand/banner.png" alt="FlightDirector" width="860"></p>

<p align="center">Run many Claude Code sessions side by side on Windows. See at a glance which one needs you, jump to it, and review what each one changed.</p>

<p align="center"><a href="#everyday-use">Everyday use</a> · <a href="#getting-started-development">Getting started</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="docs/SPEC.md">Spec</a> · <a href="docs/BRAND.md">Brand</a></p>

![The board: four flights in tiles. billing-api needs you (red), web-dashboard is working, and the other two are idle. The side panel shows the focused flight's files.](docs/images/board.png)

> **Version 1.5, private.** Windows 10 and 11. Every milestone through v1 is done (see [What v1 does](#what-v1-does)). 1.1 added Constellation (several flights on one repo at once), 1.2 added tooltips and a guide to the app (`F1`), 1.3 a clearer Launch dialog and flight row actions, 1.4 missions, led by a Flight Director, and 1.5 goal templates and per-repo starting values for missions. The installed version is shown under **Settings**, and the full design is in [`docs/SPEC.md`](docs/SPEC.md).

## The problem

Running eight Claude Code sessions today means eight editor windows. Each one costs memory and screen space, and you have to keep checking them all to find the one that stopped to ask for permission. Most of your time goes on finding the window that needs you, not on the work itself.

FlightDirector replaces those windows with one **board**. Each session is a **flight**: the real `claude` CLI running in its own folder, with full fidelity (slash commands, skills, auth, permission modes). The board shows every flight's status, raises a **Houston** alert when a flight is blocked on you, and takes you to the next one with a single keystroke.

![Demo: one flight from Recent, then two side by side, a saved launch of four where one turns red and is answered in its tile, and eight flights on one board.](docs/images/demo.gif)

*Approve a flight that needs you, watch it work, then browse its files and review the diff, without leaving the board. (The wait while Claude works is sped up.)*

## What v1 does

| Feature | What you get |
| --- | --- |
| **Launches** | Start flights in several folders at once, or a saved launch, with an optional first prompt (shared, or one per flight), permission mode, model, and extra folders Claude may use. Saved launches are also one-click buttons in the sidebar, and **Recent** lists the last 10 folders you started flights in, each one click to start again. Each flight gets a name (which you can change later) and an accent color on its tab, and can run in its own git worktree on its own branch. |
| **Board** | Live status for every flight: starting, working, needs you, done (finished, not yet seen), idle, exited, error (crashed). A compact list view for scanning many at once, which can also send one follow-up prompt to several idle or finished flights. A flight whose hooks never reach FlightDirector says so. |
| **Houston** | A Windows toast, taskbar badge, and tray dot when a flight needs you, and a toast when one crashes. The tray menu lists the flights that need you or finished. `Ctrl+Alt+F12` jumps to the next one from anywhere. |
| **Layouts** | 1, 2, 4, or 8 terminal tiles, or your own saved layouts. Drag, split, and tab tiles, or pop a flight out into its own window on another monitor. Find in a tile's scrollback, and pick the font size for tiles, diffs, and the editor. |
| **Side panel** | **Files**: the focused flight's folder as a tree with git colors and a **Go to file** box; click a file to open it in a simple editor. **Git**: read-only branch, changes, the branch's whole change since its base, Monaco diffs, commits, and PR checks. |
| **Close vs Quit** | Closing the window keeps every flight running. Quit stops them cleanly and offers to resume each session next time, all at once or one by one. |
| **Missions** (1.4) | Give a Flight Director a repo and a goal. It plans a crew, starts each member in its own worktree once you approve the plan, keeps members out of each other's files, brings every permission to you as a card, merges and tests the work, and lands it on your base branch, fast-forward only and never pushed. |
| **Updates** | Build a new version with one command; the installed app shows **Update ready** and updates itself from Settings, after checking the installer and that no other user can change its folder. |

FlightDirector is not an IDE, and it does not stage, commit, or open PRs. Claude does that inside each flight. The app is for watching, approving, and reviewing, with a simple editor for quick fixes of your own.

### Screenshots

| | |
| --- | --- |
| ![Files view: the flight's folder as a tree with git colors, and a file open in the editor](docs/images/files.png) | ![Git panel: branch, changes, and commits, with a Monaco diff open next to the terminals](docs/images/git.png) |
| **Files**: the focused flight's folder with git colors. Click a file to open it in a simple editor; `Ctrl+S` saves. | **Git**: branch, changes, and commits. Click a change for a read-only diff. |

![List view: every flight with its status, time in that status, the permission message when blocked, and its folder](docs/images/list.png)

**List view** (`Ctrl+Alt+L`): every flight at a glance, most urgent first, with the permission message when one is blocked and the start of Claude's last message when a run has finished.

The screenshots use demo projects. Claude Code's account line (plan and organization) is removed from them.


## Everyday use

| Keys or action | What it does |
| --- | --- |
| **+ Flight** | Start a flight in a folder you pick. |
| **Launch** or `Ctrl+Shift+L` | Pick several folders (or a saved launch), tick the ones to start, add an optional first prompt (or give a flight its own with the **Prompt** button on its row), permission mode, model, and **Extra folders** Claude may use (`--add-dir`), then **Launch**. **Save launch** keeps the set for next time. The board shows the launched flights. Tick **Worktree** on a row to run that flight in its own git worktree: a new branch starts from **From** (HEAD if empty), an existing branch is checked out, and launching again reuses the worktree. |
| A saved launch under **Launch** in the sidebar | Start all of its flights in one click, without opening the Launch dialog. |
| **Mission** in the Launch dialog | Give a **Flight Director** a repo and a goal. It plans a crew of members (one or several, each with a task and the files it owns) and shows you the plan; nothing starts until you click **Approve**. Then it starts each member in its own worktree on its own branch. Members cannot edit each other's files, and every permission they need comes to you as a card in the app. When the crew is done, the Director merges their work, runs the tests, and lands it on your base branch, fast-forward only and never pushed, then cleans up the worktrees and branches. Click the mission's name in the sidebar for its view: plan, crew, permissions, and a log of every step. **Advanced** sets the base branch, permission mode, model, crew size, test command, and lets you write the crew yourself; **Save mission** keeps it for one click. |
| **Remove worktree** on an exited flight | Deletes that flight's worktree folder after a confirm, and warns first if it has uncommitted changes. The branch is kept. |
| Click or drag a flight in the list | Show it in the active tile, or drop it on any tile or edge. |
| **Pop out** on a flight in the list | Open it in its own window, for example on another monitor. Close that window to bring it back. |
| **Stop**, **Resume**, **Start again**, **Close** on a flight in the list | Stop ends a running flight (it stays resumable). Resume restarts an exited flight with its conversation, in the same tile. Start again starts an exited flight that had no conversation to resume (for example one that exited at sign-in), with the same folder and options. Close removes an exited flight; **Clear exited** at the foot of the list removes them all. |
| **Rename** on a flight in the list | Give it a name for its tab, switcher, pop-out, and toasts, for example to tell apart two flights in one folder. Clear the name to go back to the folder name. |
| **Mute** on a flight in the list | No toast, taskbar badge, tray dot, or tray menu item for it; its tile still turns red. |
| Resume banner after a restart | **Resume** or **Dismiss** each previous flight, or **Resume all** and **Dismiss all**. Nothing restarts without asking. |
| `Ctrl+Alt+1/2/4/8` | Switch to a 1, 2, 4, or 8 tile layout. |
| `Ctrl+Alt+K` | Go to a flight by typing part of its name or folder. |
| `Ctrl+Alt+F12` (from any app) | Jump to the next flight that needs you, then to finished runs you have not seen. |
| `Ctrl+Alt+B` | Show or hide the side panel (Files and Git). |
| `Ctrl+Alt+E` | Show the Files view: the flight's folder as a tree. Type part of a path in **Go to file** to open a file without expanding folders. Click a file to open it in a simple editor; `Ctrl+S` saves. If Claude changed the file since you opened it, the save stops and asks: reload it, or overwrite with yours. |
| `Ctrl+Alt+L` | Switch between the tiles and a compact list of every flight. In the list, tick flights, write a prompt above the table, and **Send** (or `Ctrl+Enter`) to type it into each one that is idle or done; the others are skipped and named. |
| Select text in a tile, `Ctrl+C` | Copy it. With nothing selected, `Ctrl+C` goes to Claude as usual (it interrupts). Paste text with `Ctrl+Shift+V`; `Ctrl+V` goes to Claude, which uses it to paste images. |
| `Ctrl+Alt+F` | Find in the focused tile's or pop-out's scrollback: Enter for next, Shift+Enter for previous, Esc to close. |
| `Ctrl+Alt+Space` (from any app) | Hide FlightDirector if it is in front, otherwise bring it forward. |
| Window X | Hide to the tray. Flights keep running. |
| `Ctrl+Shift+Q` or tray menu Quit | Stop every flight and exit; asks first if any flight is working or a file you are editing has unsaved changes. |
| **?** at the bottom right of the sidebar, or `F1` | A guide to the whole app: what each status dot means, launches, worktrees, missions, layouts, Files and Git, and your hotkeys. Rest the pointer on any control that is not obvious for a tooltip. |
| **Settings** (bottom of the sidebar) | Version, updates, toasts for finished runs, font size, where launch worktrees go, the launch worktrees still on disk (each with **Remove**), what new missions start with (members at most, permission mode, model), **Open logs folder**, and hotkeys. **Update ready** appears there when a new build is available. |

Status dots: red means a flight is blocked on you (a permission prompt, a question from Claude, or an MCP server asking for input) and raises a toast; green means a run finished and you have not looked at it yet; pulsing blue means working; a hollow ring means idle; grey means starting, and a dimmer grey that it has exited; amber means the flight's `claude` process crashed, which raises one toast.

Change any of these under **Settings**, at the bottom of the sidebar. Keys a terminal needs, such as `Ctrl+R`, `Ctrl+W`, and `Ctrl+K`, always go to the focused flight, so a hotkey needs two of Ctrl, Alt, and Shift, or a function key.

## How it works

```
+-------------------+        spawns / stops        +---------------------------+
|  Electron main    | ---------------------------> |  Daemon (Node)            |
|  windows, tray,   |                              |  owns every PTY           |
|  toasts, hotkeys, | <------ HTTP + WebSocket --> |  flight state + status    |
|  updates          |                              |  persistence              |
+---------+---------+        127.0.0.1 + token     |  hook receiver            |
          | preload                                |  git queries, worktrees   |
+---------v---------+                              +-------------+-------------+
|  Renderer (React) | <------- WebSocket ----------------------- |
|  board, tiles,    |                                            |
|  side panel       |                              +-------------v-------------+
+-------------------+                              |  claude, one per flight   |
                                                   |  hooks POST to daemon     |
                                                   +---------------------------+
```

- **The daemon is the source of truth.** It owns every terminal (through `node-pty`) and mirrors each one into a headless xterm. The UI can be closed, reloaded, or crash without touching a flight. When a tile reattaches, it gets a serialized snapshot and then live output, so nothing is lost or repeated.
- **Status comes from Claude Code hooks, not screen scraping.** Each flight starts with `claude --settings <generated file>`, whose hooks POST every event straight to the daemon over HTTP. No helper process runs per event, and the file holds no secrets. Your global `~/.claude/settings.json` is never modified.

| Event | Flight status |
| --- | --- |
| PTY spawned | `starting` |
| First `SessionStart` | `idle` (later ones, after `/clear`, a resume, or compaction, change nothing) |
| `UserPromptSubmit` | `working` |
| `Notification` (permission prompt, or an MCP server asking for input) | `needs-you` (raises Houston) |
| `Notification` (`idle_prompt`, Claude's prompt has waited about a minute) | `done`, if the flight was still working or needed you (a turn you interrupted with Esc sends no `Stop`) |
| `PreToolUse` for `AskUserQuestion` (Claude asks you a question) | `needs-you` (raises Houston) |
| Tool use after a prompt or question | `working` |
| `Stop` | `done` until you look at it, then `idle` |
| PTY exits 0 / non-zero | `exited` / `error` |
| **Stop** in the flight list | `exited` (shown as stopped, and resumable) |

## Security model

- The daemon listens on `127.0.0.1` only. A random token is generated for each run, kept in memory, and required on every HTTP and WebSocket request. Each flight gets its own random hook token instead, which opens only that flight's hook endpoint.
- The API cannot run arbitrary commands. The daemon only spawns `claude`, writes keystrokes to existing terminals, and runs fixed read-only `git` and `gh` queries with argument arrays (never shell strings). Its only git writes are `git worktree add` and `git worktree remove` for launches and missions, and, when a Flight Director lands a mission you started and approved, moving your base branch forward fast-forward only (your checkout of it only when it has no uncommitted changes) and deleting that mission's own merged branches. Never a push, never a force, with branch names checked so they can never be read as options. Only you answer a permission prompt, in the app or the flight's tile; no agent can.
- A mission's board is an MCP server in the daemon that answers only each flight's own token, which Claude Code reads from the flight's environment, so the generated config holds no token. The Director's tools are only for the Director, and none of them can approve a plan or a permission: those are yours, in the app.
- Its only file writes are the Files view editor's saves: an existing text file inside the flight's folder, never in `.git`, refused if the file changed since it was read.
- Extra `claude` arguments go through an allowlist (`--permission-mode`, `--model`, `--add-dir`). Flags that load config, such as `--settings` or `--mcp-config`, are rejected because they could run commands through hooks.
- Flights do not inherit environment variables from a parent Claude Code session.
- The page has no Node access. Folder pickers, toasts, links out, pop-outs, and updates go through a small set of messages that Electron main checks, along with the window that sent each one. It opens only `https://github.com` links, and installs an update only from the chosen builds folder after checking the installer's size and SHA-512, and only if no other user of the PC can change that folder. It runs a private copy of the installer, checked again just before it starts. `pnpm package` makes `release\dist` private each time.
- No telemetry.

## Getting started (development)

### Requirements

- Windows 10 or 11
- Node.js 22.12 or later, on an even release (22, 24, or 26 and up). The toolchain (Vite, Vitest, Electron) needs it.
- pnpm 10 (`corepack enable` picks up the pinned version, 10.34.9)
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installed and signed in, with `claude` on your `PATH`
- [Git for Windows](https://git-scm.com/download/win). Claude Code on Windows needs it already; FlightDirector uses its `git` for the git panel and its `curl` for one hook.
- Optional: the [GitHub CLI](https://cli.github.com/) (`gh`), signed in, for the git panel's pull request section.
- The repo on an **NTFS or ReFS** drive. pnpm workspaces need symlinks and junctions, which exFAT does not support.

### Run it

Double-click **`FlightDirector.cmd`** in the repo folder. It installs dependencies on first run, builds (a few seconds), and opens the app. After pulling changes that add dependencies, run `pnpm install` once if the build fails. Click **+ Flight** to start a flight in any folder. Closing the window keeps your flights running in the tray; quit from the tray menu or with `Ctrl+Shift+Q`, and the next start offers to resume them. For a desktop icon, right-click the file and choose **Send to > Desktop (create shortcut)**.

### Install

Build the installer with `pnpm package`, then run `release\dist\FlightDirector Setup <version>.exe`. It installs for your user only (no admin rights) and adds Start menu and desktop shortcuts. The installed app needs no repo, Node, or pnpm; it still needs Claude Code and Git for Windows. The app, installer, taskbar, and tray use the FlightDirector mark (a wall of screens, one flagged red; see [`docs/BRAND.md`](docs/BRAND.md)). The installer is not code-signed yet, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**.

### Update

First move the notes under **Unreleased** in [`CHANGELOG.md`](CHANGELOG.md) to a heading for the new version and commit that. Then run `pnpm update-app` with a clean working tree. It runs `pnpm verify`, bumps the patch version (0.1.1 to 0.1.2), or sets the version you give it (`pnpm update-app 1.0.0` for a minor or major release, which must be higher), commits that as `chore(release): 0.1.2` and tags it `v0.1.2` (neither is pushed; use `git push --follow-tags`), and builds the installer. The installed app watches `release\dist`, so **Update ready** appears at the bottom of its sidebar within seconds. Open **Settings** and choose **Restart to update**: it checks the installer, quits (running flights are offered for resume), installs silently, and reopens. Settings also shows the version, checks on demand, and can point at a different builds folder. That folder must be one no other user of the PC can change, or the update is refused; a folder on a second drive usually is shared through the drive's default permissions. Make it private once in PowerShell (see [`docs/SPEC.md`](docs/SPEC.md), Updates):

```powershell
icacls 'D:\builds' /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
```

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

# Optional: run beside the installed app, with its own data in %APPDATA%\FlightDirector-dev
$env:FD_PROFILE = 'dev'
pnpm dev
```

The dev app and the installed app share `%APPDATA%\FlightDirector` unless `FD_PROFILE` is set, so without it a dev build exits while the installed app is running (it says so in the console) and the installed window comes forward.

### Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Builds the Node packages, starts the Vite dev server, and launches Electron. |
| `pnpm test` | Runs the Vitest suite. Needs `git`; never needs `claude` or `gh`. |
| `pnpm lint` / `pnpm format` | Biome check, or check and fix. |
| `pnpm typecheck` | `tsc --noEmit` in every workspace. |
| `pnpm build` | Compiles every workspace. |
| `pnpm package` | Builds `release\dist\FlightDirector Setup <version>.exe` (NSIS) and `update.json`. Not part of `pnpm verify`. |
| `pnpm update-app [x.y.z]` | Verify, bump the patch version (or set the higher version given), commit and tag it, and package; the installed app then offers the update. Push with `git push --follow-tags`. |
| `pnpm icons` | Redraw the app and tray icons into `apps/desktop/assets` (they are drawn in code; the results are committed). |
| `pnpm brand` | Redraw the mark, lockup, README banner, and social card into `docs/brand` (rendered with Electron; needs Windows for the Bahnschrift wordmark). |
| `pnpm verify` | Lint, typecheck, test, and build, stopping at the first failure. Run before every commit. |

## Where data lives

Everything FlightDirector keeps is in `%APPDATA%\FlightDirector`:

| File | What it holds |
| --- | --- |
| `layouts.json` | The last board, saved layouts, and the side panel's width and view. |
| `flights.json` | Flights you can resume: folder, flags, name, color, worktree, and Claude session ID. Rewritten as flights change, so a crash or reboot loses nothing. |
| `settings.json` | Your hotkey changes, the terminal font size, whether a finished run raises a toast, what new missions start with, and, if you chose one, the folder for launch worktrees. |
| `launches.json` | Your saved launches: each flight's name, folder, color, first prompt, options, and worktree branch. |
| `recent.json` | The last 10 folders flights were started in, newest first, for **Recent** in the sidebar. |
| `worktree-repos.json` | The repos FlightDirector made launch worktrees in, so Settings still lists those worktrees after their flights are closed. A repo is dropped once it has none left. |
| `missions.json` | Each mission: its goal, base branch, options, plan, approval, and who owns which file. The newest 100 ended missions are kept. |
| `missions\` | One log per mission (`<mission id>.jsonl`): every step from start to landing and cleanup. Kept after the mission ends. |
| `window-state.json` | Where the board and the last pop-out were on screen, so they reopen there. |
| `update-source.json` | The builds folder, if you picked one in Settings (otherwise the one the installer was built from). |
| `hooks\` | One settings file per running flight, holding only its hook URLs, and for a mission's flights one MCP config naming the board. Neither holds a token. Removed when the flight exits. |
| `logs\` | `daemon.log` (and `daemon.old.log`, about 2 MB in all): the daemon's messages and errors. **Open logs folder** in Settings opens it. |

A file that fails to load is kept beside it as `<name>.corrupt-<time>.json` instead of being overwritten. The daemon's token is never written to disk. Claude Code's own sessions and settings stay where Claude Code keeps them.

## Repo layout

```
apps/
  desktop/    Electron main and preload: windows, tray, toasts, hotkeys, pop-outs, updates, daemon supervisor
  ui/         React renderer: board, tiles, Files and Git panels, launches, switcher, list view, settings
packages/
  daemon/     PTYs, flight registry, hook receiver, git service, persistence, HTTP and WebSocket API
  shared/     Every daemon/UI message as a zod schema with inferred types; hotkey model
scripts/      dev runner, installer packaging, update-app release, icon and brand drawing, electron-builder config
docs/
  SPEC.md     The spec: v1, Constellation, and the Flight Director
  BRAND.md    The brand: mark, wordmark, Ops Black palette, and how to regenerate them
  brand/      Brand artwork (generated by pnpm brand)
  images/     README screenshots and demo (demo projects; account details removed)
.githooks/    pre-push: pnpm verify
CHANGELOG.md         What changed in each release
FlightDirector.cmd   Double-click launcher for running from the repo
```

## Roadmap

| # | Milestone | State | Done when |
| --- | --- | --- | --- |
| M0 | Skeleton | Done | The daemon spawns one `claude` PTY; the UI renders it and accepts input. |
| M1 | Many flights + layouts | Done | N flights, dockview tiles, presets, saved layouts, hidden tiles reattach from snapshot. |
| M2 | Status + Houston | Done | Hook wiring, status badges, next-needs-you hotkey, toasts, tray dot. |
| M3 | Git panel | Done | Collapsible shared panel, changes, Monaco diff, commits, PR. |
| M4 | Launches + worktrees | Done | Saved and ad hoc launches in the UI, optional worktree creation. |
| M5 | Lifecycle | Done | Close vs Quit, daemon supervisor, resume after Quit, a crash, or a reboot. |
| | Pop-out windows | Done | A tile in its own window on another monitor, sharing the same daemon. |
| | Installer | Done | `FlightDirector Setup.exe` (NSIS) with a Start menu entry; no repo, Node, or pnpm needed. |
| | In-app updates | Done | `pnpm update-app` builds the next version; the installed app offers it in Settings. |
| | Files view | Done | The focused flight's folder as a tree with git colors; files open in a simple editor. |
| | Extras | Done | Flight switcher, list view, per-flight mute, stop/resume/close single flights, rebindable hotkeys, tray counts. |
| | More extras | Done | Saved launch buttons, rename, Start again, one prompt to several flights, find in a tile, terminal font size, branch changes, Go to file, crash toasts, hooks-missing warning, worktree list in Settings, daemon log. |
| v1 | Daily driver | Done | Replaces an eight-editor-window workflow for a full week. |
| v2 | Constellation | Done (1.1.0) | Several flights on one repo: grouped launch, overlap warnings, conflict prediction, and a shared MCP board. |
| v3 | Flight Director | Done (1.4.0) | One flight leads a mission: plans the crew, starts members once you approve, enforces who owns which file, brings every permission to you, merges and tests the work, and lands it on your base branch. |

**Next:** phone access over Tailscale.

## Contributing

The project is private and developed directly on `main` with small conventional commits (`feat:`, `fix:`, `docs:`, and so on). Every commit must pass `pnpm verify`, and the pre-push hook enforces it. User-facing changes get a line under **Unreleased** in [`CHANGELOG.md`](CHANGELOG.md). Read [`CLAUDE.md`](CLAUDE.md) for the architecture rules and conventions, and [`docs/SPEC.md`](docs/SPEC.md) before any non-trivial change.

## Stack

TypeScript (strict, ESM), pnpm workspaces, Electron, electron-builder, React, Vite, Zustand, node-pty, xterm.js, dockview, Monaco, zod, Vitest, Biome.

No license has been chosen yet. All rights reserved.
