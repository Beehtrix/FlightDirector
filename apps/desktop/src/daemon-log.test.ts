import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DaemonLog, lastLines } from './daemon-log.js';

describe('lastLines', () => {
  it('keeps the last non-empty lines', () => {
    expect(lastLines('a\r\nb\n\nc\n', 2)).toBe('b\nc');
    expect(lastLines('a\nb', 5)).toBe('a\nb');
    expect(lastLines('', 3)).toBe('');
    expect(lastLines('a\nb', 0)).toBe('');
  });
});

describe('DaemonLog', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates the folder, appends, and keeps this run for the tail', () => {
    dir = path.join(mkdtempSync(path.join(os.tmpdir(), 'fd log ')), 'logs');
    const first = new DaemonLog(dir);
    first.start(new Date('2026-01-01T00:00:00Z'));
    first.write('old run\n');

    const log = new DaemonLog(dir);
    log.start(new Date('2026-01-02T00:00:00Z'));
    log.write(Buffer.from('daemon: one\n'));
    log.write('daemon: two\n');
    const text = readFileSync(log.file, 'utf8');
    expect(text).toContain('old run');
    expect(text).toContain('--- daemon started 2026-01-02T00:00:00.000Z ---');
    expect(log.tail(5)).toBe('daemon: one\ndaemon: two');
  });

  it('starts over in a new file past the cap, keeping one old file', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'fd-log-'));
    const log = new DaemonLog(dir, 20);
    log.write('0123456789\n');
    log.write('abcdefghij\n');
    log.write('klmnopqrst\n');
    expect(readFileSync(log.file, 'utf8')).toBe('klmnopqrst\n');
    expect(readFileSync(path.join(dir, 'daemon.old.log'), 'utf8')).toBe('abcdefghij\n');
    expect(log.tail(3)).toBe('0123456789\nabcdefghij\nklmnopqrst');
  });

  it('never throws when the folder cannot be written', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'fd-log-'));
    // A file where the logs folder should be.
    const blocker = path.join(dir, 'logs');
    writeFileSync(blocker, '');
    const log = new DaemonLog(blocker);
    expect(() => log.start()).not.toThrow();
    expect(() => log.write('x\n')).not.toThrow();
    expect(existsSync(log.file)).toBe(false);
    expect(log.tail(1)).toBe('x');
  });
});
