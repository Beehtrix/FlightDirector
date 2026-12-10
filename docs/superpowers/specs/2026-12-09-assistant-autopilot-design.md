# Assistant autopilot: quick actions that run the board, at any scale

Date: 2026-12-09. Status: design, awaiting the owner's approval. Builder check done; its questions are answered below (Claude's calls are marked).

## Intent

The owner wants the Assistant to keep every flight moving without being watched: when a flight has done what it was asked, the Assistant notices, and asks the owner what it should do next (another GitHub issue, a triage pass, a fix, a new issue for something left over), with its recommended answer first. The owner chose to do this through **quick actions**, not a separate scheduler, and asked that it work the same with 1 flight or 100, "as robust and scalable as possible". How it is built was left to Claude.

## Goals

- A much larger set of built-in quick actions covering the whole loop: checking what changed, following up finished flights, working a repo's GitHub issues (triage, solve, file, close), missions, and upkeep. Each asks the owner through Claude Code's question prompt, with a recommendation first, whenever a decision is theirs.
- Any one quick action can **repeat every N minutes**, set up in a click, visible on the Assistant's panel, stoppable in a click.
- The cost of a check grows with **what changed**, not with how many flights exist. A tick when nothing changed costs nothing.
- Decisions about many flights come as **a few grouped questions**, not one per flight.
- **No idle flight goes unnoticed** (owner): every flight that is not working (not running a turn, not running a shell command) and not waiting on the owner is brought to the owner with "what do you want to do with it?", until the owner decides, however long ago it went idle.
- More mission templates.

## Non-goals

- No rules engine: the daemon never decides a flight's next step. Judgment stays with the Assistant and the owner.
- No new way for the Assistant to act. It still acts only through its existing tools and limits (plus one batched form of a tool it already has). Nothing here widens Full, Limited, or any rule in `CLAUDE.md`.
- No GitHub writes by the daemon or by the Assistant itself. Issue work (labelling, closing, filing, fixing) is done by **flights**, which run `gh` in their repos as Claude Code always could, visibly in their tiles.
- No change to the 12-flight limit before a start by the Assistant asks the owner (Full already skips it).

## Anti-goals (a failure even if it works)

- A repeating action that burns tokens while nothing happens, or piles up prompts while the Assistant is busy or waiting on the owner.
- A repeat the Assistant can start, change, or keep alive by itself.
- Typing into the Assistant while the owner is in the middle of typing to it.
- Thirty questions in a row after a quiet hour.
- Two flights sent to the same issue.

## Approaches considered

1. **Better prompts only.** New quick actions plus a repeat timer; nothing else changes. Cheapest to build. At 100 flights every check rereads every flight in full, asks one question per flight (4 at a time), and wakes the Assistant on every tick. Rejected: it does not scale.
2. **Prompts plus daemon support.** As 1, plus a change journal the Assistant reads from a cursor, a repeat that wakes the Assistant only when something relevant changed, paged and filtered reads, a batched prompt tool, and prompts that group decisions. **Chosen** (owner: "your call, as robust and scalable as possible").
3. **The daemon decides.** Rules pick each finished flight's next step and the Assistant is asked only when unsure. Cheapest per tick, but rigid, and it moves judgment out of the Assistant. Rejected.

## Design

### 1. The change journal (daemon)

A new `ChangeJournal` in `packages/daemon/src/changes.ts`, in memory only.

- Every entry has a **cursor** (a number that only grows, per daemon run), a time, a kind, the id it is about, and a small payload. Kinds:
  - `flight-status`: a flight's status changed (from, to). Recorded from `registry.onChange` by comparing each flight's status with the last one seen, so the reducer stays the only place status is set.
  - `flight-started`, `flight-exited` (with its exit code), `flight-closed`.
  - `mission-phase`: a mission's phase changed (from, to), from `missions.onChange`.
  - `card-raised`, `card-answered`: permission cards of flights in no mission, and of mission flights, from the permission desk.
  - `ask-raised`, `ask-answered`: the Assistant's own asks.
