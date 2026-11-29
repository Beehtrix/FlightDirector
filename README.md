# FlightDirector

Mission control for Claude Code. Run a fleet of Claude Code sessions side by side, see which ones need you, and review what they changed, all from one window.

> Status: pre-alpha, private. Building toward v1. See [`docs/SPEC.md`](docs/SPEC.md).

## What it does (v1)

- **Launch** batches of Claude Code sessions ("flights") from saved launches or ad hoc, optionally each in its own git worktree.
- **Board** with live status for every flight: working, needs you, idle, exited.
- **Houston** alerts when a flight is blocked on you, plus a global hotkey that jumps to the next one.
- **Flexible layouts**: 1, 2, 4, 8 terminal tiles or your own saved layouts, switchable in one click.
- **Git panel**: read-only branch, changes, diffs (Monaco), commits, and PR status for the focused flight.
- **Close vs Quit**: closing the window keeps flights running; Quit stops everything and offers resume next time.

## Why

Running many Claude Code sessions today means one editor window per session. That costs memory, screen space, and attention. FlightDirector keeps the real `claude` CLI in each flight and replaces the editor windows with a single board built for watching and approving.

## Stack

TypeScript, Electron, React, node-pty, xterm.js, dockview, Monaco. Windows-first.

## Roadmap

- **v1**: everything above.
- **v2**: Constellation (coordinated multi-agent work on one repo), phone access over Tailscale.
