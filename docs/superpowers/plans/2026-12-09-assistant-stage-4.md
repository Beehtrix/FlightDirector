# Assistant stage 4 (#395): window control

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Assistant can look at the FlightDirector window in both levels, and in Full use it with mouse and keyboard as the user would, except for a protected set of controls. Only FlightDirector's own windows, never the rest of the desktop.

**Architecture:** Window tools are more tools on the Assistant's MCP endpoint. The daemon forwards each to Electron main over the daemon process's own stdio (a JSON line on its stdout, the answer as a JSON line on its stdin), so nothing listens anywhere and the token rules stay as they are. Main captures the page (`webContents.capturePage`) and delivers input in-process (`webContents.sendInputEvent`). The page itself, in a small module main calls with `executeJavaScript`, lists its controls and says which element is at a point and whether it is protected; main decides.

**Spec:** `docs/superpowers/specs/2026-12-09-assistant-design.md` (Window control). Issue #395. Builds on stages 1 to 3.

## Global constraints

- No listening socket and no DevTools port in the shipped app: the channel is the daemon's stdio.
- `window_look` in both levels; `window_click`, `window_type`, `window_key`, `window_scroll` in Full only (the same gate as the other Full-only tools).
- Protected controls refuse a click by id, a click by coordinates on them, typing while one has focus, and any key that could trigger a protected action.
- While it drives, a banner says "Assistant is using the app" with Stop; real input from the user cancels its pending window actions.
- Electron main validates every new message and its sender. Every click and keystroke is logged "by Assistant".

## Calls made in this plan (builder's, check these)

- **The outline is read from the page's own DOM**, not Chromium's accessibility tree: every control (buttons, links, inputs, tabs, rows, menu items) with its role, name, and a number, built by the page. Numbers are good until the next look; a click on a number that is gone says to look again.
- **Keys are an allowlist**, which is how no key reaches a protected action: Enter, Escape, Tab (and Shift+Tab), the arrows, Home, End, PageUp, PageDown, Backspace, Delete, and Space. No Ctrl, Alt, or function keys at all, so no app hotkey (each needs two modifiers or a function key) can be sent, Quit and the Assistant's own key included. Text goes through `window_type`.
- **Protected**, marked `data-assistant-protected` and checked by main at the point and at the focus: the Assistant's row and its cards, its tile and its tab, its pop-out window (refused whole), Settings' Assistant and Hotkeys pages, the Full warning (all input refused while it shows), the board's Assistant notes, the "Assistant is using the app" banner, and Quit wherever it is offered.
- **Screenshots** are PNG at the window's own size, at most 1600 pixels wide (scaled down past that), returned as an MCP image with the outline as text.
- **The user's input wins**: the page tells main about any mouse or key event main did not send; main then drops what the Assistant has pending and refuses its window input for 5 seconds.
- **A daemon with no Electron main above it** (tests, a bare daemon) answers the window tools with "the window is not available".
- **`app_status` gains the update state** here, as promised in stage 1: main answers it over the same channel.

## Review focus

1. A coordinate click on a protected control, or just beside it on an overlapping element.
2. Tab to a protected control, then Enter or Space.
3. A window request whose answer never comes (main busy, the window closed).
4. A pop-out of the Assistant's own flight.
5. The daemon restarted by the supervisor: the channel must follow the new process.

---

### Task 1: The channel

`packages/daemon/src/window-bridge.ts` (+ test): `class WindowBridge { constructor(send: (line: string) => void, timeoutMs = 15000); request(tool, args): Promise<WindowAnswer>; receive(line: string): void; dispose() }`. Messages in `packages/shared` (`WindowRequest`, `WindowAnswer`, zod). `main.ts` reads its stdin by line (it still stops when stdin ends). Desktop `daemon-process.ts` passes every stdout line after the ready line to a handler and writes answers to the child's stdin.

### Task 2: The page's part

`apps/ui/src/assistantDrive.ts` (+ jsdom test): `outline(): OutlineItem[]`, `at(x, y)`, `center(id)`, `focusState()`, `expect(event)`, installed as `window.__fdAssistant` in the board and pop-out windows; unexpected trusted input calls `window.fd.assistantInterrupted()`. Marks: `data-assistant-protected` where the list above says.

### Task 3: Electron main

`apps/desktop/src/assistant-window.ts` (+ test with fake webContents): look, click, type, key, scroll, each validating its arguments, resolving the target through the page, refusing protected ones, and sending input events; the driving banner (`fd:assistant-driving`), Stop and the interrupt (`fd:assistant-stop`, `fd:assistant-interrupted`), both checked for their sender.

### Task 4: The tools

`window_look`, `window_click`, `window_type`, `window_key`, `window_scroll` in `assistant-acts.ts` (the last four in `FULL_TOOLS`), an image result in `serveMcp`, each input logged. `app_status` gets `update` from main.

### Task 5: Docs, review, push

`docs/SPEC.md` (stage 4, Security), CLAUDE.md (the channel and what main does for the Assistant), README, HelpDialog, CHANGELOG. A static test that no source sets a remote debugging port or opens a server in Electron main. Then a fresh review, fixes, and push.
