# FlightDirector v1 Spec

FlightDirector is a Windows-first desktop app for running many Claude Code sessions at once, watching them work, and reviewing what they changed, without a VS Code window per session.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Flight** | One Claude Code session running in one folder (a repo or a worktree). |
| **Launch** | Starting one or more flights. A **saved launch** is a reusable batch. |
| **Board** | The main view: every flight, its status, and its terminal tiles. |
| **Houston** | An alert raised when a flight is blocked on the user. |
| **Constellation** | v2 swarm mode: several flights on one repo, each on its own branch in its own worktree, kept from tripping over each other (see Constellation). |
| **Flight Director** | v3: the flight that leads a constellation. You give it a goal; it plans the crew, starts members once you approve, merges their work, and lands it on your base branch (see Flight Director). |
| **Mission** | One goal run by a Flight Director, from plan to landing, with its log. |
| **Member** | One flight of a mission's crew, started by the Director from the approved plan, with a task and the files it owns. |

## Goals (v1)

1. Launch batches of flights from saved launches or ad hoc, one click.
2. Run the real `claude` CLI in each flight, with full fidelity (slash commands, skills, auth, auto mode).
3. Show live status for every flight and get the user to the next flight that needs them in one keystroke.
4. Flexible layouts: 1, 2, 4, 8 tiles or custom, each switch one or two clicks.
5. Read-only git visibility (status, diffs, commits, PR) and a file tree with a simple editor for quick fixes, without opening an IDE.
6. Flights survive closing the UI. Quitting stops everything cleanly.

## Non-goals (v1)

- An IDE. Files can be edited in a simple editor (see Files view), but there are no extensions, language services, or project-wide refactors; Claude does the heavy editing. Diffs and git are read-only.
- Git actions (stage, commit, merge, PR create). Claude does those.
- Multi-agent coordination on one repo (Constellation, built after v1; see Constellation).
- Remote or phone access (later, via Tailscale).
- A unified approval queue. Approvals happen in each flight's terminal. (Since v3 a mission's flights also bring theirs to permission cards in the app; see Flight Director, step 4.)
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
          |                                        |  - launch worktrees       |
          |                                        |  - persistence            |
          | IPC (preload)                          +-------------+-------------+
+---------v---------+                                            |
|  Renderer (React) |  <------- WebSocket (same API) ------------+
|  - board, tiles   |                                            |
|  - side panel     |                              +-------------v-------------+
|  - launches UI    |                              |  claude (one per flight)  |
+-------------------+                              |  hooks POST to daemon     |
                                                   +---------------------------+