- The Assistant's own flight is left out of the journal: its status changes are not news to it.
- It holds the newest 10,000 entries. A read from a cursor older than the oldest entry says so (`truncated: true`), and the Assistant then reads `app_status` instead.
- A read can ask for only the kinds that matter, and returns a **digest grouped by what to do**, not raw entries (see `changes_since` below). Entries for the same flight are folded: a flight that went working, done, working, done since the cursor appears once, as done.
- The cursor and the run are paired: after a daemon restart the journal starts again, and a cursor from the last run reads as `truncated`.

### 1b. Idle flights and follow-ups (daemon)

Owner's requirement: a flight that is not actively working and not waiting on a shell command is asked about.

- **Idle** means status `done` or `idle`, not exited, not the Assistant, not the sign-in flight. A flight that is `working` (a turn, including one running a shell command) or `needs-you` (a card or a question, which only the owner answers) is not idle. A mission's members and Director count only once their mission is over or blocked; while a mission runs, its Director decides what its crew does next.
- The daemon keeps a **follow-up state** per flight, in memory, reset whenever the flight's status changes: `open` (not yet decided), `leave` (the owner said leave it, until it changes again), or `later` with a time (ask again after it).
- A new Assistant tool, **`set_followup`** `{ flights: [id, ...] (1 to 100), decision: 'leave' | 'later', minutes?: 15..1440 }`, records the owner's answer. Acting on a flight (prompting it, stopping, closing) also clears its follow-up. It changes nothing but this state, and is logged.
- `changes_since` returns **`idle`**: every idle flight whose follow-up is `open`, or `later` with its time passed, **whether or not it changed since the cursor**. So flights that were already idle when a repeat starts, or that the owner deferred, come back until decided.
- The repeat's "something changed" gate also passes when `idle` is not empty, so idle flights are asked about even when nothing new happened; once every idle flight is decided (`leave`) or deferred (`later`), quiet ticks cost nothing again.

### 2. Reading at scale (Assistant tools)

- **`changes_since`** (new, read-only): `{ cursor?: number, kinds?: [...] }`. Returns `{ cursor: <now>, truncated, finished: [brief], needsYou: [brief], failed: [brief], exited: [brief], started: [brief], missions: [{id, name, from, to}], cardsWaiting, asksWaiting }`, each list capped at 200 with a count of the rest. `finished` is flights now `done` or `idle` that were not before; `failed` is a turn that ended in error (`turnError`) or an `error` status. With no cursor it returns only the current cursor. The Assistant keeps the cursor between checks; the repeat also passes it in its prompt (below).
- **`app_status`** gains optional `status` (a list of statuses to include), `repo` (only flights in that folder or its worktrees), `limit` (default 100, at most 200) and `offset`, and returns `total`. Without them it behaves as today for up to 100 flights.
- **`issue_detail`** (new, read-only): one issue's number, title, state, labels, assignees, and the first 4,000 characters of its body, through a fixed `gh issue view <n> --json number,title,state,labels,assignees,body` in the repo, like `list_issues` (same folder checks, argument array, no shell).
- **`list_issues`** gains `labels` in each row and optional `label` and `limit` (default 50, at most 100), still through a fixed read-only `gh issue list`.
- **A flight's issue.** `FlightInfo` gains `issue?: number`, kept in `flights.json` so it survives a restart. It is set when a flight is started on an issue (Launch's Issue picker, `start_launch` with a new optional `issue`, or a branch `issue-<n>`), and `prompt_flight` / `prompt_flights` take an optional `issue` that replaces it. `brief` returns it. The Assistant never starts or prompts a second flight onto an issue a running flight has (the daemon refuses it, naming the flight). (Claude's call, from the builder check.)

### 3. Acting at scale (Assistant tools)

- **`prompt_flights`** (new): `{ flights: [id, ...] (1 to 50), text, why, issue? }`. Types one prompt into each flight with **the Limited checks always, in Full too** (`promptRefusal`: only idle or done, never one that needs the user, never a command), and returns which got it and why each other did not. Full's lift of `prompt_flight` does not carry over: a batch never types into a flight that needs the user. Logged once per flight. (Claude's call, from the builder check.)
- `start_launch` keeps its 8 rows per call; the instructions tell the Assistant to call it again for more, and the 12-flight limit stays.

### 4. Repeating a quick action (daemon, owner only)

