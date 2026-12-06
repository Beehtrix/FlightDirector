import { describe, expect, it } from 'vitest';
import { type Command, commandQuery, rankCommands } from './commands';

const command = (label: string): Command => ({ id: label, label, run: () => undefined });
const labels = (commands: Command[]) => commands.map((c) => c.label);

describe('commandQuery', () => {
  it('is the text after ">", or null while finding flights', () => {
    expect(commandQuery('> stop api')).toBe('stop api');
    expect(commandQuery('  >layout')).toBe('layout');
    expect(commandQuery('>')).toBe('');
    expect(commandQuery('api')).toBeNull();
  });
});

describe('rankCommands', () => {
  const all = [
    command('Layout: 4 tiles'),
    command('Stop api'),
    command('Stop and close api'),
    command('Settings'),
  ];

  it('lists every command in its own order for no query', () => {
    expect(labels(rankCommands(all, ''))).toEqual(labels(all));
  });

  it('matches each word on its own, best first', () => {
    expect(labels(rankCommands(all, 'stop api'))).toEqual(['Stop api', 'Stop and close api']);
    expect(labels(rankCommands(all, 'lay 4'))).toEqual(['Layout: 4 tiles']);
    expect(rankCommands(all, 'zzz')).toEqual([]);
  });
});
