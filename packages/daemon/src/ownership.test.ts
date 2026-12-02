import path from 'node:path';
import type { FlightInfo, HookPayload } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import type { MissionRecord } from './missions.js';
import { denyAnswer, MAX_REFUSED, RefusedEdits, refusedEdit } from './ownership.js';

const ID = '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b';
const root = path.join('D:', 'My Work', '.flights', 'shop', 'refunds-web');

const mission: MissionRecord = {
  id: ID,
  name: 'Refunds',
  goal: 'g',
  repo: path.join('D:', 'My Work', 'shop'),
  base: 'main',
  args: [],
  cap: 6,
  plan: null,
  approved: true,
  owners: [
    { path: 'src/routes/**', member: 'api' },
    { path: 'web', member: 'web' },
  ],
  createdAt: 0,
  landedAt: null,
};

const me = (over: Partial<FlightInfo> = {}): FlightInfo => ({
  id: 'web',
  cwd: root,
  args: [],
  pid: 1,
  exit: null,
  status: 'working',
  statusSince: 0,
  sessionId: null,
  hasConversation: false,
  muted: false,
  notice: null,
  name: 'web',
  color: '#4e94ce',
  worktree: { repo: mission.repo, path: root, branch: 'constellation/refunds/web' },
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  constellation: { id: ID, name: 'Refunds' },
  ...over,
});

const pre = (file: string, tool = 'Edit'): HookPayload => ({
  hook_event_name: 'PreToolUse',
  tool_name: tool,
  tool_input: { file_path: path.join(root, file) },
});

describe('refusedEdit', () => {
  it('refuses an edit to a file another member owns, naming the owner', () => {
    expect(refusedEdit(me(), pre('src/routes/login.ts'), mission)).toEqual({
      file: 'src/routes/login.ts',
      owner: 'api',
      reason: expect.stringMatching(/^api owns src\/routes\/login\.ts in this mission/),
    });
    expect(refusedEdit(me(), pre('src/routes/a.ipynb', 'NotebookEdit'), mission)?.owner).toBe(
      'api',
    );
  });

  it('lets through its own files, unowned files, other tools, and other events', () => {
    expect(refusedEdit(me(), pre('web/Form.tsx'), mission)).toBeNull();
    expect(refusedEdit(me({ name: 'WEB' }), pre('web/Form.tsx'), mission)).toBeNull();
    expect(refusedEdit(me(), pre('README.md'), mission)).toBeNull();
    expect(refusedEdit(me(), pre('src/routes/login.ts', 'Read'), mission)).toBeNull();
    expect(
      refusedEdit(me(), { ...pre('src/routes/login.ts'), hook_event_name: 'PostToolUse' }, mission),
    ).toBeNull();
    // A path outside the worktree is not the mission's to judge.
    const outside: HookPayload = {
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: path.join('D:', 'elsewhere', 'src', 'routes', 'x.ts') },
    };
    expect(refusedEdit(me(), outside, mission)).toBeNull();
  });

  it('never refuses the Director, a flight of another mission, or with no mission', () => {
    expect(refusedEdit(me({ role: 'director' }), pre('src/routes/login.ts'), mission)).toBeNull();
    expect(
      refusedEdit(
        me({ constellation: { id: 'other', name: 'Other' } }),
        pre('src/routes/login.ts'),
        mission,
      ),
    ).toBeNull();
    expect(refusedEdit(me(), pre('src/routes/login.ts'), undefined)).toBeNull();
  });

  it('says the Director is told, so the member does not wait for an answer', () => {
    const reason = refusedEdit(me(), pre('src/routes/login.ts'), mission)?.reason;
    expect(reason).toMatch(/Ask the Flight Director with post_note/);
    expect(reason).toMatch(/the Director is told of this refusal and of your note/);
    expect(reason).toMatch(/you are told here if the file is opened to you/);
  });

  it('remembers refused edits, and gives back the ones a change of owners opens, once', () => {
    const refused = new RefusedEdits();
    refused.add(ID, 'web', 'src/routes/login.ts');
    refused.add(ID, 'Web', 'src/routes/login.ts');
    refused.add(ID, 'web', 'src/routes/logout.ts');
    refused.add(ID, 'docs', 'src/routes/login.ts');
    // Nothing changed: api still owns them all.
    expect(refused.opened(ID, mission.owners)).toEqual(new Map());
    // One file goes to web: open to web only.
    const toWeb = [...mission.owners, { path: 'src/routes/login.ts', member: 'WEB' }];
    expect(refused.opened(ID, toWeb)).toEqual(new Map([['Web', ['src/routes/login.ts']]]));
    // The folder goes to nobody: open to everyone still waiting, and then forgotten.
    const open = [{ path: 'web', member: 'web' }];
    expect(refused.opened(ID, open)).toEqual(
      new Map([
        ['web', ['src/routes/logout.ts']],
        ['docs', ['src/routes/login.ts']],
      ]),
    );
    expect(refused.opened(ID, open)).toEqual(new Map());
    for (let i = 0; i < MAX_REFUSED + 5; i++) refused.add(ID, 'web', `src/routes/${i}.ts`);
    expect(refused.opened(ID, []).get('web')).toHaveLength(MAX_REFUSED);
  });

  it('answers with Claude Code’s deny shape', () => {
    expect(denyAnswer('no')).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'no',
      },
    });
  });
});
