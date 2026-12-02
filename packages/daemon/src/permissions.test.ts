import type { FlightInfo, HookPayload } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  allowAnswer,
  denyPermission,
  firstWord,
  matchesRule,
  PermissionDesk,
  permissionSummary,
  ruleFor,
} from './permissions.js';

const M = 'mission-1';
const flight = (id: string, name: string): FlightInfo =>
  ({ id, name, constellation: { id: M, name: 'Refunds' } }) as unknown as FlightInfo;
const bash = (command: string): HookPayload => ({
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command, description: 'Install packages' },
});

describe('what a permission is for', () => {
  it('sums up the command, file, or URL, with Claude’s description', () => {
    expect(permissionSummary(bash('npm  install\n left-pad'))).toEqual({
      tool: 'Bash',
      summary: 'npm install left-pad',
      description: 'Install packages',
    });
    expect(
      permissionSummary({
        hook_event_name: 'PermissionRequest',
        tool_name: 'WebFetch',
        tool_input: { url: 'https://example.com' },
      }).summary,
    ).toBe('https://example.com');
  });

  it('allows like this by tool, and for Bash by the command’s first word', () => {
    expect(firstWord('  NPM install')).toBe('npm');
    const rule = ruleFor('Bash', { command: 'npm install' });
    expect(rule).toEqual({ tool: 'Bash', firstWord: 'npm' });
    expect(matchesRule(rule, 'Bash', { command: 'npm test' })).toBe(true);
    expect(matchesRule(rule, 'Bash', { command: 'rm -rf x' })).toBe(false);
    expect(matchesRule(ruleFor('WebFetch', {}), 'WebFetch', { url: 'x' })).toBe(true);
    expect(matchesRule(ruleFor('WebFetch', {}), 'Bash', { command: 'x' })).toBe(false);
  });
});

describe('PermissionDesk', () => {
  it('holds a request on a card until the user answers', async () => {
    const desk = new PermissionDesk(60_000, () => 5);
    let changes = 0;
    desk.onChange(() => changes++);
    const asked = desk.ask(M, flight('f1', 'api'), bash('npm install'));
    expect(asked.auto).toBe(false);
    expect(desk.cards(M)).toEqual([
      {
        id: asked.id,
        flightId: 'f1',
        member: 'api',
        tool: 'Bash',
        summary: 'npm install',
        description: 'Install packages',
        askedAt: 5,
      },
    ]);
    expect(desk.answer(asked.id as string, { decision: 'allow' })).toMatchObject({ missionId: M });
    expect(await asked.answer).toEqual(allowAnswer());
    expect(desk.cards(M)).toEqual([]);
    expect(changes).toBe(2);
    expect(desk.answer(asked.id as string, { decision: 'allow' })).toBeNull();
  });

  it('denies with the user’s reason, or a default one', async () => {
    const desk = new PermissionDesk();
    const a = desk.ask(M, flight('f1', 'api'), bash('rm -rf build'));
    desk.answer(a.id as string, { decision: 'deny', reason: 'Not the build folder.' });
    expect(await a.answer).toEqual(denyPermission('Not the build folder.'));
    const b = desk.ask(M, flight('f1', 'api'), bash('rm -rf build'));
    desk.answer(b.id as string, { decision: 'deny' });
    expect(JSON.stringify(await b.answer)).toMatch(/The user denied this/);
  });

  it('allows calls like an earlier one for the rest of that mission only', async () => {
    const desk = new PermissionDesk();
    const first = desk.ask(M, flight('f1', 'api'), bash('npm install'));
    desk.answer(first.id as string, { decision: 'allow-mission' });
    const again = desk.ask(M, flight('f2', 'web'), bash('npm run build'));
    expect(again.auto).toBe(true);
    expect(await again.answer).toEqual(allowAnswer());
    expect(desk.cards(M)).toEqual([]);
    expect(desk.ask('other', flight('f3', 'x'), bash('npm test')).auto).toBe(false);
    expect(desk.ask(M, flight('f1', 'api'), bash('git push')).auto).toBe(false);
  });

  it('gives no decision when the request ends another way, or times out', async () => {
    const desk = new PermissionDesk(20);
    const ran = desk.ask(M, flight('f1', 'api'), bash('npm install'));
    const other = desk.ask(M, flight('f1', 'api'), bash('npm test'));
    // That call ran (answered in the tile): only its card goes.
    desk.clear('f1', {
      tool: 'Bash',
      input: { command: 'npm install', description: 'Install packages' },
    });
    expect(await ran.answer).toEqual({});
    expect(desk.cards(M).map((c) => c.summary)).toEqual(['npm test']);
    desk.clear('f1');
    expect(await other.answer).toEqual({});
    const dropped = desk.ask(M, flight('f2', 'web'), bash('ls'));
    desk.drop(dropped.id as string);
    expect(await dropped.answer).toEqual({});
    const late = desk.ask(M, flight('f2', 'web'), bash('ls'));
    expect(await late.answer).toEqual({});
    expect(desk.cards(M)).toEqual([]);
  });
});
