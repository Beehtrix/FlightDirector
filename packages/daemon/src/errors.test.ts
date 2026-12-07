import { describe, expect, it } from 'vitest';
import { ConflictError, RequestError } from './errors.js';
import { GitError } from './git.js';
import { MissionConflict } from './mission-start.js';

describe('RequestError (#327)', () => {
  it('carries the status the server answers it with', () => {
    expect(new RequestError('outside the folder').status).toBe(400);
    expect(new GitError('fatal: bad revision').status).toBe(400);
    expect(new ConflictError('taken').status).toBe(409);
    expect(new MissionConflict('already running').status).toBe(409);
    expect(new MissionConflict('x')).toBeInstanceOf(RequestError);
  });
});
