import pty from 'node-pty';
import { flightEnv } from './flight-env.js';
import type { SpawnPty } from './flights.js';
import { resolveClaudeSpawn } from './resolve-claude.js';

export const spawnClaudePty: SpawnPty = (cwd, args, cols, rows) => {
  const { file, args: spawnArgs } = resolveClaudeSpawn(args);
  return pty.spawn(file, spawnArgs, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd,
    env: flightEnv(process.env),
  });
};
