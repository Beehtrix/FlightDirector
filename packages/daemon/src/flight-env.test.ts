import { describe, expect, it } from 'vitest';
import { flightEnv } from './flight-env.js';

describe('flightEnv', () => {
  it('strips Electron and parent Claude session markers, keeping everything else', () => {
    const env = flightEnv({
      Path: 'C:\\Windows',
      ELECTRON_RUN_AS_NODE: '1',
      CLAUDECODE: '1',
      claude_code_child_session: '1',
      CLAUDE_CODE_MESSAGING_TOKEN: 'secret',
      CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
      ANTHROPIC_MODEL: 'x',
      EMPTY: undefined,
    });
    expect(env).toEqual({
      Path: 'C:\\Windows',
      CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
      ANTHROPIC_MODEL: 'x',
    });
  });

  it("strips an outer flight's FlightDirector variables, so its hook token never passes on", () => {
    const env = flightEnv({
      Path: 'C:\\Windows',
      FD_TOKEN: 'outer',
      fd_flight_id: 'f-1',
      FD_DAEMON_URL: 'u',
    });
    expect(env).toEqual({ Path: 'C:\\Windows' });
  });
});
