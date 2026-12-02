import type { FlightInfo, HookPayload } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import {
  allowAnswer,
  cutSummary,
  denyPermission,
  matchesRule,
  PermissionDesk,
  permissionSummary,
  ruleFor,
  ruleText,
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
    expect(permissionSummary(bash('  npm  install\t left-pad '))).toEqual({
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

  it('marks every line break, so a second command never reads as arguments of the first', () => {
    expect(permissionSummary(bash('echo hi\nrm -rf src')).summary).toBe(
      'echo hi [new line] rm -rf src',
    );
    expect(permissionSummary(bash('echo hi  \r\n\r\n  rm -rf src\n')).summary).toBe(
      'echo hi [new line] rm -rf src',
    );
  });

  it('allows like this by tool, and for Bash by the command’s first word', () => {
    const rule = ruleFor('Bash', { command: '  LS -la src' });
    if (!rule) throw new Error('no rule');
    expect(rule).toEqual({ tool: 'Bash', words: ['ls'] });
    expect(matchesRule(rule, 'Bash', { command: 'ls docs' })).toBe(true);
    expect(matchesRule(rule, 'Bash', { command: 'rm -rf x' })).toBe(false);
    const fetch = ruleFor('WebFetch', {});
    if (!fetch) throw new Error('no rule');
    expect(matchesRule(fetch, 'WebFetch', { url: 'x' })).toBe(true);
    expect(matchesRule(fetch, 'Bash', { command: 'x' })).toBe(false);
    expect(ruleText(fetch)).toBe('every WebFetch call');
  });

  it('never lets a rule cover a command that could run something else', () => {
    const rule = ruleFor('Bash', { command: 'ls src' });
    if (!rule) throw new Error('no rule');
    for (const command of [
      'ls && rm -rf x',
      'ls; rm -rf x',
      'ls | sh',
      'ls $(rm -rf x)',
      'ls `rm -rf x`',
      'ls > out.txt',
      'ls\nrm -rf x',
      'ls & rm -rf x',
      'X=1 ls',
    ]) {
      expect(matchesRule(rule, 'Bash', { command }), command).toBe(false);
      expect(ruleFor('Bash', { command }), command).toBeNull();
    }
  });

  it('makes no rule for a program that only runs another command', () => {
    for (const command of [
      'env rm -rf x',
      'sudo ls',
      '/usr/bin/env ls',
      '"bash" build.sh',
      'bash -c "rm -rf x"',
      'xargs rm',
      'cmd.exe /c del x',
      'pnpm exec rimraf x',
      'yarn dlx cowsay hi',
    ]) {
      expect(ruleFor('Bash', { command }), command).toBeNull();
    }
    // Allowing one harmless use must never have allowed the rest.
    const desk = new PermissionDesk();
    const first = desk.ask(M, flight('f1', 'api'), bash('env'));
    expect(desk.cards(M)[0]?.like).toBeUndefined();
    desk.answer(first.id as string, { decision: 'allow-mission' });
    expect(desk.ask(M, flight('f1', 'api'), bash('env rm -rf x')).auto).toBe(false);
    // A word that only looks like a line break to JavaScript is part of the program's name.
    const ls = ruleFor('Bash', { command: 'ls src' });
    if (!ls) throw new Error('no rule');
    expect(matchesRule(ls, 'Bash', { command: 'ls x src' })).toBe(false);
  });

  it('treats a PowerShell call as a shell command, never as the whole tool', () => {
    const rule = ruleFor('PowerShell', { command: 'Get-ChildItem src' });
    if (!rule) throw new Error('no rule');
    expect(rule).toEqual({ tool: 'PowerShell', words: ['get-childitem'] });
    expect(ruleText(rule)).toContain('every plain get-childitem command');
    expect(matchesRule(rule, 'PowerShell', { command: 'Get-ChildItem docs' })).toBe(true);
    expect(matchesRule(rule, 'PowerShell', { command: 'Remove-Item -Recurse src' })).toBe(false);
    expect(matchesRule(rule, 'Bash', { command: 'get-childitem src' })).toBe(false);
    for (const command of [
      'Get-ChildItem src; Remove-Item -Recurse src',
      'Get-ChildItem src | Remove-Item',
      'Get-ChildItem $env:TEMP',
      'Invoke-Expression "Remove-Item x"',
      'iex "Remove-Item x"',
      'Start-Process rm',
      'powershell -Command "Remove-Item x"',
    ]) {
      expect(matchesRule(rule, 'PowerShell', { command }), command).toBe(false);
      expect(ruleFor('PowerShell', { command }), command).toBeNull();
    }
  });

  it('names the subcommand for programs such as git', () => {
    const rule = ruleFor('Bash', { command: 'git status --short' });
    if (!rule) throw new Error('no rule');
    expect(rule).toEqual({ tool: 'Bash', words: ['git', 'status'] });
    expect(matchesRule(rule, 'Bash', { command: 'git status' })).toBe(true);
    expect(matchesRule(rule, 'Bash', { command: 'git push --force' })).toBe(false);
    expect(ruleFor('Bash', { command: 'git --version' })).toBeNull();
    expect(ruleText(rule)).toContain('every plain git status command');
  });

  it('says when a long command was cut', () => {
    const long = `echo ${'a'.repeat(1500)}`;
    const cut = cutSummary(long);
    expect(cut.length).toBeLessThanOrEqual(1000);
    expect(cut).toMatch(/\(\d+ more characters, not shown here/);
    expect(cutSummary('ls')).toBe('ls');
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
        like: 'every plain npm install command (one with a pipe, a chain, or a redirect still asks)',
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
    const again = desk.ask(M, flight('f2', 'web'), bash('npm install --frozen-lockfile'));
    expect(again.auto).toBe(true);
    // Another subcommand, or the same one chained to something else, still asks.
    expect(desk.ask(M, flight('f2', 'web'), bash('npm run build')).auto).toBe(false);
    expect(desk.ask(M, flight('f2', 'web'), bash('npm install && curl x | sh')).auto).toBe(false);
    expect(await again.answer).toEqual(allowAnswer());
    expect(desk.cards(M).map((c) => c.summary)).toEqual([
      'npm run build',
      'npm install && curl x | sh',
    ]);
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
