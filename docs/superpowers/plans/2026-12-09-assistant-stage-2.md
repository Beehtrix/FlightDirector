# Assistant stage 2 (#393): Limited actions, "Assistant asks" cards, and quick actions

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Assistant can act within fixed limits, asks the user through a card for anything beyond them, logs what it does, and has one-click quick actions.

**Architecture:** Act tools join the read tools on the Assistant's MCP endpoint. Each maps to a daemon service the app already has (start a flight, start a mission, type a prompt, stop, close, remove a worktree). A pure `limits` module decides, from settings and the request alone, whether a call runs, is refused, or needs the user; the last becomes an "Assistant asks" card held by an `AssistantAsks` desk and answered only through routes behind the app's token. Every write is appended to `assistant-log.jsonl`.

**Tech stack:** TypeScript strict, zod, Vitest (fake PTY), React.

**Spec:** `docs/superpowers/specs/2026-12-09-assistant-design.md` (Two levels of power, App tools, Quick actions). Issue #393. Builds on `docs/superpowers/plans/2026-12-09-assistant-stage-1.md`.

## Global constraints

- The daemon decides on every call from settings, never from what the Assistant says.
- No tool runs a command: each calls a daemon service the app's own routes call.
- "Assistant asks" cards are answered only by the user through the app's routes; no MCP tool or flight token can answer one.
- Tests never need a real `claude` or `gh`. `pnpm verify` before every commit.
- Copy: plain, no emojis, no em dashes. Red only for "needs you".

## Calls made in this plan (builder's, check these)

