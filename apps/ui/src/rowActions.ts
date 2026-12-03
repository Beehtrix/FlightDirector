// What a flight's row and a mission's heading offer in the flight list (docs/SPEC.md), kept pure
// so it can be tested. The sidebar's menu, its direct buttons, and the list view all read these,
// so they cannot drift.
import type { FlightInfo, MissionInfo } from '@fd/shared';
import { missionOver } from './constellation';
import type { MenuItem } from './menuMath';

export type FlightActionId =
  | 'resume'
  | 'restart'
  | 'sendPrompt'
  | 'popOut'
  | 'rename'
  | 'mute'
  | 'stop'
  | 'close'
  | 'removeWorktree';

/**
 * A flight's actions for its state, in groups: starting it again and showing it, then its name and
 * alerts, and last the ones that end or remove something (never empty: Stop while it runs, Close
 * once it has exited).
 */
export function flightActionGroups(
  flight: FlightInfo,
  at: {
    /** Open in its own window already. */
    popped: boolean;
    /** A mission knows its Director and members by name, so they keep theirs. */
    inMission: boolean;
  },
): MenuItem<FlightActionId>[][] {
  const run: MenuItem<FlightActionId>[] = [];
  const own: MenuItem<FlightActionId>[] = [];
  const end: MenuItem<FlightActionId>[] = [];
  if (flight.exit) {
    if (!flight.worktreeRemoved) {
      run.push(
        flight.hasConversation && flight.sessionId
          ? {
              id: 'resume',
              label: 'Resume',
              title: 'Start this flight again with its conversation (claude --resume)',
            }
          : {
              id: 'restart',
              label: 'Start again',
              title:
                'Start this flight again with the same settings and folder; it has no conversation to resume',
            },
      );
    }
    end.push({ id: 'close', label: 'Close', title: 'Remove this flight from the list' });
    if (flight.worktree) {
      end.push({
        id: 'removeWorktree',
        label: 'Remove worktree',
        title: `Delete the worktree folder ${flight.worktree.path} (the branch ${flight.worktree.branch} stays)`,
      });
    }
  } else {
    if ((flight.hooksMissing || flight.sessionStartMissing) && flight.promptPending) {
      run.push({
        id: 'sendPrompt',
        label: 'Send first prompt',
        title:
          "Type this flight's launch prompt now instead of waiting for Claude's SessionStart hook. If Claude is asking whether to trust this folder, answer that first.",
      });
    }
    if (!at.popped) {
      run.push({ id: 'popOut', label: 'Pop out', title: 'Open this flight in its own window' });
    }
    end.push({
      id: 'stop',
      label: 'Stop',
      title:
        'End this flight. If it has a conversation, you can resume it from here or after a restart.',
    });
  }
  if (!at.inMission) {
    own.push({
      id: 'rename',
      label: 'Rename',
      title: 'Give this flight its own name; it is kept when the flight resumes',
    });
  }
  if (!flight.exit) {
    own.push({
      id: 'mute',
      label: flight.muted ? 'Unmute' : 'Mute',
      title: flight.muted
        ? 'Turn Houston alerts back on for this flight'
        : 'No toast or tray alert for this flight',
      pressed: flight.muted,
    });
  }
  return [run, own, end].filter((g) => g.length > 0);
}

/** The actions a sidebar row keeps as buttons: Stop while it runs, Resume or Start again after. */
const DIRECT: readonly FlightActionId[] = ['stop', 'resume', 'restart'];

/** The one or two actions a sidebar row shows as buttons on hover; the rest are in its menu. */
export function directFlightActions(
  groups: readonly MenuItem<FlightActionId>[][],
): MenuItem<FlightActionId>[] {
  return groups.flat().filter((a) => DIRECT.includes(a.id));
}

/**
 * The action a key runs on a focused flight row (#205), when the flight offers it: F2 renames,
 * and Delete closes a flight that has ended.
 */
export function shortcutAction(
  groups: readonly MenuItem<FlightActionId>[][],
  key: string,
): FlightActionId | null {
  const id = key === 'F2' ? 'rename' : key === 'Delete' ? 'close' : null;
  return id !== null && groups.flat().some((a) => a.id === id) ? id : null;
}

export type MissionActionId = 'open' | 'collapse' | 'abandon' | 'close';

/**
 * A mission heading's menu: its view and its group, then what ends or removes something (Abandon
 * until it is over, Close mission once it is and has exited flights to close).
 */
export function missionActionGroups(
  mission: Pick<MissionInfo, 'phase' | 'base'>,
  at: { collapsed: boolean; closable: number },
): MenuItem<MissionActionId>[][] {
  const end: MenuItem<MissionActionId>[] = [];
  if (!missionOver(mission)) {
    end.push({
      id: 'abandon',
      label: 'Abandon mission...',
      title: `Stop this mission for good: its flights stop and its worktrees are removed. Nothing lands on ${mission.base}; unmerged work stays on its branch.`,
    });
  } else if (at.closable > 0) {
    end.push({
      id: 'close',
      label: 'Close mission',
      title: "Remove this mission's exited flights from the list. Its log is kept.",
    });
  }
  return [
    [
      {
        id: 'open',
        label: 'Open mission view',
        title: 'Its plan, crew, permissions, and log',
      },
      {
        id: 'collapse',
        label: at.collapsed ? 'Show flights' : 'Collapse',
        title: at.collapsed ? "Show this mission's flights" : 'Collapse this mission to one line',
      },
    ],
    ...(end.length > 0 ? [end] : []),
  ];
}
