import type { FlightInfo, FlightStatus } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { nextFlight } from './attention';

const flight = (id: string, status: FlightStatus, statusSince: number): FlightInfo => ({
  id,
  cwd: `C:\\Users\\Jane Doe\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status,
  statusSince,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: null,
  color: '#4e94ce',
  worktree: null,
  stopped: false,
});

describe('nextFlight', () => {
  const flights = [
    flight('idle', 'idle', 1),
    flight('done-new', 'done', 50),
    flight('needs-new', 'needs-you', 40),
    flight('done-old', 'done', 10),
    flight('needs-old', 'needs-you', 30),
    flight('working', 'working', 5),
  ];

  it('picks needs-you first, oldest first', () => {
    expect(nextFlight(flights, null)?.id).toBe('needs-old');
  });

  it('skips the focused flight', () => {
    expect(nextFlight(flights, 'needs-old')?.id).toBe('needs-new');
  });

  it('falls back to done flights, oldest first', () => {
    const noNeeds = flights.filter((f) => f.status !== 'needs-you');
    expect(nextFlight(noNeeds, null)?.id).toBe('done-old');
    expect(nextFlight(noNeeds, 'done-old')?.id).toBe('done-new');
  });

  it('never visits idle, working, or exited flights', () => {
    const quiet = [flight('a', 'idle', 1), flight('b', 'working', 2), flight('c', 'exited', 3)];
    expect(nextFlight(quiet, null)).toBeNull();
    expect(nextFlight([flight('only', 'needs-you', 1)], 'only')).toBeNull();
  });
});
