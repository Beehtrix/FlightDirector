# Assistant Autopilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quick actions that run the board at any scale: a change journal the Assistant reads from a cursor, idle-flight follow-ups, batched tools, one owner-controlled repeating action that wakes the Assistant only when something needs it and always runs at Limited, and a larger grouped set of quick actions and mission templates.

**Architecture:** The daemon owns everything stateful (journal, follow-ups, repeat, a flight's issue). The Assistant gets read tools over the journal and one batched prompt tool; the repeat types through the app's own prompt path. The UI shows and controls the repeat through new owner-only routes.

**Tech Stack:** TypeScript, zod (packages/shared), Node daemon, React UI, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-assistant-autopilot-design.md`

## Global Constraints

- `CLAUDE.md` rules hold. No new git or gh write; new gh reads are fixed argument arrays (`gh issue view <n> --json number,title,state,labels,assignees,body`, `gh issue list ... --json number,title,labels`).
- Repeat minutes: 10 to 1440. At most one repeat. `{flight}` actions and `...` actions cannot repeat.
- Journal: newest 10,000 entries; `changes_since` lists capped at 200 each, with counts of the rest.
- `prompt_flights`: 1 to 50 flights, Limited checks always (also in Full).
- `set_followup`: 1 to 100 flights; `later` minutes 15 to 1440.
- `app_status`: `limit` default 100, max 200; `offset`; `status`; `repo`; returns `total`.
- `list_issues`: `limit` default 50, max 100; `label`; rows carry `labels`.
- A turn the repeat started runs at Limited until it ends.
- Every daemon run starts with the repeat off; a saved one waits on the owner's Keep or Stop.
- Docs and UI copy: plain, no em dashes, no emojis. Red only for "needs you".

## Review Focus

- The owner is typing to the Assistant when the repeat comes due: it must not type (registry `hasDraft`). Test in Task 5.
- The Assistant asks a question in the repeat's turn, the owner answers "approve it": still Limited (turn not over). Test in Task 5.
- 100 flights all go idle at once: one `changes_since` returns at most 200 per list and the repeat fires once, not 100 times. Test in Tasks 3 and 5.
- A repeat's action is hidden, renamed, or deleted while repeating: the repeat stops and says why, never types a stale prompt. Test in Task 5.
- Two flights on one issue: the second start or prompt is refused, naming the first. Test in Task 4.

---

### Task 1: Shared schemas

**Files:** Modify `packages/shared/src/protocol.ts`, `packages/shared/src/hotkeys.ts`, `packages/shared/src/assistant.ts`; tests beside them.

**Produces:**
- `FlightInfo.issue?: number`, `FlightRecord.issue?: number`, `CreateFlightRequest.issue?: number` (positive int).
- `issueFromBranch(branch: string | undefined): number | null` (matches `issue-<n>` as the last path part).
- `AssistantRepeat = z.object({ action: string(1..80), minutes: int 10..1440, repo?: absolute path })`, and `settings.assistant.repeat?: AssistantRepeat`.
- `RepeatState = z.object({ repeat: AssistantRepeat.nullable(), pending: AssistantRepeat.nullable(), paused: string.nullable(), nextAt: number.nullable(), lastAt: number.nullable() })`; ServerMessage `{ type: 'assistant-repeat', state: RepeatState }`; `RepeatRequest = AssistantRepeat`; `RepeatConfirmRequest = { keep: boolean }`.
- `QuickAction.group?: QuickActionGroup` where `QUICK_ACTION_GROUPS = ['Board', 'Wrap up', 'Issues', 'Missions', 'Upkeep', 'Yours']`; settings' own quick actions accept `group`.
- `quickActionByKey(settings, key: string): QuickAction | null` (built-in id or own name, ignoring hidden ones).
- `repeatRefusal(action: QuickAction, repo: string | undefined): string | null` (null when it may repeat; reasons for `{flight}`, `...`, and `{repo}` without a repo).

- [ ] Tests: schemas accept and refuse the bounds above; `issueFromBranch('issue-12') === 12`, `('feat/issue-3') === 3`, `('issue-x') === null`; `repeatRefusal` for the three cases; `quickActionByKey` finds built-ins and own, not hidden.
- [ ] Implement; run `pnpm test`; commit `feat(shared): schemas for the Assistant's autopilot`.

### Task 2: A flight's issue (daemon)

**Files:** Modify `packages/daemon/src/flights.ts`, `resume.ts`, `routes/flights.ts`; tests in `flights.test.ts`, `resume.test.ts`.

**Consumes:** Task 1 fields. **Produces:** `FlightRegistry.setIssue(flightId, issue: number | null): void`; `FlightRegistry.issueHolder(cwdRepoKey: string, issue: number, except?: string): FlightInfo | null` (a running flight, not exited, whose `issue` matches and whose folder is in the same repo: compare `worktree?.repo ?? cwd` with `samePath`).

- [ ] Tests: create with `issue` keeps it; with worktree branch `issue-7` sets 7; `setIssue` replaces and pushes the list; a resumed record keeps `issue`; `issueHolder` finds the running one and ignores exited ones.
- [ ] Implement; `pnpm test`; commit `feat(daemon): a flight remembers the issue it works on`.

### Task 3: Change journal and follow-ups

**Files:** Create `packages/daemon/src/changes.ts`, `changes.test.ts`. Wire in `server.ts` (one journal per server, fed by `registry.onChange`, `missions.onChange`, `permissions.onChange`, `asks.onChange`), exposed on `Services.changes`.

**Produces:**
- `class ChangeJournal { constructor(opts?: { max?: number; now?: () => number }); cursor(): number; observe(flights: FlightInfo[], missions: MissionInfo[], cards: number, asks: number): void; read(from: number | undefined, flights: FlightInfo[]): ChangeDigest; followUp(ids: string[], decision: 'leave' | 'later', minutes?: number): string[]; clearFollowUp(id: string): void; idle(flights: FlightInfo[]): FlightInfo[]; relevantSince(cursor: number, flights: FlightInfo[]): boolean }`.
- `ChangeDigest = { cursor, truncated, finished, needsYou, failed, exited, started, idle, missions: {id,name,from,to}[], cardsWaiting, asksWaiting, more: Record<string, number> }` with flights as ids (the tool maps them to briefs).
- Rules: status entries from comparing with the last seen status; the Assistant's and sign-in flights left out; folding per flight to its latest state; follow-up resets when a flight's status changes; `idle` = done or idle, not exited, not in a running (not over, not blocked) mission, follow-up open or `later` passed; `relevantSince` true when entries after the cursor are into done, idle, needs-you, error, exits, mission phases, cards or asks raised, or when `idle` is not empty, or truncated.

- [ ] Tests: folding (working, done, working, done reads once as finished); truncation past `max`; Assistant left out; follow-up `leave` hides until a status change; `later` returns after its time; mission members hidden while their mission runs; `relevantSince` false on quiet ticks with everything decided; 150 flights going idle produce capped lists with `more`.
- [ ] Implement; `pnpm test`; commit `feat(daemon): a change journal and follow-ups for idle flights`.

### Task 4: Assistant tools

**Files:** Modify `packages/daemon/src/assistant-tools.ts`, `assistant-acts.ts`, `issues.ts`, `routes/hooks.ts`; tests in their test files and `server.test.ts` (the tool lists).

**Consumes:** Tasks 2 and 3. **Produces:** read tools `changes_since { cursor? }`, `issue_detail { repo, issue }`, extended `app_status { status?, repo?, limit?, offset? }` and `list_issues { repo, label?, limit? }`; act tools `prompt_flights { flights, text, why, issue? }`, `set_followup { flights, decision, minutes? }`; `prompt_flight` and `start_launch` rows gain `issue?`; `brief` gains `issue`. Services gain `changes`, `issueDetail(root, n)`, `setIssue`, `issueHolder`.

- [ ] Tests: `app_status` paging and filters with `total`; `changes_since` maps ids to briefs and keeps the cursor; `issue_detail` parses a fake `gh` answer and trims the body to 4,000 characters; `prompt_flights` refuses needs-you flights in Full too and reports each skip; `set_followup` records; a start or prompt onto an issue another running flight has is refused naming it; the tool list order and names.
- [ ] Update `ASSISTANT_INSTRUCTIONS` per spec section 5 (cursor, filters, grouping, one flight per issue, `prompt_flights`, Leave it and Ask me later via `set_followup`).
- [ ] Implement; `pnpm test`; commit `feat(assistant): read what changed, follow up idle flights, and act on many at once`.

### Task 5: The repeat

**Files:** Create `packages/daemon/src/repeat.ts`, `repeat.test.ts`; modify `routes/app.ts` (routes), `routes/hooks.ts` (effective level), `server.ts` and `main.ts` (wire, push `assistant-repeat`), `phone-server.ts` (allow the routes), `ws-server.ts` (send state on subscribe).

**Consumes:** Tasks 1, 3. **Produces:**
- `class RepeatService { constructor(deps: { registry; assistant; journal; settings; asks; log; now?; type: (text) => boolean }); state(): RepeatState; set(r: AssistantRepeat): Promise<RepeatState>; stop(): Promise<RepeatState>; confirm(keep: boolean): Promise<RepeatState>; resume(): RepeatState; tick(): void; inRepeatTurn(): boolean; onChange(l): void; dispose(): void }`; ticks once a minute.
- Gates per spec section 4 (enabled, running, idle or done, no asks or cards of its own, no draft, not paused, due, `relevantSince` for check actions: `needs-me`, `whats-next`, and any action whose prompt mentions `changes_since`).
- Typed text: the filled prompt plus `\n\n(Repeating every N minutes. What changed since the last check: changes_since with cursor C.)`.
- Turn tracking: from fire until the Assistant's status is done or idle with `statusSince` after the fire, or it exits.
- Pause on a turn ending with `turnError`, the Assistant stopped or off, or signed out; auto-resume after a turn without error.
- Restart: a saved repeat loads as `pending`; nothing fires until `confirm(true)`.
- Settings saves keep the daemon's held repeat (like `assistant.mode`).
- Routes (app token): `GET /assistant/repeat`, `POST /assistant/repeat` (RepeatRequest, refused per `repeatRefusal`), `DELETE /assistant/repeat`, `POST /assistant/repeat/confirm`, `POST /assistant/repeat/resume`; all on `PHONE_ALLOWED`.
- `routes/hooks.ts` `level: () => repeat.inRepeatTurn() ? 'limited' : services.assistant.level()`.
- Log lines to `assistant-log.jsonl` with tool `repeat`.

- [ ] Tests: fires when due and relevant; not when busy, asking, drafting, paused, or quiet; never twice for one due time; Limited for the whole turn including after a question; pauses on `turnError` and resumes after a clean turn; a removed action stops the repeat with a reason; restart pending until confirm; settings save keeps the held repeat; routes refuse `{flight}` and `...` actions and accept `{repo}` with a repo; the phone may use them.
- [ ] Implement; `pnpm test`; commit `feat(assistant): one quick action can repeat, waking it only when something needs it`.

### Task 6: Prompts and templates

**Files:** Modify `packages/shared/src/assistant.ts` (built-in quick actions with ids and groups, spec section 5), `packages/shared/src/mission.ts` (six more templates); tests.

- [ ] Tests: every built-in has a unique id and a group; `whats-next` mentions `changes_since`, `set_followup`, Leave it, Ask me later, at most 4 questions; issue actions use `{repo}`; the six new templates are present; existing ids unchanged.
- [ ] Implement; `pnpm test`; commit `feat(assistant): more quick actions in groups, and more mission templates`.

### Task 7: UI

**Files:** Modify `apps/ui/src/QuickActions.tsx`, `AssistantListPanel.tsx`, `AssistantRow.tsx`, `QuickActionsSettings.tsx`, `BoardNotices.tsx`, `store.ts`, `client.ts`, `main.tsx`, `daemon.ts`, `styles.css`; create `RepeatControls.tsx`; tests `*.dom.test.tsx`.

**Consumes:** Tasks 1, 5. **Produces:** `useBoard().assistantRepeat: RepeatState`; `FlightActions.repeat: { set, stop, confirm, resume }`.

- [ ] Strip: one button per non-empty group opening a menu (the existing `Menu`), each item with its action and a "Repeat every..." submenu (10, 15, 30, 60, custom), with a repo picker from the flights' folders for `{repo}` actions; the repeating action shown as its own button with its timer.
- [ ] Repeat line on the Assistant's sidebar panel, the list view block, and the phone: `Repeats "<name>" every N min · next in M min · Stop`, or `Paused: <why> · Resume · Stop`. Protected.
- [ ] Restart note in `BoardNotices`: Keep it / Stop. Protected.
- [ ] Settings, Assistant, Quick actions: grouped list; own actions get a group select.
- [ ] Tests: groups render as menus; choosing Repeat every 15 calls `set`; the line shows next and paused states; the note calls `confirm`; `assistantMarks.test.ts` pins the new protected elements.
- [ ] Implement; `pnpm test`; check in the demo app; commit `feat(ui): grouped quick actions, and repeating one from the strip`.

### Task 8: Docs and release

- [ ] `docs/SPEC.md` Assistant section (journal, follow-ups, tools, repeat, Limited turns, restart confirm), `CLAUDE.md` Assistant rule (the repeat is the owner's only, its turns run at Limited, new gh reads), `README.md`, `CHANGELOG.md`.
- [ ] `pnpm verify`; commit `docs: the Assistant's autopilot`; release on the owner's word.
