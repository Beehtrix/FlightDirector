import { describe, expect, it } from 'vitest';
import { guardedCall } from './assistant-guard.js';

const dataDir = 'C:\\Users\\Jane Doe\\AppData\\Roaming\\FlightDirector';
const at = { dataDir, own: `${dataDir}\\assistant` };
const edit = (file: string, tool = 'Write') =>
  guardedCall({ tool_name: tool, tool_input: { file_path: file } }, at);
const shell = (command: string, tool = 'Bash') =>
  guardedCall({ tool_name: tool, tool_input: { command } }, at);

describe.runIf(process.platform === 'win32')('the guard on the Assistant flight', () => {
  it("refuses a write to the app's own files, however the path is written", () => {
    for (const file of [
      `${dataDir}\\settings.json`,
      'C:/Users/Jane Doe/AppData/Roaming/FlightDirector/settings.json',
      'c:\\users\\jane doe\\appdata\\roaming\\flightdirector\\SETTINGS.JSON',
      `${dataDir}\\assistant\\..\\settings.json`,
      '..\\settings.json',
      '../assistant-log.jsonl',
      `${dataDir}\\missions\\x.jsonl`,
      `${dataDir}\\assistant.json`,
    ]) {
      expect([file, edit(file) !== null]).toEqual([file, true]);
    }
    expect(edit(`${dataDir}\\settings.json`, 'Edit')).not.toBeNull();
    expect(edit(`${dataDir}\\settings.json`, 'MultiEdit')).not.toBeNull();
    expect(
      guardedCall({ tool_name: 'NotebookEdit', tool_input: { notebook_path: '..\\a.ipynb' } }, at),
    ).not.toBeNull();
  });

  it('lets it write in its own folder and anywhere else', () => {
    for (const file of [
      `${dataDir}\\assistant\\notes.md`,
      'notes.md',
      'sub\\notes.md',
      'D:\\repos\\api\\README.md',
      'C:\\Users\\Jane Doe\\AppData\\Roaming\\FlightDirector-dev\\settings.json',
    ]) {
      expect([file, edit(file)]).toEqual([file, null]);
    }
    // Reading is not writing, and a call with no file names nothing.
    expect(
      guardedCall({ tool_name: 'Read', tool_input: { file_path: '..\\settings.json' } }, at),
    ).toBeNull();
    expect(guardedCall({ tool_name: 'Write', tool_input: {} }, at)).toBeNull();
    expect(guardedCall({ tool_name: 'Write' }, at)).toBeNull();
  });

  it("refuses a shell command that names the app's data or climbs out of its folder", () => {
    for (const command of [
      `type "${dataDir}\\settings.json"`,
      'echo {} > C:/Users/Jane Doe/AppData/Roaming/FlightDirector/settings.json',
      'Set-Content $env:APPDATA\\FlightDirector\\settings.json x',
      'cat "%APPDATA%/flightdirector/settings.json"',
      'echo x > ..\\settings.json',
      'cd .. && dir',
      'cd ..',
      "python -c \"open('../settings.json','w')\"",
      'ls ..',
      // Any other way to AppData, and out of its folder by its full name.
      'Get-Content $env:APPDATA\\Flight*\\settings.json',
      'type %LOCALAPPDATA%\\x',
      `dir "${dataDir}\\assistant\\.."`,
    ]) {
      expect([command, shell(command) !== null]).toEqual([command, true]);
    }
    expect(shell('cd ..', 'PowerShell')).not.toBeNull();
  });

  it('lets ordinary commands through', () => {
    for (const command of [
      'git status',
      'dir',
      'echo "wait..."',
      'gh issue list --repo a/b',
      'node script.js --range 1..5',
      'type notes.md',
      // Its own folder by its full name is its own.
      `type "${dataDir}\\assistant\\notes.md"`,
      `cd "${dataDir}\\assistant" && dir`,
    ]) {
      expect([command, shell(command)]).toEqual([command, null]);
    }
  });
});