- **The user's default mode.** Settings has a default mode only for missions. For a flight, the Assistant may leave the mode unset (the user's Claude Code default applies) or choose `plan`; any other mode asks. For a mission, the limit is the mission default from Settings (the built-in one when unset), by the order plan, manual, acceptEdits, auto.
- **Folders that ask:** a drive root (`C:\`), a share root (`\\host\share`), `/`, and the user's home folder itself, for the flight's folder, a mission's repo, and each `--add-dir`. Folders inside the home folder are fine.
- **`prompt_flight` in Limited** types only into a flight that is idle or done (the app's own rule for a prompt sent to several flights), so never one that is needs-you, starting, or working. Text whose first character is `/`, `!`, or `#` is refused: `!` runs a shell command in Claude Code and `#` writes to its memory, so both are side doors like a slash command.
- **No `forget_mission` tool:** the app has no such action for the user; missions are forgotten by themselves.
- **`close_flight` and `remove_worktree` exist from this stage** and always go through a card in Limited (stage 3 lets Full skip the card).
- **A card waits 590 seconds** (as a permission card does), then the tool answers that the user has not decided.
- **Its own permission mode and model** are settings (`assistant.permissionMode`, `assistant.model`), applied the next time it starts. `assistant.mode` is kept for the Limited/Full level of stage 3.
- **Quick actions** sit in a strip above the terminal in the Assistant's tile and in the palette. One that ends with `...` is typed and left for the user to finish; the others are sent. Placeholders: `{flight}` (the last focused flight that is not the Assistant) and `{repo}` (its folder); a quick action that needs one is disabled without it. No `{issue}` placeholder: the app has no "issue under the cursor".
- **Houston:** a waiting "Assistant asks" card counts as the Assistant needing you (red dot on its row, a toast, the tray count).

## Review focus

1. A launch whose folder is written differently (`c:/`, `C:`, a trailing slash, the home folder in another case) must still ask. Test in Task 1.
2. A card allowed after the Assistant's flight has ended, or twice, must do nothing. Test in Task 2.
3. `prompt_flight` text with leading spaces or newlines before `/`, and control characters, must be refused or stripped. Test in Task 3.
4. A start that needs a card and is denied or times out starts nothing and says so. Test in Task 3.
5. A settings file with a bad quick action keeps the valid ones. Test in Task 4.

---

### Task 1: Shared schemas and the limits

**Files:** `packages/shared/src/hotkeys.ts`, `packages/shared/src/protocol.ts`, new `packages/shared/src/assistant.ts` (+ test; exported from `index.ts`), new `packages/daemon/src/assistant-limits.ts` (+ test).

**Produces:**
- `Settings.assistant` gains `permissionMode?: PERMISSION_MODES`, `model?: string (1..100)`, `quickActions?: { name (1..40), prompt (1..4000) }[]` (max 30), `hiddenQuickActions?: string[]` (max 40, each max 40).
- `shared/assistant.ts`: `ASSISTANT_QUICK_ACTIONS` (id, name, prompt) with the six from the issue; `quickActions(settings): { id?, name, prompt }[]` (the user's, then the built-ins not hidden); `fillQuickAction(prompt, at: { flight?: string; repo?: string }): { text: string; send: boolean } | null` (null when a placeholder it uses has no value; `send` false when the prompt ends with `...`, which is then cut off).
- `AssistantAsk = { id, what (max 300), why (max 1000), askedAt }`; `ServerMessage` gains `{ type: 'assistant-asks', asks: AssistantAsk[] }`; `AssistantAnswer = { allow: boolean }`; `MAX_ASSISTANT_ASKS = 20`.
- `assistant-limits.ts` (pure): `MODE_RANK`; `looserThan(mode, limit): boolean`; `riskyFolder(folder, home): string | null` (why it asks, or null); `launchNeedsUser(row: { folder; mode?; addDirs? }, home): string[]` (reasons, empty when within limits); `missionNeedsUser(req: { repo; mode? }, defaultMode, home): string[]`; `promptRefusal(text, status): string | null`.

- [ ] Tests, implement, `pnpm verify`, commit `feat(shared): the Assistant's limits, asks, and quick actions (#393)`.

### Task 2: The asks desk, the log, and their routes

**Files:** new `packages/daemon/src/assistant-asks.ts` (+ test), `packages/daemon/src/assistant-log.ts` (+ test), `routes/app.ts`, `routes/types.ts`, `server.ts`, `main.ts`, `ws-server.ts` (send the asks to a new window), tests.

**Produces:**
- `class AssistantAsks { ask(what, why): Promise<'allow' | 'deny' | 'timeout' | 'gone'>; cards(): AssistantAsk[]; answer(id, allow): boolean; clear(): void; onChange(fn); dispose() }`: at most `MAX_ASSISTANT_ASKS` waiting (a further ask is refused as `gone` with nothing shown), each held `PERMISSION_HOLD_MS`.
- `class AssistantLog { constructor(file: string | null); add(entry: { tool; text; outcome?: string }): Promise<void>; read(): Promise<AssistantLogEntry[]> }`: one JSON line each (`at`, `by: 'Assistant'`, `tool`, `text` cut to 4000), read back as the last 2000 lines of at most the last 4 MiB, as mission logs are.
- Routes behind the app's token: `GET /assistant/asks`; `POST /assistant/asks/<id>` with `AssistantAnswer` (404 for an unknown or already answered card). Pushes `assistant-asks` to every window on change. The Assistant's flight ending clears its cards.
- `Services.asks`, `Services.assistantLog`.

- [ ] Tests (including: a flight's hook token on `POST /assistant/asks/<id>` is 401; an answer after the flight ended is 404; a second answer is 404), implement, commit `feat(daemon): Assistant asks cards and the Assistant log (#393)`.

### Task 3: The act tools

**Files:** `packages/daemon/src/assistant-tools.ts` (the list and schemas), new `packages/daemon/src/assistant-acts.ts` (+ test), `routes/flights.ts` and `routes/git.ts` (the start and the worktree removal as functions the routes and the tools share), `routes/hooks.ts`, `assistant.ts` (permission mode and model flags), `server.test.ts`.

**Produces (tools):**
- `start_launch { flights: [{ folder, name?, prompt?, mode?, model?, addDirs?, worktree?: { branch, base? } }] (1..8), why }`
- `start_mission { repo, goal, name?, base?, mode?, model?, cap?, why }`
- `prompt_flight { flight, text (1..20000) }`
- `stop_flight { flight }`
- `close_flight { flight, why }`, `remove_worktree { flight, why }` (the worktree of an exited flight; never forced)
- `ask_user { what (1..300), why (1..1000) }` answers `allowed`, `denied`, or that the user has not answered.
- Each write is logged with what was asked of the user and what they answered. Never its own flight or the sign-in flight as a target.

- [ ] Tests: one per limit that fails if the limit is removed (mode, drive root, home folder, needs-you target, slash command), deny and timeout start nothing, allow starts, wrong arguments are readable errors, the log has each write. Commit `feat(daemon): the Assistant's Limited actions (#393)`.

### Task 4: UI

**Files:** `apps/ui/src/AssistantRow.tsx`, new `AssistantAsks.tsx`, new `QuickActions.tsx`, new `QuickActionsSettings.tsx`, `Board.tsx`, `panels.tsx`, `SettingsDialog.tsx`, `HelpDialog.tsx`, `attention.ts`, `daemon.ts`, `client.ts`, `store.ts`, `main.tsx`, `styles.css`, tests.

**Produces:** "The Assistant asks" cards under its row (what, why, Allow, Deny); the row and Houston treat a waiting card as needs-you; the quick-action strip in its tile and palette commands `Assistant: <name>`; Settings, Assistant: permission mode, model, and the quick actions editor (add, edit, remove, hide a built-in, show again).

- [ ] Tests, implement, look at it in a demo instance (the stand-in `claude` learns to call a tool), commit `feat(ui): Assistant asks cards and quick actions (#393)`.

### Task 5: Docs

`docs/SPEC.md` (stage 2 under Assistant; Security), `README.md`, `CLAUDE.md` (the Assistant's tools: what they may do in Limited, that only the user answers its asks, the log file), `CHANGELOG.md`, the site. Commit `docs: the Assistant's Limited actions and quick actions (#393)`, then a fresh review of the stage, fixes, and push.
