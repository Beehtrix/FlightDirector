# Assistant stage 3 (#394): Full mode ("act as me"), the Assistant log, and the rule change

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An opt-in level, Full, where the Assistant acts with the user's authority in the app (answers permission cards, approves plans, lands and abandons missions, closes flights, removes worktrees, changes settings), which it can never give itself, with everything it does visible afterwards.

**Architecture:** The level is `settings.assistant.mode` (`limited` when unset). The daemon holds it in memory for the run: read once from `settings.json` at startup and changed only by the app's own `PUT /settings`, so nothing written to the file while the daemon runs changes it. Every tool call reads that in-memory level. Full-only tools call the same functions as the app's routes, extracted so both share them, each saying who acted. A PreToolUse guard on the Assistant's own flight refuses its edits and shell commands that reach the app's data outside its own folder.

**Spec:** `docs/superpowers/specs/2026-12-09-assistant-design.md` (Two levels of power, Settings, Docs and copy). Issue #394. Builds on stages 1 and 2.

## Global constraints

- Full is never self-granted: no tool changes `assistant.enabled` or `assistant.mode`; `set_settings` refuses the Assistant section.
- The Assistant never answers its own permission cards, in either level.
- In Limited every Full-only tool refuses, and says to use `ask_user` or what the user should click.
- Everything done on the user's behalf is in the Assistant log and marked "by Assistant" where it shows.
- The exception to CLAUDE.md's "only the user answers a permission or approves a plan" is written down precisely: the Assistant's flight only, in Full only, by the user's opt-in.

## Calls made in this plan (builder's, check these)

- **The level is held in memory.** The Assistant is a Claude Code session with a shell, running as the user, so it could write `settings.json` itself. A change to the file while the app runs is ignored (and overwritten by the next save); the level changes only through the app. A file changed while the app is closed would be read at the next start: that is the same trust the app already places in its data folder, and the two guards below are there for it.
- **A guard on the Assistant's own flight.** Its PreToolUse hook refuses Edit, Write, MultiEdit, and NotebookEdit on a file in the app's data folder outside its own `assistant\` folder, and Bash or PowerShell commands that name that folder, name `AppData` together with `FlightDirector`, or climb out of its folder with `..`. It is defense in depth, not a wall: a shell has many spellings.
- **Changed in review:** the level no longer comes from the settings at all. It starts Limited on every run and changes only through `POST /assistant/level`; after a restart the board asks once whether to keep Full; settings are served from memory; `approve_plan` takes a digest of the whole plan. See docs/SPEC.md, Assistant, stage 3.
- **Full is always visible.** While the level is Full the Assistant's row carries a "Full" mark, and the board note says so once per run of the app after a restart, with **Turn off**.
- **`set_settings` refuses `assistant` and all of `hotkeys`**, not only the keys that reach or stop it: one rule that cannot miss one.
- **`land_mission` types a note to the mission's Director** asking it to land, since landing is the Director's own tool; the app has no Land button to map to.
- **`approve_plan` takes the plan's summary** as the Assistant read it and refuses when the plan has changed since, as the app's own Approve does.
- **In Full, `prompt_flight` types into any running flight** (also one that needs you, and text that starts with `/`): the spec lifts those limits. It still never types into its own flight or the sign-in flight.
- **Flights the Assistant starts** carry `startedBy: 'assistant'`, shown on their row.
- **The log view** is in Settings, Assistant: the newest 200 lines, with a button to open the folder.

## Review focus

1. Any path from the Assistant to `assistant.mode` or `assistant.enabled`: the tool, a nested or oddly cased key, the settings route with its own token, a settings file written mid-run.
2. A Full-only tool called in Limited, and a level turned off while a call waits.
3. Its own permission card answered through `answer_card` by id.
4. A plan replaced between `mission_detail` and `approve_plan`.
5. The guard: paths written with forward slashes, another case, a trailing dot, or `..` from its own folder.

---

### Task 1: The level, shared and in the daemon

`Settings.assistant.mode?: 'limited' | 'full'`; `assistantLevel(settings)`. `AssistantService.level()` (in memory, as above), set at the first settings read and by `settingsChanged`. `FlightInfo.startedBy?: 'assistant'` (kept on resume). Tests: the level follows `settingsChanged` and not the file; `PUT /settings` with a flight's token is 401.

### Task 2: The guard

`packages/daemon/src/assistant-guard.ts` (pure): `guardedCall(payload, { dataDir, own }): string | null`, used by `handleHook` for the Assistant's flight's PreToolUse (a `denyAnswer`, logged). Tests for each spelling in Review focus 5, and that work inside its own folder and in other folders passes.

### Task 3: Full-only tools

Extract from the routes, each taking `by: 'user' | 'assistant'`: `approvePlan`, `answerMissionCard`, `answerFlightCard`, `abandon`. Tools: `answer_card { card, decision, reason? }`, `approve_plan { mission, summary }`, `land_mission { mission }`, `abandon_mission { mission, why }`, `set_settings { settings }`; `close_flight` and `remove_worktree` skip their card in Full; the launch, mission, and prompt limits are lifted in Full. Mission log lines say "The Assistant (for you) ...". Tests: each refuses in Limited with the `ask_user` hint; `set_settings` refuses `assistant` and `hotkeys`; its own card is refused; every action is logged; a level turned off applies on the next call.

### Task 4: UI

Settings, Assistant: Level (Limited / Full) with the confirm dialog that spells out the risk and needs a tick before its button works; the log view (`GET /assistant/log`); the "Full" mark on the row and the once-a-run note; "by Assistant" on rows of flights it started. Tests for the confirm and the mark.

### Task 5: Docs

CLAUDE.md (the exception, stated precisely), `docs/SPEC.md` (stage 3, Security), `SECURITY.md`, README and the site (the risk of Full in one plain sentence), HelpDialog, CHANGELOG. Then a fresh review, fixes, and push.
