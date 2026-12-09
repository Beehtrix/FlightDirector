# Assistant: an app-wide agent you talk to

Status: approved by the owner on 2026-12-09, including the Full-mode exception to CLAUDE.md's rule that only the user answers a permission or approves a plan (see Constraints). Date: 2026-12-09.

## Intent

FlightDirector runs many Claude Code sessions, but the user still drives the app by hand: opening Launch, starting missions, watching for cards, switching tiles, changing settings. The Assistant is one more Claude Code session, always there, that the user talks to in plain language and that drives the app for them: starting launches and missions, prompting and stopping flights, telling them what needs them, and (when the user allows it) acting as them in full, including approvals and anything they could do with the mouse and keyboard in the FlightDirector window.

It should feel like asking a colleague who has the app open: "start a flight on #352 in the FlightDirector repo with a worktree", "what needs me?", "land the auth mission once its tests pass", "turn off toasts while I present".

## Goals

- An Assistant that is on by default and can be turned off in Settings.
- The user talks to it inside the app, and can reach it from anywhere with a hotkey.
- It can do anything the app can do, through app tools served by FlightDirector, not by scraping.
- One-click quick actions: premade prompts for common workflows, editable, with the user's own added.
- Two levels of power:
  - **Limited** (the default): reads everything, starts launches and missions, prompts and stops flights, and brings approvals to the user with its recommendation. Destructive steps ask the user first.
  - **Full ("act as me")**: opt-in, labeled dangerous. It can also answer permission cards, approve mission plans, land missions, close flights, remove worktrees, change settings, and drive the FlightDirector window with mouse and keyboard.
- Full stays on once the user opts in, across restarts, until they turn it off.

## Non-goals

- Control of anything outside the FlightDirector window (other apps, the desktop, the browser).
- A new way to run Claude: the Assistant is a normal FlightDirector flight running `claude` like every other.
- Pushing, force-moving branches, or any git write beyond what the app already does for launches and missions.
- Voice input (possible later).

## Anti-goals (failure even if it works)

- The Assistant can raise its own power: it must never be able to switch itself from Limited to Full, or approve the danger confirm.
- Limited quietly behaves like Full through a side door (window clicks, a settings write, a prompt typed into another flight that approves on its behalf).
- A decision made on the user's behalf that the user cannot see afterwards.
- The Assistant makes the app slower or costs tokens while idle.

## Constraints (from CLAUDE.md and docs/SPEC.md)

- The daemon is the source of truth. The Assistant's state (that it exists, its session, its mode) lives in the daemon and settings, not the renderer.
- No arbitrary command execution from the API. The Assistant's app tools map onto intents the daemon already performs (start flight, start mission, prompt, stop, close, answer a card, land, remove a worktree, save settings). The Assistant's own shell use is Claude Code's, in its own folder, under its own permission prompts, like any flight.
- Tool endpoints follow the board's rules: `/mcp/<flightId>`, reachable only with that flight's hook token read from `${FD_TOKEN}`; the generated MCP config never contains a token; tools are listed and answered only for the Assistant's flight (as Director tools are only for the Director).
- **Rule change required.** CLAUDE.md today says only the user answers a permission or approves a plan, "no MCP tool or flight token can". Full mode is a deliberate, user-opted exception, scoped to the Assistant's flight only. CLAUDE.md, docs/SPEC.md (Security), and SECURITY.md must be updated to say so, and to say it never applies in Limited mode or to any other flight.
- Renderer has no Node access; Electron main validates every IPC message and sender. Window control is implemented in Electron main.
- Windows-first; Brand rules (red only for "needs you"); writing style (no em dashes, spec vocabulary).

## Approaches considered