- **State:** `settings.assistant.repeat = { action: <built-in id, or the owner's own action's name>, minutes: 10..1440, repo?: <absolute folder> }`, plus `paused` and `pausedWhy` held in the daemon's memory only. At most one repeating action. `repo` fills `{repo}` for the whole repeat, chosen by the owner when setting it (from the folders FlightDirector works in), so the Issues actions can repeat; an action with `{flight}` cannot.
- **After a restart it asks first.** Like Full, `settings.json` only records the repeat: every daemon run starts with the repeat off, and if one was saved the board asks once, `Repeating "What's next?" every 15 min (acme/api) was on when FlightDirector closed. Keep it / Stop`, protected from window control. A `settings.json` written by anything but the app can then never start an unattended prompt. (Claude's call, from the builder check.)
- **Who changes it:** only the owner, through a new route `POST /assistant/repeat` (`{ action, minutes }`) and `DELETE /assistant/repeat`, with the app's token. `set_settings` already refuses the `assistant` section, and a settings save keeps the daemon's held `repeat` as it is (like `assistant.mode`), so neither the Assistant nor a stale page can start, change, or keep it. The route is on the phone listener's allowed list (the owner can start and stop it from the phone). No Assistant tool reads or changes it.
- **The tick:** a `RepeatService` in the daemon checks once a minute. When the action is due, it fires only if **all** hold:
  - the Assistant is enabled, running, and `idle` or `done` (not `working`, `needs-you`, `starting`);
  - no Assistant ask and no permission card of the Assistant's is waiting;
  - the owner is not typing to it (`registry.hasDraft(assistant)` is false);
  - the repeat is not paused;
  - **something relevant changed** since the last fire: the journal has `flight-status` into `done`, `idle`, `needs-you`, or `error`, `flight-exited`, `mission-phase`, `card-raised`, or `ask-raised` entries after the cursor it last fired at (or the journal was truncated). A repeat whose action is not a check (say "Summarize today") fires on its time regardless, but still only when the Assistant is free.
  If it is due but blocked, it waits and tries again on the next minute; it never queues a second prompt.
- **What it types:** the action's prompt, with `{repo}` filled from the repeat, followed by one line from the daemon: `(Repeating every N minutes. What changed since the last check: changes_since with cursor C.)`, through the app's own prompt path. An action with `{flight}`, or one that ends in `...`, cannot be set to repeat (the route refuses it). A repeat whose action is hidden, renamed, or deleted stops, and the panel says why.
- **At Limited, always** (owner's decision): a turn the repeat started runs at Limited even while the level is Full, from the prompt it types until that turn ends (its `Stop` or `StopFailure`), answers to its questions included. In that turn `answer_card`, `approve_plan`, `land_mission`, `abandon_mission`, and `set_settings` refuse, and every limit that Full skips asks on a card as in Limited. The daemon knows which turn the repeat started; each tool call reads the effective level as it already reads the level. Full applies only to what the owner types to the Assistant.
- **Pausing:** a turn of the Assistant that ends in `turnError` (a usage limit, an outage) pauses the repeat with that reason; it resumes by itself after the next turn of the Assistant that ends without an error, or when the owner presses Resume. Stopping the Assistant, turning it off, or Claude Code being signed out pauses it too, and the reason says which.
- **Visible:** the Assistant's panel (sidebar, list view, phone) shows `Repeats "What's next?" every 15 min · next in 6 min · Stop`, or `Paused: usage limit · Resume · Stop`. The quick action's menu has **Repeat every...** with 10, 15, 30, 60 minutes and a custom value. All of these controls are `data-assistant-protected`.
- **Logged:** each fire, skip reason (once per reason change, not every minute), pause, and resume goes to `assistant-log.jsonl` as the daemon's own lines, so the owner can see what the repeat did.

### 5. The prompts

The built-in quick actions, grouped (the group is shown in the strip and Settings):

**Board**
- *What needs me?* (exists): reports, then asks each decision with the question prompt, recommended answer first.
- *What's next?* (new, the default to repeat): reads `changes_since`; for every flight that finished, failed, or exited since the cursor, and **every idle flight still undecided** (`idle`), works out what it did (its last message, `flight_detail` when unclear) and what would come next; **groups** flights that call for the same next step ("these 9 finished their issues in acme/api: start each on the next open issue?"); asks at most 4 questions a round, most urgent first, each with 2 to 4 options and its recommendation first; then carries out the answers, within its limits. Every question about an idle flight includes **Leave it** and **Ask me later** among its options, recorded with `set_followup`. Flights that need the owner come first and are only pointed to (only the owner answers them). Says "Nothing new" and stops when nothing changed.
- *Summarize today* (exists).
- *Unstick flights* (new): flights waiting on the owner, failed turns, usage limits, signed-out flights, missing hooks; what each needs and who must do it.
- *Check every flight's tests* (exists).

**Wrap up**
- *Tidy up finished flights* (exists).
- *Wrap up finished work* (new): for each finished flight, whether its changes are committed and pushed (`flight_detail`'s git summary); asks, grouped, whether to have each flight commit, push, open a PR, or leave it. A flight does the git work itself when prompted; the Assistant never runs git.

**Issues** (each works per repo; "..." ones ask for the repo when there is no `{repo}`)
- *Triage issues in {repo}* (new): reads the open issues (`list_issues`, `issue_detail` for unclear ones), proposes labels, duplicates, ones already fixed, and an order to work them; asks what to apply; applies by starting or prompting one flight in the repo to make the changes with `gh`.
- *Work the next issue in {repo}* (new): picks the top open issue no flight is already on, and starts a flight in its own worktree on `issue-<n>` (asks first, with the issue and its plan).
- *Work N issues in parallel in {repo}...* (new): the same for several, one worktree each, within the limits.
- *File issues for loose ends* (new): from finished flights' last messages, what was left undone or found broken; asks which to file; one flight in the repo files them.
- *Close fixed issues in {repo}* (new): issues whose work has landed (a flight on `issue-<n>` that finished, a commit that names it); asks which to close; a flight closes them with a comment.

**Missions**
- *Plan a mission for...* (exists).
- *Mission from open issues in {repo}* (new): picks a coherent set of issues and starts a mission on them (the owner still approves its plan in the app).
- *Mission report* (new): every running mission's phase, members, blockers, and what waits on the owner.

**Upkeep**
- *Start a flight on an issue...* (exists).
- *Health check {repo}* (new): one flight runs the repo's tests, lint, and a dependency audit and reports; asks what to do about failures.

Every new prompt follows the rules the existing ones do: decisions through the question prompt, 2 to 4 options with the recommendation first, never a numbered list to answer in text, never more than 4 questions in a round, and nothing a card or Full is needed for.

The Assistant's standing instructions gain: keep the `changes_since` cursor between checks and use it; prefer `changes_since`, then `app_status` with filters and paging, over reading every flight; group decisions; never start a second flight on an issue a flight already has (`brief.issue`); use `prompt_flights` for the same prompt to many.

**Mission templates** gain: *Triage issues*, *Fix open bugs*, *Security review*, *Performance pass*, *Dependency upgrades*, *Refactor a module*, alongside the existing six.

### 6. The strip and Settings

- `QuickAction` gains an optional `group` (one of the five above, or "Yours" for the owner's own). The strip above the Assistant's terminal and in the list view shows one button per group that opens a menu of its actions, so 20 or 30 actions still fit one line; the repeating action, if any, is shown as its own button with its timer. The command palette lists every action as today.
- Settings, Assistant, Quick actions shows them by group, with Hide for built-ins as today, and the owner's own actions can be given a group.

## Constraints

- Everything in `CLAUDE.md` holds: the daemon owns the repeat and the journal (a UI reload loses nothing); schemas in `packages/shared`, validated on both sides; no new git or gh write; the Assistant never gets a way to grant itself anything; protected controls are marked.
- Tests never need a real `claude` or `gh`: the journal, folding, the repeat's gates, pausing, and the new tools are pure or use the fake PTY and a fake `gh`.
- Windows first; no new dependency.

## Left to the builder

- Exact wording of each prompt, within the rules above.
- How the strip's group menus look, within the brand (no red but for "needs you").
- The journal's internal shape, as long as reads are bounded and folding is correct.