```

- **Daemon** is the source of truth. It owns every PTY and every flight's state. The UI is a view and can be closed, reloaded, or crash without affecting flights.
- **Electron main** starts and supervises the daemon, and owns the windows (board and pop-outs), tray icon, toasts, global hotkeys, and updates.
- **Renderer** talks to the daemon over WebSocket directly, so the same API can serve a phone client later.

### Lifecycle: Close vs Quit

| Action | Trigger | Effect |
| --- | --- | --- |
| **Close** | Window X button | Window hides. Daemon and flights keep running. Tray shows active count and a red dot if any flight needs the user. |
| **Open** | Tray click, app launch | Window shows and reattaches to the running daemon. |
| **Quit** | Tray menu "Quit FlightDirector", `Ctrl+Shift+Q` | Confirms if any flight is `working` or a file in the editor has unsaved changes, showing the board first if it is hidden. Stops every PTY, stops the daemon, exits. Each flight's folder, flags, and Claude session ID are already saved (see Resume). |
| **Resume** | Next app start after Quit, a crash, or a reboot | A banner lists the previous flights with "Resume all", "Dismiss all", and a Resume and a Dismiss button per flight. Nothing restarts without asking. Resuming runs `claude --resume <sessionId>` in the same folder with the same flags. A flight whose folder no longer exists says "folder is gone" in place of Resume, is skipped by "Resume all", and can only be dismissed. |

No autostart at login. No Windows service. No idle auto-shutdown. The daemon exists only between app start and Quit.

The daemon lives exactly as long as Electron main. Close only hides the window, so Electron main keeps running; Quit ends Electron main, which stops the daemon. If Electron main crashes, the daemon exits with it and the next start offers Resume. There is no reattach to an orphaned daemon in v1. If the daemon exits unexpectedly, Electron main says so, with the last lines of its log, and offers to restart it; the restarted daemon offers Resume, and any pop-out windows close. A starting daemon gets 20 seconds to print its ready line; after that Electron main stops it and shows the error with the last lines of its log.

Once it has started, the daemon does not exit on a stray error: an uncaught exception or an unhandled rejection is written to its log and the daemon carries on, so one fault never ends every flight. It tells the board (an `error` message), which shows an amber notice that can be dismissed, with the latest error's text and a count when there were several. If the board's connection to the daemon drops outside a restart, the board says it is out of date and offers **Reconnect**, which loads it again (asking first if a file has unsaved changes). If the board's renderer process is gone, Electron main reloads the board (at most 3 times a minute), and a pop-out whose renderer is gone closes.

The installed app has no console, so Electron main writes the daemon's stderr to `userData\logs\daemon.log`. Past 1 MB it becomes `daemon.old.log` and a new file starts, so the logs never take more than about 2 MB. Settings has **Open logs folder**; Electron main builds that path, and the page never sends one.

- The daemon keeps `flights.json` in `userData`: every live flight with a session ID, plus previous flights still waiting to be resumed or dismissed. It is rewritten whenever a flight starts, exits, or gets its session ID, so a crash or reboot loses nothing resumable. A flight the user ends (for example with `/exit`) drops out of it; flights stopped by Quit or by Stop stay in it.
- The daemon's JSON files (`flights.json`, `launches.json`, `layouts.json`, `settings.json`, `recent.json`, `worktree-repos.json`, `missions.json`) are read again for a moment while another program (antivirus, an indexer, a backup tool) holds them, and a save retries the same way. A save writes a temporary file, flushes it to disk, and renames it over the target. A file that fails to load is kept beside it as `<name>.corrupt-<time>.json`, and the valid launches, layouts, settings, and resume offers in it are kept (`settings.json` is checked one setting at a time, so one invalid value does not reset the rest). A file that exists but still cannot be read is never saved over: the daemon reports the error, or for `flights.json` holds its saves until a later read succeeds. While it does, the board shows a notice that flights are not being saved for resume (the daemon sends `resume-unsaved` to each window), cleared once the file has been read.
- Ending one flight, from its row in the flight list: **Stop** (running flights, with a confirm) ends it like Quit does, so it stays resumable and shows as stopped. **Resume** (an exited flight that had a conversation) starts it again with `claude --resume` and the same folder, flags, name, color, and worktree, in the same tile. **Start again** (an exited flight with no conversation to resume, for example one that exited at sign-in or the trust prompt) starts a new `claude` the same way, without `--resume` or the launch's first prompt. **Close** (exited flights) removes it from the list and from resume; its tile becomes an empty tile, and its diff and file tabs close. **Clear exited** closes them all. A closed flight's worktree stays on disk, so Close says so first.
- On Windows a ConPTY cannot be asked to exit gracefully, so Quit stops PTYs directly. Claude Code writes its transcript as it goes, so `--resume` picks up where the flight was.

### Terminal state

- Each flight's PTY output is mirrored into an `@xterm/headless` instance in the daemon, which keeps 1000 lines of scrollback, the same as a tile.
- When a tile attaches, the daemon sends a snapshot via `@xterm/addon-serialize`, then streams live output.
- Tiles that are not visible detach and stop rendering, and so does every tile while the board is closed to the tray. The list view only covers the tiles: they stay attached and keep their screens, so coming back from it repaints nothing. A tile that is mounted again (a layout change, the board shown from the tray) shows a static copy of what it last drew until its new terminal has drawn the daemon's snapshot, so it is never empty in between. Their flights keep running. Reattaching is instant from the snapshot.
- A window that stops reading does not make the daemon queue output without limit: once more than 4 MB is queued on its socket, flight output for it is skipped, and when the queue is back under 1 MB its tiles get a fresh snapshot. Other messages are always sent.

## Status model

States: `starting`, `working`, `needs-you`, `done`, `idle`, `exited`, `error`.

| Source | Transition |
| --- | --- |
| PTY spawned | -> `starting` |
| `SessionStart` hook while `starting` | -> `idle` (later ones, after `/clear`, a resume, or compaction, change nothing) |
| `UserPromptSubmit` hook | -> `working` |
| `PermissionRequest` hook (Claude is about to show a permission prompt for a call) | -> `needs-you` (raises Houston); the call waits on the user |
| `PreToolUse` hook for the `AskUserQuestion` tool | -> `needs-you` (Claude is asking a question); the call waits on the user. A mission's Director is told in its brief to ask this way, with options, and never to end a turn on questions in plain text; a mission flight's `PermissionRequest` for this tool is answered at once with no decision, so a question is never a permission card |
| `Notification` hook with `notification_type` `permission_prompt` or `elicitation_dialog` | -> `needs-you` (raises Houston) |
| `PostToolUse` or `PostToolUseFailure` hook for a call that waits, a `PostToolBatch` hook, or the permission answered in the app (a mission's card), while `needs-you` | -> `working` once no call of the flight waits on the user; until then it stays `needs-you` |
| Any other `PreToolUse`, `PostToolUse`, or `PostToolUseFailure` hook, while `needs-you` | -> `working` only if no call is known to wait (the prompt was heard of through a `Notification` alone); otherwise nothing |
| `Stop` hook | -> `done` |
| The user focuses a `done` flight | -> `idle` |
| PTY exit code 0 / non-zero | -> `exited` / `error` |
| PTY exit after the user pressed Stop | -> `exited` (whatever the code; the flight is marked stopped and stays resumable) |

- `needs-you` means blocked: Claude cannot continue without the user. It raises Houston (toast, taskbar badge, tray dot).
- `needs-you` lasts while any call of the flight waits on the user. With parallel tool calls or subagents, one call can wait on its prompt while others start and finish, so the daemon keeps the calls that wait (in memory, at most 64 per flight): a `PermissionRequest` or a question adds its call, and that call's own `PostToolUse` (or `PostToolUseFailure`, when it was allowed and then failed) takes it off, and so does an answer in the app for a mission flight (its card's Allow, Allow like this, or Deny, or an earlier "Allow like this" that covers the call); a held request that ends with no decision leaves the call waiting, since the tile's prompt is still open. `PermissionRequest` carries no call id, so a call is known by its tool and input. A denied call sends no hook of its own, so `PostToolBatch` (the end of a batch of calls) takes off the calls of the agent it came from (`agent_id`; none for the main agent). `Stop`, `UserPromptSubmit`, the idle reminder, and the flight's exit end them all. A prompt heard of only through a `Notification` (an MCP form, or a Claude Code that sends no `PermissionRequest`) is not a known call, and the next tool event ends it as before.
- `done` means a run finished and the user has not looked at it yet, like an unread mark. It shows a badge on the board but raises no toast. Focusing the flight turns it into `idle`.
- `idle_prompt` (sent after Claude's prompt has waited about a minute for input) turns `working` or `needs-you` into `done`. A turn the user interrupts with Esc, or a permission prompt declined with Esc, sends no `Stop`, so without it the flight would show working or needs-you until the next prompt. Other notification types change nothing.
- `error` means the flight's `claude` process ended with a non-zero code without the user pressing Stop. It raises one plain toast (no badge or tray dot, since red is for `needs-you`). The flight stays `error`, but focusing it marks the crash seen (a flag beside the status, kept by the daemon).
- Exited flights ignore hook events.
- Ordering for "next flight": `needs-you` first, then `done`, then `error` flights whose crash is not yet seen, oldest first within each, skipping the focused flight. `idle` flights are not visited.

### Hook wiring

- The daemon spawns each flight with env vars `FD_FLIGHT_ID`, `FD_DAEMON_URL`, `FD_TOKEN`. `FD_TOKEN` is the flight's own hook token, accepted only on its own `/hooks/<flightId>`.
- Flight environments drop variables inherited from a parent Claude Code session (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_MESSAGING_*`, and similar) and `ELECTRON_RUN_AS_NODE`, so a flight never thinks it is a child session or runs as plain Node.
- Hooks are injected per flight with `claude --settings <generated-file>`. The user's global `~/.claude/settings.json` is never modified. Generated files live in `userData\hooks`, one per flight, removed when it exits; the daemon clears the folder when it starts.
- Every event except `SessionStart` uses an `http` hook: Claude Code POSTs the hook JSON to `FD_DAEMON_URL/hooks/<flightId>` with `Authorization: Bearer $FD_TOKEN`. The token is read from the environment through `allowedEnvVars`, so the generated file holds no secret. No process is spawned per event.
- `SessionStart` does not deliver `http` hooks, so it uses one `command` hook: `curl` (shipped with Git for Windows and Windows 10+) posts stdin to the same URL with a short timeout, discards output, and always exits 0. Claude Code runs command hooks in Git Bash on Windows.
- Hook delivery must never block or break a session. If the daemon is unreachable, Claude Code reports the failed hook and continues. A hook post over 16 MB is still answered 200: only its event name is read (from its first 64 KB), so its status change counts (a large `Stop` still makes the flight `done`), and the rest is dropped.
- Hooks can also fail silently (no `curl` or Git Bash, `disableAllHooks` in the user's Claude settings, or a policy that allows only managed hooks), which would leave a flight `starting` forever. So if no hook event arrives within 20 seconds of a flight starting, the daemon sets a `hooksMissing` flag on it (a flag, not a status) and the flight list and list view say "No status from Claude: hooks are not reaching FlightDirector", with what to check in the tooltip. The first hook that arrives clears it. A flight left at Claude's folder trust prompt for that long shows it too, until the prompt is answered.
- Preflight: when it starts, the daemon looks once for `claude`, `git`, `curl`, and `gh` on its PATH. It runs none of them: it only checks that the files exist (`claude` with any `PATHEXT` extension, as a flight starts it; the others as an `.exe` on Windows, since they are run directly). `curl` also counts as found when Git for Windows has it for Git Bash (`mingw64\bin\curl.exe` beside the `git` found). The result is served at `GET /preflight` (`{ missing: [...] }`), and the empty board lists what is missing under "No flights yet", each with what needs it; `gh` is called optional (only pull request info in the Git view needs it). Nothing is shown when nothing is missing. A check that fails reports nothing missing and never stops the daemon or a flight. The daemon's PATH does not change while it runs, so the note says to quit and start again after installing.
- When `curl` is the missing one, only `SessionStart` cannot arrive, and the daemon knows it before any flight starts. So each flight starts with a `sessionStartMissing` flag (a flag, not a status): while it shows `starting` the flight list and list view say "No curl: Claude cannot say this session started", and a flight with a first prompt offers **Send first prompt** at once, not after the 20 seconds above. A `SessionStart` that arrives after all clears the flag.
- The events sent are `SessionStart`, `UserPromptSubmit`, `Notification`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Stop`, and `SessionEnd`. Every flight sends `PermissionRequest`: a mission flight's is held for its card (Flight Director, step 4), and any other flight's is answered at once with no decision, so Claude Code's own prompt decides.
- Every hook payload carries `session_id`, `transcript_path`, `cwd`, and `hook_event_name`. The tool events add `tool_name` and `tool_input`, and `agent_id` when a subagent made the call. `Notification` adds `message` and `notification_type` (for example `permission_prompt`). `Stop` adds `last_assistant_message`. `SessionEnd` adds `reason`.
- Status is driven by `hook_event_name` and `notification_type`, never by parsing `message`. `message` is display text for the Houston toast only.
- The daemon records `session_id` from any hook payload for resume, so a missed `SessionStart` is covered by the next event.

## Layouts

- Docking via **dockview**: drag, split, tab, resize.
- **Pop out**: a flight can open in its own window (for another monitor), from its row in the flight list. The window is a second Electron window on the same daemon, showing that flight's terminal with its status in a header and the window title. While popped out the flight is not on the board; showing it from the list, the switcher, "next flight", or a toast focuses its window. Closing the window returns the flight to the board. Pop-out windows cannot quit the app or raise Houston. At most 12 flights are popped out at once. When the daemon is restarted every pop-out closes, and a pop-out that loses its connection says so.
- Electron main keeps where the board and the last pop-out were on screen in `window-state.json` in `userData`, and reopens them there while enough of that place is still on a display. It is window chrome, not flight state, so it is not the daemon's.
- Presets: 1, 2, 4 (2x2), 8 (4x2). One click on **Layout** at the foot of the sidebar or `Ctrl+Alt+1/2/4/8`.
- Custom layouts can be saved, named, and switched from a dropdown; deleting one asks first. Last layout is restored on open. The daemon stores layouts as JSON in `userData`, next to launches. Restoring fits a layout to the flights running now: a tile keeps its flight, or takes a live flight in the same folder (flight ids change when the daemon restarts), or becomes an empty tile. Diff and file tabs follow their flight and are dropped if it is gone.
- The sidebar keeps its head (**+ Flight**, **Launch**) and its foot (Layout, Panel, saved layouts, Settings) in place: only the part between them scrolls (Saved launches, Recent, the flights, **Clear exited**), with a thin shadow at an edge while there is more past it.
- The sidebar is resized by dragging its right edge (or focus the edge with Tab and use Left/Right, Shift for bigger steps, Home/End), from 180 px to 40% of the window; it starts at 232 px. `Ctrl+Alt+S`, or the button beside **Launch**, collapses it to a narrow rail of status dots, one per flight, those that need you first; a click on a dot shows that flight, and the button at the top of the rail (or the hotkey) shows the list again. The width and the collapsed state are remembered in `layouts.json` (`sidebar`), like the side panel's; a width saved in a wider window is fitted to this one.
- The flight list's heading has a sort, status chips, and a filter. **Sort**: by start (the order flights started in, missions first), or by status: needs you, done, working, then idle and starting, the same order as the list view, with ties in start order. The choice is remembered in `layouts.json` (`flightSort`). **Chips**: one per status that has flights ("2 need you", "3 working", "1 ended"; only the needs-you chip is red), counting every flight; a click filters the list to that status and a second click shows every flight again. **Filter box**: the magnifier button or `/` (when the keys are not going to a terminal, an editor, or a field, and no dialog is open) opens a box that keeps the flights whose name, folder, or worktree branch contains every word typed, ignoring case; Esc or the magnifier closes and clears it. The filters are not remembered. Ended flights that are in no mission gather under an **Ended** group at the foot of the list, which collapses from its heading (remembered in `layouts.json`, `endedOpen`). A mission's flights stay together under its heading, ended ones too: sorted by status the mission moves as one block, placed by its most urgent flight, with its flights in the same order inside; a filter keeps the mission's matching flights and hides the mission when none matches. While a filter is on, a collapsed mission and a collapsed Ended group are open, so every match shows. No change of a flight's status moves a row while the pointer is over the list: the row shows its new status where it is, and the list is put in order once the pointer has left. A change of the sort or a filter is the user's own and applies at once.
- A flight can be shown in a tile or kept hidden in the flight list. Any flight can be dropped into any tile. A flight is in at most one tile; dropping it into another tile moves it, so two tiles never fight over one PTY's size. An empty tile lists the flights that are in no tile and no pop-out window, most urgent first; a click on one shows it in that tile.
- **Font size**: 13 px by default, 9 to 24 px under Settings, Font size. The daemon saves it in `settings.json`, and a change applies to every tile, pop-out, diff, and file editor at once (the daemon sends saved settings to every window).
- **Find**: `Ctrl+Alt+F` in a focused tile or pop-out opens a find bar over it that searches the tile's scrollback as you type, with Next (Enter), Previous (Shift+Enter), and Match case. The match is selected. Esc closes it.
- Board also has a compact **list view** (no live terminals) for scanning many flights: status, time in that status, the permission message when blocked, the start of Claude's last message once a run has finished (until the next prompt; also in the flight row's tooltip), its activity, and the folder, most urgent first, with Open and the same actions as the flight's sidebar row (Pop out, Mute, and Stop while it runs; Resume or Start again, Close, and Remove worktree once it has exited), plus **Folder** (opens the flight's folder in Explorer: the page sends the flight id and Electron main opens only the folder the daemon reports for it) and **Copy path**. Toggle with the List button or `Ctrl+Alt+L`. While it shows, every terminal detaches and later reattaches from its snapshot.
- The list view's **Activity** column says what each flight is doing, from hook payloads the daemon already receives (no new hooks): while a turn runs, the tool Claude last started in it, which turn it is, and how long it has run ("Bash", "Turn 4, 12 min"); between turns, how many turns the flight has had. The daemon keeps three optional fields on the flight: `FlightInfo.turnSince` (set by `UserPromptSubmit`), `FlightInfo.tool` (the newest `PreToolUse`'s `tool_name`, at most 128 characters), and `FlightInfo.turns` (a count of `UserPromptSubmit`s since the flight started). `turnSince` and `tool` are cleared when the turn ends (the flight is no longer `working` or `needs-you`) or the flight exits. They follow the status the reducer gives and never set it. A tool name is pushed to the board only when it changes, so a run of calls to one tool pushes nothing. None of the three is saved: a resumed flight counts from zero.
- The list view also types one follow-up prompt into several flights: tick their rows (or tick the header for every `idle` or `done` flight), write the prompt above the table, and **Send** (or `Ctrl+Enter`). The daemon (`POST /prompt`) types it only into flights that are `idle` or `done`, the same way as a first prompt (one bracketed paste, then Enter), and never into `needs-you`, `working`, or `starting` ones, so it can never answer a permission prompt or question. A flight that was just sent a prompt is skipped as working until Claude reports the prompt or 5 seconds pass, so a double Send never types into it twice. The box then says which flights got it and which were skipped, with their status.

## Side panel

- One shared panel on the right, following the focused flight, with a **Files | Git** switch at the top (like VS Code's Explorer and Source Control).
- Collapsible and expandable like VS Code's sidebar: toggle with `Ctrl+Alt+B`, drag to resize (or focus the edge with Tab and use Left/Right, Shift for bigger steps, Home/End); width and view remembered. `Ctrl+Alt+E` shows the Files view.

## Files view

- The flight's repo root (or its folder outside a repo) as a tree, folders first. Folders load when expanded, one at a time, so large trees stay fast.
- Git colors like the Changes list: a file shows its status letter, a folder a dot when anything inside it changed. Gitignored entries (such as `node_modules`) are listed dimmed. `.git` is hidden.
- **Go to file**: a box above the tree. Typing part of a path lists the best 50 matching files (letters in order, a match in the file name first; backslashes count as slashes), and Enter or a click opens one, so a deep file Claude mentioned is one step away. The names come from the daemon (`GET /flights/<id>/filenames`): in a repo, the fixed read-only `git ls-files -z --cached --others --exclude-standard` (tracked files plus untracked ones not ignored); outside a repo, a bounded walk that never follows links or enters `.git` or `node_modules`. At most 20,000 names are sent, and opening one goes through the same checks as any read.
- Click a file to open it in a simple editor: a Monaco tab next to the active tile, with syntax coloring and Find. `Ctrl+S` saves (bound inside the editor only, so terminals keep the key). While there are no unsaved changes it follows the file as it changes on disk. Binary files and files over 2 MB show a note instead. A save keeps the file's UTF-8 BOM and line endings. A file that mixes line endings opens read-only, with a note saying why, since saving it would rewrite every line ending.
- Unsaved changes show a dot on the tab and a bar above the editor, and closing the tab asks first.
- Claude may change the same file. Every read carries the file's SHA-256, and a save sends the hash it started from; the daemon refuses the save (409) if the file changed since. The bar then offers **Reload from disk** or **Overwrite with mine**, so nothing is overwritten silently. A change on disk while there are unsaved edits is flagged the same way.
- Confined to the root: the daemon resolves every path, links included, and refuses anything outside it. A link or junction that leads out is listed but cannot be opened.
- Refreshes from the same repo watcher as the git panel, so files Claude creates appear on their own.
- Saving is the only write: an existing text file inside the root, never inside `.git` (checked on the path and on its resolved real path), never binary or over 2 MB. No create, rename, or delete.

## Git panel
- Sections (each collapsible):
  - **Branch**: name, upstream, ahead/behind.
  - **Changes**: staged and unstaged files as a list, each with its folder beside it. Click opens a read-only Monaco diff as a tab next to the active tile; staged and working tree diffs refresh as the repo changes. A diff that fails to load says so and offers **Try again**, and so does a commit's file list. A diff of a file in the working tree (unstaged, staged, or branch changes, not an old commit) has **Edit file**, which opens it in the Files view's editor; the Git panel itself stays read-only.
  - **Branch changes**: every file the branch changed since it left its base (`git merge-base` with the base, then `git diff-tree` to `HEAD`, committed changes only), shown when the branch has commits of its own. Click a file for its diff from the merge base to `HEAD`, which refreshes as the branch moves.
  - **Commits**: the branch's commits not on its base, or recent history when there are none. Click a commit to list its files, then a file for its diff.
  - The base is a worktree flight's launch base (see Launches) when it still exists, else origin's default branch, else `main` or `master`.
  - **PR**: current branch's PR via `gh pr view --json` (cached 30 seconds per repo), with check counts, failing checks named, and a link out. Hidden when there is no PR or `gh` is unavailable. Electron main opens only `https://github.com` links.
- Read-only. Data from `git` and `gh` CLIs run by the daemon. `git` runs with `GIT_OPTIONAL_LOCKS=0`, so the panel never holds the index lock while Claude uses git. Untracked files use `--untracked-files=normal`, so a new folder is one entry and very large trees stay fast. Each change list shows its first 500 files and says how many more there are. At most one summary runs at a time per repo; requests that arrive meanwhile share the next one.
- Refresh on file changes (Node's recursive `fs.watch`, which on Windows is the OS change feed with no up-front scan of the tree; debounced 500ms; ignores `.git/objects`, `.git/logs`, `node_modules`, build output) and on every `Stop` hook. One watcher per repo, shared by its flights. A linked worktree keeps its git folder outside its own folder (under the main repo's `.git\worktrees`), so that folder is watched too, and a commit in a worktree refreshes the panel without waiting for a `Stop`.

## Launches

- Managed in the UI. Stored as JSON in Electron `userData` (`%APPDATA%\FlightDirector`).
- **Saved launch**: a named list of flight templates. Launch all or pick a subset.
- **Ad hoc**: pick a folder (or several), optional prompt, go.
- One Launch dialog (the **Launch** button beside **+ Flight**, or `Ctrl+Shift+L`) does both: pick folders or load a saved launch, untick flights to launch a subset, set a name and color per flight, a first prompt for all of them (or, with a flight's **Prompt** button, its own instead), a permission mode and model for all of them, and **Extra folders** every flight may use (`--add-dir`, picked with a folder picker so the paths are absolute), then Launch, or Save launch under a name. The dialog offers `manual`, `acceptEdits`, `auto`, and `plan`, never the modes that skip permission prompts. The board then shows just the launched flights, in the smallest preset that fits.
- Saved launches are also listed under **Launch** in the sidebar, one button each: a click starts every flight in that launch, as if it were loaded in the dialog with every flight ticked and launched, so the daily set of flights is one click. Flights that fail to start are named there, the rest still start. The section collapses to its heading (remembered in `layouts.json`).
- **Recent** in the sidebar, below the saved launches, lists the last 10 folders flights were started in, newest first, however they started (+ Flight, the Launch dialog, a saved launch, resume, or Start again). A worktree flight records its repo (the same subfolder of it), not the worktree folder. A click starts a plain flight there, as + Flight does once a folder is picked; **Launch...** opens the Launch dialog with that folder filled in, for a first prompt, options, or a worktree; **Remove** takes it off the list. A folder that no longer exists is struck through and cannot be started. The section shows the first five until **More**, and collapses from its heading (remembered in `layouts.json`). The Launch dialog also lists recent folders under **Add folders...**, one click each. The daemon keeps the list in `recent.json` (`GET /recent`, and `DELETE /recent?path=` for one folder); the UI never writes it, and folders are matched ignoring case. When a clone flow is built, a cloned repo should be added to Recent too.
- The daemon keeps saved launches in `launches.json` (GET/PUT `/launches`, validated with the `LaunchesState` schema: unique launch names, unique flight names within a launch, absolute paths, allowlisted flags).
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

- A template's first prompt is typed into the flight by the daemon at the flight's first `SessionStart` hook, as one bracketed paste (so a multi-line prompt is one message, with control characters removed), then Enter. It is never passed as a CLI argument, which would break multi-line text through the npm `claude.cmd` shim, and it is never saved for resume. While a flight's hooks are missing (see Hook wiring) and its first prompt is still waiting, its row offers **Send first prompt**, which types it the same way at once, so a launch prompt is never silently dropped. A prompt typed by hand stays pending until Claude's `UserPromptSubmit` confirms it: if it went into Claude's folder trust prompt instead (hooks start only once the folder is trusted), the next `SessionStart` types it again.
- A flight's row actions (Resume or Start again, Send first prompt when hooks are missing, Pop out, Rename, Mute, Stop, and Close and Remove worktree once it has exited) are in a menu on its row: right-click the row, press the Menu key or `Shift+F10` on it, or use the "more" button at its right edge. The menu is grouped, with the actions that end or remove something (Stop, Close, Remove worktree) last, without red. It is a `menu` of `menuitem`s: Up, Down, Home, and End move, Enter picks, Esc or Tab closes it and hands focus back, and a click outside closes it. It is drawn on the page itself, so the sidebar's scroll area never clips it, and it stays inside the window. The action used most stays a button beside "more": **Stop** on a running flight, **Resume** or **Start again** on an exited one. Those buttons sit at the row's right edge, over the end of its text only, so nothing else is covered while the pointer crosses the list; they show on hover after about 100 ms (so a quick click on a row always shows the flight and never lands on a button it could not see), at once when Tab reaches them, and while the menu is open; Esc hands focus back to the row. Rename edits the name in place over the row. A mission's heading has the same menu (right-click, the keys, or its "more" button): open the mission view, collapse or show its flights, **Abandon mission...** until it is over, and **Close mission** once it is. A row's own tooltip (its folder, task, and last message) appears beside the sidebar, never over the actions or the next flight. The list view shows every action inline as buttons, from the same list, with Stop and Close last.
- Flights get an accent color (the template's, or the next of a fixed palette) shown on their tab and list row, and an optional display name in place of the folder name. Any flight can be renamed from its row (**Rename**, in the flight list and the list view); an empty name goes back to the folder name. The daemon keeps the name (the `set-name` message), so its tab, list rows, switcher, pop-out, and Houston toasts follow it, and a resumed flight keeps it.
- Worktrees are created under a configurable root (default `<repoParent>\.flights\<repo>\<name>`; Settings can set one root for all, giving `<root>\<repo>\<name>`). A new branch is created from `base` (default HEAD); an existing branch is checked out. The flight keeps that base with its worktree (the template's `base`, or else the branch the repo had checked out), and resumed flights keep it, so the Git panel compares a branch cut from `develop` against `develop`. Launching again reuses a worktree already at that path on the same branch, and refuses one on another branch or a folder in the way. A flight launched from a repo subfolder starts in the same subfolder of its worktree.
- Branch and base names must match a strict pattern (letters, digits, `. _ / -`, never starting with `-`) and pass `git check-ref-format`. Launches write to git only with `git worktree add` and `git worktree remove`, as fixed argument arrays; the writes a mission's landing adds are listed under Flight Director, Limits.
- Removing a worktree is an explicit action on an exited flight (**Remove worktree** in the flight list) with a confirm, and a second confirm naming the count of uncommitted files if there are any. Only a path git lists as a non-main worktree of the flight's repo is removed, and the branch is always kept. A flight whose worktree was removed can only be closed: its folder is gone, so it has no Resume or Start again, the daemon refuses both, and it is not saved for resume.
- Worktrees outlive the flights that made them (Close, Clear exited, and dismissing a resume offer all leave them on disk), so Settings lists the launch worktrees still on disk: the non-main worktrees in the chosen root or the default `.flights` folder of every repo the daemon knows from live flights, resume offers, saved launches that use a worktree, and `worktree-repos.json`. That file lists the repos the daemon has made launch worktrees in, so a worktree from an ad hoc launch stays listed after its flight is closed and the app restarts; a repo is dropped from it once it no longer exists or has no launch worktrees left. Each shows its branch and uncommitted file count, and has **Remove** with the same two confirms. The daemon removes only a worktree from that list, and refuses one a running flight is in.

## Notifications (Houston)

- Windows toast on `needs-you`, showing flight name and the hook message. Click focuses the app on that flight.
- Taskbar badge and tray red dot while any flight needs the user.
- The tray's summary and tooltip count the flights that need the user and the finished (`done`) ones, and its menu lists them by name, the ones that need the user first; click one to show the window on that flight. The menu lists at most 10 flights and then says how many more there are. Finished flights raise no red, and no toast unless **Toast when a flight finishes** is on under Settings (off by default): then each newly finished, unmuted flight raises one plain toast while the window is not in front, with the start of Claude's last message as its text.
- A flight that crashes (`error`) raises one plain toast, "<name> stopped unexpectedly" with its exit code, and no badge or dot. Click focuses it. Like `needs-you` toasts, none is shown while the window has focus.
- Per-flight mute, from the flight list: a muted flight raises no toast, taskbar badge, tray dot, or tray menu item, but still shows `needs-you` on the board and is still visited by "next flight". The daemon keeps the flag, and resumed flights keep it.

## Hotkeys (defaults, all rebindable)

| Keys | Action |
| --- | --- |
| `Ctrl+Alt+F12` (global) | Focus the next flight that needs you |
| `Ctrl+Alt+Space` (global) | Show or hide FlightDirector |
| `Ctrl+Alt+K` | Flight switcher (fuzzy search). Not plain `Ctrl+K`, which is delete-to-end-of-line in Claude Code's prompt. |
| `Ctrl+Alt+1/2/4/8` | Layout presets |
| `Ctrl+Alt+B` | Toggle the side panel (Files and Git) |
| `Ctrl+Alt+E` | Show the Files view |
| `Ctrl+Alt+S` | Collapse the flight list to a rail of status dots, or show it again |
| `Ctrl+Alt+L` | Toggle list view |
| `Ctrl+Alt+F` | Find in the focused tile's scrollback |
| `Ctrl+Shift+L` | New launch |
| `F1` | Open the guide (How FlightDirector works) |
| `Ctrl+Shift+Q` | Quit (stop everything) |

Every hotkey can be changed in the Hotkeys dialog (Settings, at the bottom of the sidebar). Bindings use physical key positions, so they work on any keyboard layout, and are saved by the daemon in `settings.json` in `userData`. A binding needs two of Ctrl, Alt, and Shift, or a function key; the dialog refuses one-modifier keys and bindings already in use, and the shared `Binding` schema applies the same rule, so the daemon does not accept or load one that breaks it. While a dialog is open, in-app hotkeys stand down (a preset never rebuilds the board behind Launch), except the guide and Quit. Global hotkeys are registered by Electron main, and the dialog flags any that another app already holds.

FlightDirector replaces Electron's default menu. Keys a terminal needs, such as `Ctrl+R` (Claude's reverse history search) and `Ctrl+W` (delete the previous word), always go to the focused flight. Reload (`Ctrl+Shift+R`) and DevTools (`F12`) exist only in dev builds.

## Updates

- `pnpm package` writes the installer and `update.json` (version, installer file name, SHA-512, size, build time) to `release\dist`, the manifest last and atomically. It also records that folder in the app as `build-info.json`. Before writing the manifest it makes `release\dist` private (see below) and stops with an error if the folder is still shared.
- The installed app takes updates from that folder, or from one the user picks in Settings (a folder picker in Electron main, saved as `update-source.json` in `userData`; the page can never set it, since the app runs an installer from it). It checks on start and watches the folder, so a new build shows within seconds as **Update ready** in the sidebar.
- **Restart to update** checks the installer is inside that folder and matches the manifest's size and SHA-512, and confirms if any flight is `working`. It then copies the installer into a new folder under the user's temp folder, checks the copy against the manifest again, starts the copy silently with `--force-run` (which reopens the app), and quits, with no wait between the copy's check and its start. The copy cannot remove itself, so the installed app removes the copies earlier updates left in temp when it starts. If anything fails after the confirm, the app keeps running and closing the window hides it again. Running flights are offered for resume.
- The checksum comes from the same folder as the installer, so it only proves the file is whole. Before installing, Electron main also refuses a folder that other users of the PC can change: if the folder, `update.json`, or the installer grants write, modify, delete, or permission changes to anyone but the current user, SYSTEM, Administrators, and CREATOR OWNER, it says which and does not install. It reads the ACLs with `icacls <path> /save` (fixed arguments, the SDDL form, so it works in every display language) and the user's SID with `whoami /user`, both from `System32`. If the check cannot run, it refuses. It does not check the folder's owner. A folder on a second drive inherits Modify for Authenticated Users from the drive root, so a builds folder there is refused until it is made private. `pnpm package` does this for `release\dist` every time it packages: with `icacls` (fixed arguments, from `System32`) it removes the folder's own and inherited grants, grants full control only to the current user, SYSTEM, and Administrators by SID, inherited by everything inside, and resets the files already there to inherit only that. It then runs the same check as the app. A custom builds folder chosen in Settings must be made private by hand, for example:

  ```powershell
  icacls 'D:\FlightDirector\release\dist' /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
  ```
- `pnpm update-app` releases the next patch version, or a higher version given on the command line (`pnpm update-app 1.0.0`): it refuses a branch other than `main` or a dirty working tree, runs `pnpm verify`, bumps `apps/desktop`'s version, commits `chore(release): x.y.z` and tags it `vx.y.z` (neither pushed), and runs `pnpm package`.
- A copy run from the repo (`pnpm dev`, `FlightDirector.cmd`) shows its version but does not install updates.
- Later, once the repo is public, the same Settings area can take updates from GitHub Releases.

## Settings

A **Settings** link at the bottom of the sidebar, with the version beside it, opens one small dialog: the mark, wordmark, and version; updates (builds folder, Check now, Restart to update); a toast for each finished run (off by default); the terminal font size; the folder for launch worktrees (beside each repo, or one chosen root) and the launch worktrees on disk, each with **Remove**; mission defaults (members at most, permission mode, model); **Open logs folder**; and a way into the Hotkeys dialog. A **?** in its heading, the **?** at the right of the sidebar footer, and `F1` open a guide to the whole app, with a row of topics at its top to jump between: what a flight, the board, and Houston are, what each status dot means (drawn with the real dots), launches, worktrees, missions, each row's actions, tiles and layouts, Files and Git, the list view, quit and resume, Settings, and the hotkeys as currently bound. Controls whose purpose is not obvious from their label carry a tooltip. Tooltips are the elements' own `title` attributes, shown by one tooltip layer per window in the board's palette: after the pointer rests about half a second (at once when moving straight from one tooltip to the next), or when a control is reached with Tab. They sit below their control, or above near the window's bottom; a tall control such as a text box gets its tooltip at the pointer, so it does not cover the fields below. Clicking, typing, scrolling, or Esc hides them, and screen readers keep the text as the control's description. Like the Launch dialog, Settings, Hotkeys, and the guide take focus when they open, close on Esc, and give focus back to where it was. In Launch, Esc or a click outside the dialog asks first when a goal or prompt you typed would be lost; its Close button closes at once.

## Security

- Daemon binds to `127.0.0.1` only. A random token is generated per daemon run and required on every HTTP/WS request; a hook POST may instead carry that flight's own hook token, and a constellation member's board requests (`/mcp/<flightId>`) must carry it. The daemon picks a port that browsers and `fetch` do not refuse. The token is passed in memory: daemon to Electron main over stdout, and main to the renderer through the preload. It is never written to disk, since the daemon never outlives Electron main. Flights never get it: everything Claude runs inherits the flight's environment, so each flight's `FD_TOKEN` is its own random hook token, which opens only that flight's hook endpoint.
- No telemetry.
- The daemon never runs commands from WebSocket input except: spawning `claude` in a configured folder, writing keystrokes to an existing PTY, fixed read-only `git`/`gh` queries (including `git merge-tree --write-tree` for constellations, which changes no ref, index, or working tree), for launches and missions, fixed `git worktree add`/`remove` commands, and, when a mission lands, moving the base forward fast-forward only (`git merge --ff-only`, or `git update-ref` with the old value) and `git branch -d` on the mission's own branches (also for a mission whose Director failed to start; see Flight Director, step 6 and Limits). Its MCP board reads flight state and keeps notes in memory for members; a mission's Director also gets its own tools there (Flight Director, step 2), which can start only members of the plan the user approved and can approve nothing. It writes files only to save the Files view's editor, under the rules there. No arbitrary shell endpoint.
- The renderer has no Node access. Folder pickers, toasts, links out, pop-outs, hotkey registration, quitting, opening the logs folder or a flight's folder, and updates go through the preload's small IPC surface; Electron main checks each message and its sender (pop-out windows cannot quit, raise Houston, or install updates). Only `https://github.com` links are opened, and an update installs only from the user's builds folder after its size and SHA-512 match `update.json`, and only if no other user can change that folder (see Updates).
- `claudeArgs` from the API are checked against an allowlist of flags and rejected otherwise. Flags that load config (`--settings`, `--mcp-config`, `--plugin-dir`, and the like) can run arbitrary commands through hooks or MCP servers, so they are never accepted. Initial allowlist: `--permission-mode <mode>`, `--model <name>`, `--add-dir <path>`. `--settings` and `--resume` are set by the daemon itself.
- Every flight starts with `NoDefaultCurrentDirectoryInExePath=1`. An npm or pnpm `claude.cmd` shim runs `node` through `cmd.exe`, which otherwise looks in the current folder first, so a program named `node` in a flight's folder would run before Claude's folder trust prompt. `cmd.exe` also cannot start in a network folder named by its UNC path (`\\server\share\repo`) and falls back to the Windows folder, so the daemon refuses to start a flight there through a `claude.cmd` shim, with an error that says to map the share to a drive letter or install the native `claude.exe`.
- Every git command the daemon runs sets `core.fsmonitor=false` and points `core.hooksPath` at the null device, so a repo's fsmonitor command and its git hooks never run under the daemon. One gap remains: git has no general switch for clean and smudge filters, so a filter command named in a repo's own git config (`filter.<name>.clean` or `.smudge`, applied to paths by `.gitattributes`) can still run when the daemon's git reads or checks out those paths. A fresh clone carries no such config; it has to have been set in that repo on this machine.

## Stack

- TypeScript (strict) everywhere, pnpm workspaces.
- Daemon: Node 22.12+ (even releases), `node-pty`, `@xterm/headless`, `@xterm/addon-serialize`, `ws`, `zod`.
- UI: React, Vite, `@xterm/xterm` (+ fit addon; the WebGL renderer only if many tiles turn out slow), `dockview-react`, `monaco-editor` (core editor, basic language coloring, and Find only, loaded with the first diff or file editor tab), Zustand for client state.
- Brand (`docs/BRAND.md`): a wall-of-screens mark in the Ops Black palette. Icons are drawn in code by `scripts/make-icons.mjs` (shapes as signed distance functions, supersampled, pixel-snapped at 16 to 32 px, encoded as PNG and a multi-size .ico with Node only) into `apps/desktop/assets`: the app and installer icon, and tray icons with and without the red screen. The wordmark artwork (mark, lockup, README banner, social card) comes from `scripts/brand.mjs`, rendered to PNG in Electron.
- Desktop: Electron, `electron-builder` (NSIS installer via `pnpm package`: a per-user, one-click install with Start menu and desktop shortcuts; no asar archive, since the daemon runs as its own Node process and node-pty loads native binaries; not code-signed yet).
- Tests: Vitest. Lint/format: Biome.
- CI: local only (`pnpm verify` + a `pre-push` hook) while the repo is private. GitHub Actions on `windows-latest` once public.

## Repo layout

```
apps/
  desktop/        Electron main + preload (windows, tray, toasts, hotkeys, pop-outs, updates, daemon supervisor)
  ui/             React renderer (board, tiles, Files and Git panels, switcher, list view, settings, launches)
packages/
  daemon/         PTYs, flight registry, hook receiver, git service, persistence, API
  shared/         Protocol types, zod schemas, and the hotkey model shared by daemon, main, and UI
scripts/          dev runner, pnpm package, pnpm update-app, pnpm icons, pnpm brand, electron-builder config
docs/
  SPEC.md
  BRAND.md        the brand guide; artwork in docs/brand, README screenshots in docs/images
CHANGELOG.md      what changed in each release
```

## Milestones

| # | Milestone | Done when |
| --- | --- | --- |
| M0 | Skeleton | Daemon spawns one `claude` PTY; UI renders it in xterm and accepts input. |
| M1 | Many flights + layouts | N flights, dockview tiles, presets, saved layouts, hidden tiles reattach from snapshot, own app menu. Pop-out windows and the NSIS installer came later. |
| M2 | Status + Houston | Hook wiring, status badges, next-needs-you hotkey, toasts, tray dot. |
| M3 | Git panel | Collapsible shared panel, changes, Monaco diff, commits, PR. |
| M4 | Launches + worktrees | Saved and ad hoc launches in UI, optional worktree creation. |
| M5 | Lifecycle | Close vs Quit, daemon supervisor, resume after Quit. |
| v1 | Daily driver | Replaces an eight-editor-window workflow for a full week. Met on 2026-12-01 and released as 1.0.0. |

## Constellation (v2)

Several flights working on one repo at once without tripping over each other. Built in five steps, each shippable on its own. Steps 1 to 3 stay inside the v1 architecture rules; steps 4 and 5 change them, and CLAUDE.md and this spec are updated in the same change.

Since v3 a constellation is started and run by a Flight Director (see Flight Director): it replaces the manual launch of step 1 (Launch's switch is now **Flights** or **Mission**, and a crew can still be written by hand under Advanced) and the merge queue of step 5. Worktrees, overlaps, conflict prediction, and the board (steps 2 to 4) carry on underneath.

### 1. Launch and grouping

- A **constellation** is a named group of member flights on one repo. Each member runs in its own worktree on its own branch, all cut from one **base** branch, so members never edit the same files on disk.
- From 1.1 to 1.3 the Launch dialog started constellations by hand: a **Flights** or **Constellation** switch, one repo, a constellation name, a base branch, a **brief** for every member, and one row per member with its name, color, and task. That launch is gone in 1.4. A mission's Director starts the members now (Flight Director, steps 1 and 2), and the Launch dialog's switch is **Flights** or **Mission**, with the same tip under it and **More in the guide**.
- What stays from it: a member's branch is `constellation/<constellation>/<member>` (both names turned into branch-safe slugs; a member named "landing" gets `landing-member`), and no two members may share a branch (any case).
- The brief the user could edit is replaced by the built-in member brief (`memberBrief` in `packages/shared`): the member's name and branch, the files it owns, to commit on its own branch as it goes, and not to merge, rebase, or push. Committing matters: conflict prediction and the Director's merges see only committed work.
- A constellation saved before 1.4 (`SavedLaunch.constellation`) is still read: it opens and starts as a mission with its crew written (Flight Director, step 7).
- The daemon keeps each member's group on its flight (`FlightInfo.constellation`: an id and the name), saves it for resume (`FlightRecord.constellation`), and keeps it through Resume and Start again. For a mission the id is the mission's id, made by the daemon when it starts the Director.
- The sidebar groups the Director and its members under the mission's heading (name, base, flight count; its tooltip gives the goal and the branch the work lands on) above the other flights; the list view shows the name beside each of them. A member's row tooltip shows its task. A mission's heading has a disclosure arrow: collapsed, the group is one line with the mission's name, its phase, and how many of its flights need you, and the line is red while any does. A landed or abandoned mission collapses by itself. What the user chose for a mission is remembered in `layouts.json` (`missionsCollapsed`, by mission id, only while it differs from what the mission does by itself; missions the daemon has forgotten are dropped, and at most 200 are kept). On a landed or abandoned mission, **Close mission** in the heading removes its exited flights from the list in one click, as Close does for each (a flight still running stays; the mission's record and log stay).

### 2. Files touched and overlaps

- The daemon records the files each flight edits, from the `tool_input.file_path` of its `PostToolUse` hooks for `Edit`, `MultiEdit`, `Write`, and `NotebookEdit`, as paths relative to the flight's worktree (at most 500 per flight, `FlightInfo.touched`). No new hooks or git runs. The list is kept through Resume and Start again (`FlightRecord.touched`), since the worktree still holds those edits.
- Two members of one constellation that touched the same repo-relative path **overlap**. The member rows (in the sidebar and the list view) and the constellation heading ("N shared files") show overlaps in amber with the file and the other member's name (never red: overlap is a warning, not "needs you"). A file a member is also shown to conflict on (step 3) is warned about once, as the conflict. Nothing is blocked.

### 3. Conflict prediction

- After a member's or the Director's `Stop` or `SessionStart`, debounced per constellation (2 seconds), the daemon runs `git merge-tree --write-tree --name-only --no-messages -z <a> <b>` between every pair of members' branches, and between each member's branch and its base, with fixed argument arrays, one at a time per constellation. Exit code 1 means a conflict, and the output names the files. merge-tree changes no ref, index, or working tree; it only adds unreachable objects to the repo's object store, which git's own garbage collection removes. Each member's results are `FlightInfo.conflicts` (`with` is the other member's flight id, or null for the base). They are not saved: after a restart they come back when the member resumes or finishes its next turn. Each file list is cut to 500 paths, so one huge conflict (a lockfile, a mass reformat) cannot break the board. A member whose worktree was removed has nothing to compare, and its warnings are cleared.
- Only committed work is compared (the brief asks members to commit); uncommitted edits are covered by step 2's overlaps. Results are kept per pair until either branch moves, and shown in amber like overlaps.

### 4. Shared board for the members (MCP)

- The daemon hosts a small MCP server for constellation members at `POST /mcp/<flightId>` (JSON-RPC over HTTP, plain JSON answers, no event stream: a GET gets 405). Its tools, all about the asking member's own constellation: `list_flights` (name, branch, status), `what_is_everyone_doing` (each member's task, branch, status, the start of its last message, files edited, overlaps, and predicted conflicts), `post_note` (at most 2000 characters), and `read_notes` (oldest first, optionally only after a note id). Notes are kept in memory for the daemon's run, the newest 200 per constellation. Note ids start from the clock, so after a restart a member reading only newer notes never misses one. In a mission that has not ended, a member's note is also typed to the Flight Director (Flight Director, step 2), and the tool's answer says so.
- The user sees the same notes: the daemon pushes a constellation's notes to the board (`board-notes`) when a window subscribes and after each new note, and **Notes** under the constellation's heading opens them, read-only.
- Each member's task travels with its flight (`FlightInfo.task`, kept on resume): the daemon sets it from the approved plan when the Director starts the member, whose first prompt is the member brief ending in the task.
- The daemon starts a member with `--mcp-config <hooks dir>\<flightId>.mcp.json`, written beside its hook settings and removed when it exits. The file names the server `flightdirector`, gives its URL, and sends `Authorization: Bearer ${FD_TOKEN}`: Claude Code expands that from the flight's environment, so the file holds no token (checked with Claude Code 2.1.334: the board's handshake and `tools/list` arrive with the flight's own token). The member's generated settings allow `mcp__flightdirector`, so reading the board never prompts. Flights outside a constellation get neither.
- The board accepts only the flight's own hook token, never the daemon's API token or another flight's, and answers 404 for a flight in no constellation. `--mcp-config` stays refused from the API; only the daemon sets it.

### 5. Merge queue (replaced)

- Replaced in v3 by the Flight Director, which merges members into its own branch and lands it on the base (Flight Director, steps 2 and 6). The manual **Merge...**, its preview route, and the merge commits the daemon made are gone.
- What remains: a member whose branch has commits of its own, all already in the Director's branch (the landing branch), is **merged** (`FlightInfo.merged`, from the conflict checks with `git merge-base --is-ancestor`). Its row says "Merged into the Director's branch" and drops its conflict warnings, since resolving them is the other member's job, and the heading counts merged members. A new commit on its branch clears it at the next check.

## Flight Director (v3)

One flight leads the others. You give the **Flight Director** a goal; it plans a crew (a constellation), shows you the plan, starts each member once you approve, keeps them from editing each other's files, brings you every permission they need, merges their work into its own branch, runs the tests, and lands the result on your base branch. You never handle a branch, a merge, a pull request, or a cleanup; the mission view and its log show everything it did. It replaces manual Constellation (whose controls move under **Advanced**, step 7). Built in steps, each tracked in its own issue; the Constellation parts above (worktrees, overlaps, conflict prediction, the board) carry on underneath it.

### Decisions (design discussion, 2026-12-02)

- **Landing**: when the crew is done and the tests pass, the work is merged into the base branch on this machine. Nothing is pushed. If the base's checkout has uncommitted changes, the Director waits and says why instead of mixing its work into yours.
- **Permissions**: members run in the Director's permission mode. Anything that still needs approval comes to you through the mission (and the member's own tile, as today). Only you answer; no agent can approve a permission.
- **Plan first**: nothing starts until you approve the Director's plan in the app.
- **Manual Constellation is replaced**: its controls survive under **Advanced** where they still help.

### 1. Mission launch and the Director flight

- The Launch dialog's switch is **Flights** or **Mission** (Mission replaces Constellation). A mission takes the repo and a **goal** (what you want done, in plain words). **Advanced** (collapsed) holds: base branch (default: the branch the repo has checked out), permission mode and model (for the Director and every member), member cap (default 6, at most 12), a test command (optional; otherwise the Director works out how the repo tests itself), extra instructions for the Director, and **Write the crew yourself** (step 7).
- Starting a mission (`POST /missions`) creates its constellation (name from the first words of the goal, editable in Advanced) and one flight: the Flight Director (`FlightInfo.role: 'director'`, kept through Resume and Start again), in its own worktree `<name>-director` on the landing branch `constellation/<name>/landing`, cut from the base. The base must be a branch (the repo's checked-out one by default); a mission whose name was used by an earlier one that left its landing branch behind takes the next free name ("Refunds 2"), so its branches are always new; a repo on a detached HEAD is refused, and so is a second running mission under the same name in one repo, since it would share the branches. Its first prompt is the built-in Director brief (its tools, and the rules: plan first and wait for approval, give each member the files it owns, members commit on their branches, merge members into your branch and resolve conflicts there, run the tests, then land; never push, never rebase or reset the base) followed by the goal and any extra instructions.
- The daemon keeps each mission's record (goal, base, options, plan, approval, ownership) in `missions.json` and pushes every mission to the board (`missions`); which flights are its Director and members is read from the flights, so a resumed Director or member is picked up with no bookkeeping. The sidebar shows the mission as its group: the Director first, labelled **Director**, then its members. The Director edits every member's files while it merges, so it is left out of overlaps and conflict prediction. Folder trust follows the repository (see Verified later), so in a repo you have trusted no member asks; in one you have not, the Director's tile asks once.

### 2. Plan and dispatch

The Director gets the members' four board tools plus its own, on the same MCP server, reachable only with the Director's hook token:

- `propose_plan({ summary, members: [{ name, task, owns }] })`, where `owns` lists repo-relative files and globs. The mission shows the plan (each member, its task, its files) with **Approve** and **Change...** (your words go to the Director as a prompt). A new proposal replaces the last (and needs approving again); members already running carry on. A plan never has more members than the cap. The plan card sits under the mission's heading in the sidebar, which says the phase in words; **Approve** (`POST /missions/<id>/approve`) and **Change...** (`POST /missions/<id>/change`) are app routes, so no flight's token can approve. Approve carries the plan the user read, and is refused (409) when the Director has replaced it since, so a plan is never approved unseen; the card shows every member's whole task and files. A plan is refused when two members' names would make the same branch ("api v1" and "api-v1") or one would take the Director's folder, and a mission's flights cannot be renamed, since ownership and the Director's tools go by their names. Approving lays the board out with room for the Director and its crew, and each member takes an empty tile as it starts.
- `start_member(name)`: starts a member of the approved plan in its own worktree on `constellation/<name>/<member>`, cut from the landing branch as it is now (so it builds on work already merged), with the member brief, its task, the files it owns, and the Director's permission mode and model. Its worktree is `<mission>-<member>`, and its base (what its conflicts and branch changes are measured against) is the landing branch. Refused for a name not in the approved plan, with that many members running already (the cap), or already running.
- `send_member(name, text)`: a follow-up prompt, typed at once when the member is idle or done. For a member that is working (or starting, waiting on a permission, or with a prompt half written in its tile) the text is **held** and the tool answers `held until <member> finishes its turn`; the daemon types it when the member's turn ends (its `Stop`), and only then tells the Director the turn finished ("... finished a turn and was then given the note held for it, so it is working again: ..."). One held note per member: a newer one joins it (8000 characters at most; past that the tool refuses). A prompt in progress is never typed over. Held notes are kept in memory; if the member ends first, the Director is told the note was never typed.
- `crew_status()`: every plan member, started or not: its task, owned files, status, branch, commits not yet in the landing branch, uncommitted files, files edited, overlaps, predicted conflicts, and the start of its last message (pending permissions arrive with step 4). It also lists the notes members posted since the Director's last `crew_status` (`notesSinceLastCall`; `read_notes` reads them all).
- `member_report(name)`: the member's last message in full, as it ended its latest turn (kept in memory, up to 100,000 characters, until the flight's row is closed; after a daemon restart there is none until the member's next turn).
- `set_owner(path, member)`: moves a file or glob to another member (or to nobody), logged. When that opens a file a member was refused an edit to (step 3), the daemon tells that member it can try again, at once or as a held note when it is working, and the tool's answer names it. `stop_member(name)`. `log(text)`: an entry in the mission log. `land(summary)`: step 6.
- The Director hears about its crew without polling: when a member finishes a turn (with its last message on one line, up to 4000 characters; a longer one is cut and ends with how many characters are missing and that `member_report` returns it all) or ends, when a member posts a note with `post_note` (`web left a note: <text>`, the whole note on one line), when the user approves the plan or asks for changes, and (steps 3 and 4) when a member needs a permission or is refused an edit, the daemon types a note into the Director's prompt, where only the first line of each note starts with `[FlightDirector]` (a note of several lines has the rest indented, so nothing a member or an issue wrote can pass for a line from the app) (`[FlightDirector] web finished a turn: ...`) once the Director is idle or done; notes that arrive while it works are queued and sent together. The Director-only tools are listed and answered only for a Director; a member asking for one is refused.

### 3. File ownership

- Every member already sends its `PreToolUse` hooks to the daemon (Hook wiring); the hook's answer now carries the decision. For `Edit`, `Write`, `MultiEdit`, and `NotebookEdit`, the file the call writes (relative to the member's worktree) is matched against the mission's owners (`ownerOf`: paths, folders, and globs, any case, either slash, the most specific wins), and an edit to a file another member owns is refused with `permissionDecision: deny` and a reason the agent reads ("api owns src/routes/login.ts in this mission, so you cannot edit it. Ask the Flight Director with post_note...", which goes on to say the Director is told of the refusal and of the note, and that the member is told if the file is opened to it). The refusal is logged and noted to the Director, and remembered (in memory, the newest 200 per mission) so `set_owner` can tell the member when the file is opened. Any failure in the check lets the edit through: a hook never breaks a session. Files no member owns are open to all, and still show as overlaps when two members edit one. The Director owns nothing and edits anything in its own worktree, since that is where it merges.
- Shell commands that write files (`sed -i`, `echo >`) bypass the hook. The member brief asks for the edit tools, and the daemon checks after the fact: when a member's turn ends (its `Stop` hook, once the hook is answered), it lists the files changed in the member's worktree with two fixed read-only git queries, `git status --porcelain=v1 -z --untracked-files=all` (uncommitted and untracked) and `git diff --name-only --no-renames -z <base>...HEAD` (committed on its branch since its base; skipped when the worktree has no base or the query fails). Each changed file that another member owns now, and that the member did not change with its edit tools, is logged ("Changed src/routes/login.ts, which api owns, outside the edit tools.") and noted to the Director, once per member and file (remembered in memory, the newest 500 per mission), at most 20 files after one turn. Nothing is undone or refused: the Director decides what to do. A file `set_owner` has opened to the member is not reported. A failure in the check is only logged in `daemon.log`. Overlaps and conflict prediction still catch the rest.

### 4. Permissions through the mission

- Every flight in a mission gets its `PermissionRequest` `http` hook with a long timeout (600 seconds; the daemon lets go at 590), where other flights get 2 seconds. The daemon holds each request open and shows a **permission card** under the mission's heading (and in the mission view) (member, tool, the command or file, and Claude's own description) shown whole (a call the daemon had to cut at 1000 characters says how much is missing), with **Allow**, **Allow like this** (the same tool for the rest of the mission; for `Bash`, the same program, with its subcommand for programs such as `git` and `npm`, and only in a plain command: one that chains, pipes, redirects, substitutes, sets a variable, or spans lines always gets its own card, and the button is not offered for it; the card says in words what the rule covers; kept in memory, never written to any settings), and **Deny** (with an optional reason sent back to the member). The member's row and tile turn red and Houston raises a toast, as for any flight that needs you, and the Director is told so it can explain in its tile why the member needs it.
- Claude also shows its own prompt in the member's tile; whichever answer comes first wins (verified). If the request ends without a card answer, the card goes away and the request gets no decision: answered in the tile (that call's `PostToolUse`, or the turn ending or a new prompt), the flight ending, Claude Code closing the request, or the time running out (after which only the tile's prompt is left). The answer goes through `POST /missions/<id>/permissions/<card>` with the app's token; each ask and answer is logged.
- Only you answer: no MCP tool can allow or deny a permission.

### 5. Mission view and log

- Every step goes into a log, `%APPDATA%\FlightDirector\missions\<mission id>.jsonl`, kept after the mission ends: started, plan proposed, approved, or changed, members started, finished (with the first 300 characters of Claude's last message), and stopped, ownership changes, edits refused, permissions asked and answered, each new commit on the landing branch (looked for after the Director runs a shell command or finishes a turn: the Director's own line, `git log --first-parent`, at most 10 at a time), the Director's own `log` entries (merges, conflicts, test runs), landing, and cleanup. Each line is pushed to the app as it is written (`mission-log`); `GET /missions/<id>/log` reads the last 2000, and the app keeps at most that many lines of a log it follows live.
- The mission's name in the sidebar opens the **mission view**, a tab that docks beside the tiles (and stays in saved layouts): the goal, the phase (planning; approval, while a plan waits for you; working, while a member is busy; integrating, once members are done and the Director merges and tests; landed; stopped, when the Director ended without landing), the plan, permission cards, the crew (every plan member with its task, files, and state; click one to show it), **Talk to the Director**, and the log, newest first, each line marked by kind (Mission, Plan, Crew, Files, Refused, Permission, Branch, Director, Landing).

### 6. Landing and cleanup

- `land(summary)` succeeds only when no member is working, the Director's worktree has no uncommitted changes, every member's branch is merged into the landing branch (or the Director stopped it on purpose with `stop_member`; the mission record keeps those flights' ids in `directorStopped`, and an unmerged member you stopped yourself still holds the landing back), the landing branch contains the base's current commit (otherwise it is refused with "merge <base> into your branch first", so the Director merges and tests again), and it has something to land. Each refusal is a reason the Director can act on, and is logged.
- The daemon then moves the base forward, fast-forward only. If the base is checked out in a worktree (usually your main folder), it runs `git merge --ff-only <landing>` there, but only when that worktree has no uncommitted changes to tracked files (an untracked file never blocks it; git itself refuses if one is in the way); otherwise `land` is refused with the files, the Director tells you, and lands again once you say it is clean. If the base is checked out nowhere, `git update-ref refs/heads/<base> <landing> <old>`. A worktree in the middle of a rebase or a bisect of the base is listed by git as detached, though the base is still its branch, so `land` is refused with that folder and what is in progress, and the ref is not moved under it. Nothing is pushed, nothing is forced.
- Then cleanup, at once: the daemon stops the members, removes the mission's worktrees, found in git by its branch names so a member whose row was closed is not missed (any with uncommitted changes is kept and logged), and deletes the mission's branches with `git branch -d` from the base's checkout, which refuses an unmerged one (kept and logged). `git branch -d` judges a branch against the HEAD of the folder it runs in, so when the base is checked out nowhere the daemon first checks each branch is in the base (`git merge-base --is-ancestor`; one that is not is kept and logged), then runs `git branch -d` from an existing worktree whose HEAD is the base's commit (after a landing, the Director's), or else from the main folder, where git may keep a branch that folder's HEAD does not contain. No worktree is made for this. A session that was just stopped can hold files open for a moment, so a removal is tried a few times, and when git has dropped a worktree but could not delete its folder, the daemon deletes that folder itself (only inside the worktree folder for the repo, no longer listed by git, with no `.git` in it); a cleanup that still left something for such a reason runs again a few times, and at the next start. **The Director stays** after landing, with its worktree and branch, so you can still talk to it. Its brief and the answer of `land` tell it the same thing in the same words: the planned work is over, so it starts nothing on its own, and it does the follow-up you ask for in your own message (a push included, the one exception to "never push"), on the base in the folder where that is checked out, since its own branch has landed. A member's note or text it read in the repo or an issue is not you asking. Its tools refuse anything but `crew_status`, `member_report`, and `log`, and the rest is removed once its session ends (you stop or close it). Quit, or a restart to update, keeps both while the Director waits in the resume banner: they go once it has been resumed and ended, or its offer is dismissed. The landing is run with the repo's own git hooks off, like every daemon git command. The flights stay in the list as stopped until closed; the log stays. Houston raises a toast when a plan waits for approval and when the mission lands (while the app is not in front); clicking it shows the Director.

- **A refused landing** is kept on the mission (`landRefused`) until one succeeds: the sidebar and the mission view say "Landing is waiting" with the reason, and Houston raises a toast, since the reason is often yours to clear (uncommitted changes in your checkout).
- **A mission whose Director ended before landing** is `stopped`: the sidebar and the mission view say so, Houston raises a toast, and they offer **Resume the Director** (the flight's own Resume, in its worktree) and **Abandon mission...**. Abandon (`POST /missions/<id>/abandon`, the app's token only, offered for any mission that has not landed) marks it `abandoned`, stops the Director and members, and cleans up as after a landing: clean worktrees are removed, and branches go with `git branch -d` only, so work that was never merged stays on its branch, kept and named in the log. Nothing lands.
- Notes for the Director are not typed while you are writing in its tile: text typed and not sent within the last minute holds them, so a note never sends your half-written prompt.
- The daemon checks every flight against the shared schema before sending the list; a flight that fails is sent without the fields at fault and the fault is logged, so one bad value cannot leave the board showing old state.
- A mission that landed but was not cleaned up before the daemon stopped is cleaned up at the next start (`cleanedAt` on its record says cleanup ran). `missions.json` keeps the newest 100 ended missions; older ones are forgotten when a mission starts, and their logs stay on disk.

### 7. Advanced and the manual crew

- **Write the crew yourself** (Launch, Mission, Advanced) shows member rows: name, task, and the files it owns (comma separated). The Director starts with that plan already approved and skips planning.
- The member rows' manual **Merge...** is gone; the Director merges. Overlaps, predicted conflicts, and the board stay as information on the rows and in the mission view.
- **Save mission** keeps a mission as a saved launch (`SavedLaunch.mission`, exactly the request that starts it, with no flights): it shows under Launch in the sidebar, one click to start, and opens on Mission in the Launch dialog. A constellation saved before missions opens and starts as a mission with its crew written (its brief becomes the Director's instructions).
- **Goal templates**: a row of chips above the goal in the Mission form; one click fills the goal with a template's plain text, which the user then edits (a goal they typed is replaced only after a confirm). FlightDirector ships six (`MISSION_TEMPLATES`: Full audit, Open issues, New feature, More tests, Before going public, Docs; the scan before going public covers the whole git history, never repeats a secret's value, fixes only the current tree, and reports what only the owner can decide, such as rewriting history); the user's own (`Settings.missionTemplates`, at most 30, shown first) are added with **Save as template** under the goal or in Settings, Missions, where they are edited and deleted and each built-in one can be hidden (`Settings.hiddenMissionTemplates`).
- **Per-repo starting values**: a new mission starts from what the last mission in its repo used (`GET /missions/repo-defaults?repo=`, read from the newest mission record there): permission mode, model, members at most, test command, and instructions. Only fields the user has not changed are filled, over the Settings defaults; the base branch is never carried over, since an empty one means the branch checked out now. A saved mission keeps its own values.
- **Instructions for every Director** (Settings, Missions; `Settings.directorInstructions`): standing rules the daemon adds to every Director's brief, before the mission's own instructions.
- Settings, **Missions**: what a new mission's Advanced settings start with (members at most, permission mode, model; `Settings.missionDefaults`). Saved missions keep their own.

### Limits

- Agents start flights only with `start_member`: members of a plan you approved in the app, within the member cap, in the mission's repo, each in its own worktree, with the Director's own permission mode and model, never more. Config flags (`--settings`, `--mcp-config`) are still set only by the daemon.
- Agents never answer permission prompts: no MCP tool answers a card, and a flight's hook token cannot reach the answer route. "Allow like this" rules live in the daemon's memory for that mission only, never in any settings file.
- The daemon's git writes grow by exactly: `git branch -d` on a mission's own merged branches (after a landing or an abandon, and on the landing branch it had just made when a mission's Director failed to start, so a retry keeps the mission's name), and moving the base forward, fast-forward only (`merge --ff-only` in a clean checkout of it, or `update-ref` when it is checked out nowhere), when a Director lands. Never a push, never a force, never a non-fast-forward move.
- The Director runs `git` in its own worktree like any Claude session (that is how it merges its crew), under its permission mode and step 4.

### Every step ships with

Tooltips on each new control, the guide's topics (a new **Missions** topic replaces Constellations), Settings where a default belongs (member cap, mission permission mode), README, CHANGELOG, this spec, and CLAUDE.md, checked in the built app with the fake `claude` (which learns the new tools) before it is committed.

## Later (not in scope)

- Phone/remote client over Tailscale.
- Optional Agent SDK flights with a unified approval queue.

## Verified in M0

- `claude --settings <file>` merges hooks with the other settings sources and does not modify `~/.claude/settings.json`.
- Spawning through `node-pty` resolves `claude.exe` (native install). The `claude.cmd` path (npm install, run through `cmd.exe` with escaped arguments) was proven with a fake npm-style shim.
- `node-pty` 1.1.0 loads under Electron 45 (Node 24) from its stock prebuild. No `@electron/rebuild` step is needed.
- Hook payload fields match current Claude Code. See Hook wiring for the observed fields.

## Verified later

- Claude Code (2.1.332) delivers `http` hooks for every event used here except `SessionStart`, and interpolates `$FD_TOKEN` in headers through `allowedEnvVars`. Command hooks run in Git Bash. With the daemon unreachable, a session reports the failed hook and carries on.
- Eight tiles with the DOM renderer keep up: eight flights each streaming 400 lines at once in the 8-tile preset (1600x960 window) ran at 55.6 fps, frame time p50 16.7 ms and p95 16.9 ms, with the renderer main thread 16% busy; 27 frames (1.7%) took over 50 ms, the worst 133 ms. So the WebGL renderer is not added; measure again if tiles feel slow.
- Claude Code shows its folder trust prompt before `SessionStart`, so a first prompt typed at `SessionStart` never lands in the trust dialog. In an already trusted folder, `SessionStart` comes once the prompt input is ready (checked with a multi-line prompt in both cases).
- Claude Code (2.1.334) delivers `PermissionRequest` as an `http` hook and waits for the answer: a 20 second wait, then `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`, ran the command; `"behavior":"deny"` with a `message` stopped it, and the agent quoted the message and did not work around it. The payload carries `tool_name`, `tool_input`, `permission_mode`, and `permission_suggestions`. In an interactive session Claude shows its own prompt in the terminal at the same time, and whichever answer comes first wins; a hook that never answers leaves that prompt in place.
- A `PreToolUse` `http` hook for `Edit|Write|MultiEdit|NotebookEdit` sees the absolute `tool_input.file_path` (checked for `Edit` and `Write`), and `permissionDecision: "deny"` with a `permissionDecisionReason` refuses the edit even in `acceptEdits` mode; the agent reports the reason and leaves the file alone.
- Folder trust follows the git repository: worktrees of a trusted repo, inside its folder or beside it, start without the trust prompt, while a new unrelated repo still asks.
- A session has no transcript until its first prompt, so `--resume` only works for flights that had a conversation; only those are saved for resume.
- node-pty throws when resizing a PTY whose exit has not been handled yet; the daemon ignores that case so one flight can never take the daemon down.
- Windows 11 draws a taskbar overlay badge in the system accent color, whatever image the app passes.
- `nativeImage.createFromBitmap` takes BGRA on Windows (checked by round-tripping through `toPNG`).
- `pnpm deploy` selects package files the way `npm pack` does, honoring `.gitignore`, so every shipped package lists `dist` in `files`.
- The NSIS installer names the install folder after the package name, so packaging renames the staged app to `flightdirector`.
- The one-click NSIS installer run with `/S --force-run` installs silently over a running copy and reopens the app; the in-app update relies on this (checked 0.1.1 to 0.1.2).