1. **A pinned Assistant flight with app tools (chosen).** The Assistant is a Claude Code session in a terminal tile, pinned at the top of the flight list and summoned with a hotkey. Its app tools are served by the daemon like the Director's. Quick actions type their prompt into it. Reuses tool serving, resume, permission cards, Houston, tiles and pop-outs. Talking to it is typing in a terminal.
2. **A chat panel over headless Claude Code** (`claude -p --output-format stream-json`). A real chat UI with inline buttons, but a second way of running Claude that must track Claude Code's changes and re-create its question and permission prompts. Much more to build and to break. Left as a possible later front end on the same tools.
3. **Quick actions with no agent.** Cannot "do anything I need". Dropped.

The user picked approach 1, and agreed that window control is part of it (below).

## Design

### The Assistant flight

- A flight with a new role, `assistant` (alongside `director` and `member` in `FlightRole`). At most one exists.
- Started by the daemon when the app starts if the Assistant is on (Settings). It resumes its own last conversation (`claude --resume`) without asking: a deliberate, narrow exception to SPEC's "nothing restarts without asking", which the user opted into by leaving the Assistant on. If its session cannot be resumed, it starts a fresh one.
- If it exits (`/exit`, a crash, Stop from its row), it stays stopped; its pinned row offers **Start Assistant**. No automatic restart loop.
- First run (new installs, and existing users after the update): if Claude Code is not signed in, the pinned row shows the existing sign-in line instead of starting it. Claude Code's folder trust prompt for its app-data folder appears in its tile the first time, like any flight; the board note (see "Calls made") says so.
- Houston: the Assistant reaching `done` after a reply raises no toast and is not counted in the tray or taskbar. Its `needs-you` (its own permission prompts, an "Assistant asks" card) is red and toasts as usual. Its cards sit under its pinned row, not in the flight-card list.
- Runs in its own folder under app data (`%APPDATA%\FlightDirector\assistant\`), not in a repo, so its own file and shell work is confined to a scratch folder by Claude Code's normal trust and permission prompts. (Builder's call whether this folder holds a CLAUDE.md that explains the Assistant's job and tools; recommended.)
- Uses the board MCP config mechanism (`--mcp-config <generated file>`), with the Assistant tool set below.
- Shown pinned at the top of the flight list, with its own mark (not a status color; red stays "needs you"). It has a tile like any flight, can be popped out, and a global/in-app hotkey (new HotkeyAction `assistant`) focuses its tile, creating one if needed.
- It is not counted in bulk actions (close all, prompt all) and cannot be closed by them. Turning the Assistant off in Settings stops it.
- Idle cost: Claude Code sends nothing while waiting for input, so an idle Assistant costs no tokens.

### Quick actions

- A row of buttons above or in the Assistant's tile (and in the command palette), each a saved prompt. Clicking one focuses the Assistant and types the prompt (with its placeholders filled from context: the selected flight, the current repo, the issue under the cursor).
- Starting set (editable, can be hidden, like mission templates): "What needs me?", "Summarize what every flight did today", "Start a flight on an issue…", "Plan a mission for…", "Tidy up finished flights", "Check every flight's tests".
- Stored in settings like `missionTemplates` / `hiddenMissionTemplates`; edited in Settings, Assistant.

### Two levels of power

The daemon decides on every tool call; the mode is read from settings at call time, never from anything the Assistant says.

| Capability | Limited | Full |
|---|---|---|
| Read flights, missions, cards, git summaries, settings, notes | yes | yes |
| Start launches (with worktrees) and missions | yes, no looser than the default mode, not in a drive root or the home folder (else asks) | yes |
| Prompt a flight, stop a flight, steer a mission's Director | yes | yes |
| Bring an approval to the user with a recommendation | yes | yes |
| Answer a permission card (any flight's) | no | yes |
| Approve a mission plan, land a mission, abandon a mission | no | yes |
| Close a flight, remove a worktree, forget a mission | asks the user (card) | yes |
| Change settings | no | yes, except the Assistant section |
| Look at the FlightDirector window | yes | yes |
| Click, type, press keys, scroll in the window | no | yes, except the Assistant controls |

- **Asking the user** in Limited: a new card kind, "The Assistant asks", shown like a permission card with Allow and Deny, carrying what it wants to do and why. Answered only by the user.
- **Full is never self-granted.** No tool can change `assistant.mode` or `assistant.enabled`; the settings tool refuses the Assistant section; window control refuses the Assistant controls (below).
- **Turning Full on:** Settings, Assistant, "Let the Assistant act as me". A confirm dialog spells out the risk in plain words: anything the Assistant reads (a README, an issue, a flight's output, a web page) could steer it into approving or deleting something; it acts with the user's rights in every repo the app can reach. The user types or clicks an explicit confirm. Full then persists in settings until turned off. Turning it off takes effect on the next tool call.
- **Its own permission prompts:** the Assistant never answers its own permission cards, in either mode. Its own Claude Code permission mode is a setting like any flight's (the user can choose a looser mode for it knowingly). (Coordinator's call, see "Calls made".)
- **Visible trail:** every write action the Assistant takes, in either mode (a launch or mission started, a prompt sent, a flight stopped or closed, a card answered, a plan approved, a landing, a setting changed, a window click or keystroke), is logged with "by Assistant" in a new Assistant log (one `.jsonl` in app data, like mission logs, pruned like them) and marked "by Assistant" where the action shows (mission log lines, the card's history, the flight's row). Prompt text the Assistant sends is stored in full in that local log; the diagnostics report leaves the log out, like other content. The Assistant section in Settings links to the log.

### App tools (daemon, `/mcp/<assistantFlightId>`)

Listed and answered only for the flight whose role is `assistant`. Each validates its input with zod (as the Director tools do after #306) and maps to an existing daemon service; none runs a command. Initial set (names indicative, builder may refine):

- Read: `app_status` (flights, missions, cards, sign-in, update state), `flight_detail` (status, summary, recent output tail, git summary), `mission_detail`, `list_cards`, `get_settings`, `list_launches`, `list_issues` (the Issue picker's query).
- Act (Limited and Full): `start_launch` (rows as in the Launch dialog: folder, worktree, branch, base, prompt, mode, model), `start_mission` (repo, goal, template), `prompt_flight`, `stop_flight`, `ask_user` (creates an "Assistant asks" card and returns the answer or a timeout).
- Act (Full only): `answer_card` (allow, deny, allow like this for mission cards), `approve_plan`, `land_mission`, `abandon_mission`, `close_flight`, `remove_worktree`, `set_settings` (refuses the Assistant section and hotkeys that would remove the user's way to stop it).
- Each Full-only tool in Limited answers with an error that tells the Assistant to use `ask_user` or to tell the user what to click.
- **`start_launch` and `start_mission` in Limited** (decided with the user): the permission mode of a flight or mission the Assistant starts can be no looser than the user's default mode in Settings; it may choose a stricter one (plan). Folders (and `--add-dir` extra folders) may be any folder the Launch dialog accepts, except a drive root or the user's home folder. A looser mode or one of those folders is not refused outright: it goes through an "Assistant asks" card, and the launch starts only if the user allows it. Full lifts both limits.
- **`prompt_flight` in Limited** sends text only, as one bracketed paste through the existing `promptPaste` path (control characters stripped), then Enter. It is refused while the target is `needs-you` or `starting` (Claude Code is showing a prompt the text could answer), and refused when the text starts with `/` (slash commands such as `/permissions` can change the flight's own limits) or would change mode (Shift+Tab is a control key and is never sent). Full lifts these limits.

### Window control (Electron main)

- Served to the Assistant as more tools on the same MCP endpoint: the daemon forwards them to Electron main, and main answers them. One MCP config, the same token rules. There is no daemon-to-main request channel today (main only reads the daemon's ready line and closes its stdin to stop it; Houston state reaches main from the renderer over IPC), so this needs a new one, for example request/response messages on the daemon process's stdio. (Builder chooses the transport if it keeps those rules; it must not open a DevTools port or any listening socket in the shipped app.)
- Tools: `window_look` (a screenshot of the main window via `webContents.capturePage`, plus an outline of what is on screen: the accessibility tree of the page, with each control's role, name, and an id), `window_click` (by outline id; coordinates only as a fallback), `window_type`, `window_key`, `window_scroll`. Pop-out windows are included by window id.
- Input is delivered in-process (`webContents.sendInputEvent` or `webContents.debugger` attached in main), never through an open port.
- Limited: `window_look` only. Full: all.
- **Protected controls:** carry a marker (for example `data-assistant-protected`), and main refuses an Assistant click, type, or key whose target is inside one:
  - the Assistant's Settings section, its on/off switch, and the Full confirm dialog (all window input is refused while that dialog is open);
  - the Assistant's own tile and pop-out (so it cannot answer its own Claude Code prompts by typing into itself) and its own cards;
  - Settings, Hotkeys (so it cannot rebind or clear the keys that reach or stop it), matching what `set_settings` refuses;
  - the Stop and Close actions of its own row, and Quit.
  Coordinate clicks are resolved to the element under the point and checked the same way. App-wide hotkeys sent by `window_key` are checked against the action they trigger, so a key cannot reach a protected action either.
- **Visible while driving:** while a window tool runs and for a few seconds after, a banner reads "Assistant is using the app" with a Stop button. Any real mouse or keyboard input from the user cancels the Assistant's pending window actions.

### Settings, Assistant section

- Assistant on/off (on by default for new installs and existing users on update).
- Level: Limited / Full ("Let the Assistant act as me", with the confirm).
- Quick actions editor.
- The Assistant's permission mode and model (like a flight's).
- A link to the Assistant log.

### Docs and copy

- docs/SPEC.md: a new Assistant section; Security updated (the Full exception, the protected controls, the log).
- CLAUDE.md architecture rules: the exception stated precisely (Assistant flight only, Full only, user opt-in, never self-granted).
- README and site: the feature, and the risk of Full in one plain sentence.
- HelpDialog: an Assistant topic.

## Calls made by the coordinator (check these)

- The Assistant runs in its own app-data folder, not in a repo.
- It never answers its own permission cards, even in Full.
- Window tools go through the daemon's MCP endpoint and are forwarded to main, so the token rules stay as they are.
- In Limited, destructive steps (close, remove worktree, forget) ask through a new "Assistant asks" card rather than failing.
- The Assistant cannot change settings that would remove the user's way to stop it (its own section, the hotkeys that reach it).
- On by default also for existing users after an update; first start shows a one-line note on the board saying the Assistant is on and where to turn it off.
- It resumes its own conversation at app start without asking (the one exception to "nothing restarts without asking"); if it exits, it stays stopped until Start Assistant.
- Limited `prompt_flight` is text only, never to a flight that is showing a prompt, never a slash command.
- Protected controls also cover its own tile and cards, Settings > Hotkeys, Stop and Close of its own row, and Quit.
- The trail logs every write action in both modes, with prompt text, locally; diagnostics leave it out.
- Houston: no toast or count for its `done`; its `needs-you` behaves as usual; its cards sit under its row.

## Left to the builder

- Exact tool names, schemas, and how many tools (keep each one mapped to an existing daemon service).
- Where quick-action buttons sit in the tile (above the terminal or in a header strip).
- The accessibility-tree format given to the Assistant and how ids are kept stable between `window_look` and a click.
- How many issues to split the work into, and the order (suggested below).

## Suggested delivery order

1. Assistant flight, role, pinning, hotkey, on/off setting, read-only app tools.
2. Act tools for Limited, "Assistant asks" card, quick actions.
3. Full mode: opt-in confirm, Full-only tools, the Assistant log, CLAUDE.md/SPEC/SECURITY changes.
4. Window control: `window_look` (both modes), then input tools with protected controls and the driving banner (Full).
