import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_ASSISTANT_ASKS } from '@fd/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantAsks } from './assistant-asks.js';
import { AssistantLog, MAX_ASSISTANT_LOG_BYTES, MAX_LOG_TEXT, oldLog } from './assistant-log.js';

afterEach(() => vi.useRealTimers());

describe('AssistantAsks', () => {
  it('holds a card until the user allows or denies it, once', async () => {
    const asks = new AssistantAsks(() => 42);
    const changes = vi.fn();
    asks.onChange(changes);
    const first = asks.ask('Close the flight api', 'It finished.');
    const second = asks.ask('Remove a worktree', 'It is merged.');
    const [a, b] = asks.cards();
    expect(a).toMatchObject({ what: 'Close the flight api', why: 'It finished.', askedAt: 42 });
    expect(asks.answer(a?.id as string, true)).toBe(true);
    expect(await first).toBe('allow');
    expect(asks.cards()).toEqual([b]);
    // Answered already: a second answer does nothing.
    expect(asks.answer(a?.id as string, false)).toBe(false);
    expect(asks.answer(b?.id as string, false)).toBe(true);
    expect(await second).toBe('deny');
    expect(asks.answer('nope', true)).toBe(false);
    expect(changes).toHaveBeenCalledTimes(4);
  });

  it('gives up after its time, and when the Assistant is gone', async () => {
    vi.useFakeTimers();
    const asks = new AssistantAsks(Date.now, 1000);
    const slow = asks.ask('a', 'b');
    const [card] = asks.cards();
    vi.advanceTimersByTime(1000);
    expect(await slow).toBe('timeout');
    expect(asks.cards()).toEqual([]);
    expect(asks.answer(card?.id as string, true)).toBe(false);
    const left = asks.ask('c', 'd');
    asks.clear();
    expect(await left).toBe('gone');
  });

  it('shows no more than its cap, and cuts text to the size of a card', async () => {
    const asks = new AssistantAsks();
    for (let i = 0; i < MAX_ASSISTANT_ASKS; i++) void asks.ask(`ask ${i}`, 'why');
    expect(await asks.ask('one too many', 'why')).toBe('gone');
    expect(asks.cards()).toHaveLength(MAX_ASSISTANT_ASKS);
    asks.dispose();
    void asks.ask('x'.repeat(400), 'y'.repeat(1200));
    expect(asks.cards()[0]?.what).toHaveLength(300);
    expect(asks.cards()[0]?.why).toHaveLength(1000);
    expect(asks.cards()[0]?.details).toBeUndefined();
    asks.dispose();
    void asks.ask('Start 1 flight', 'why', ['It asks because C:\\ is a whole drive.', 'Flight 1']);
    expect(asks.cards()[0]?.details).toEqual([
      'It asks because C:\\ is a whole drive.',
      'Flight 1',
    ]);
    asks.dispose();
  });
});

describe('AssistantLog', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it('writes one line for each action, marked by Assistant', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'fd assistant log '));
    const file = path.join(dir, 'sub', 'assistant-log.jsonl');
    const log = new AssistantLog(file, () => 7);
    await log.add({ tool: 'prompt_flight', text: 'Typed to api: Run the tests.' });
    await log.add({ tool: 'close_flight', text: 'Asked to close api', outcome: 'denied' });
    const lines = (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(await log.read()).toEqual(lines);
    expect(await log.read(1)).toEqual(lines.slice(1));
    expect(lines).toEqual([
      { at: 7, by: 'Assistant', tool: 'prompt_flight', text: 'Typed to api: Run the tests.' },
      {
        at: 7,
        by: 'Assistant',
        tool: 'close_flight',
        text: 'Asked to close api',
        outcome: 'denied',
      },
    ]);
  });

  it('starts again once it is large, keeping the one before', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'fd assistant log '));
    const file = path.join(dir, 'assistant-log.jsonl');
    await writeFile(file, 'x'.repeat(MAX_ASSISTANT_LOG_BYTES + 1));
    const log = new AssistantLog(file);
    await log.add({ tool: 'stop_flight', text: 'Stopped api' });
    expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(1);
    expect((await readFile(oldLog(file), 'utf8')).length).toBe(MAX_ASSISTANT_LOG_BYTES + 1);
    expect(path.basename(oldLog(file))).toBe('assistant-log.old.jsonl');
  });

  it('keeps lines in memory without a file, and never throws', async () => {
    const log = new AssistantLog(null, () => 1);
    await log.add({ tool: 't', text: 'x'.repeat(5000) });
    await log.add({ tool: 't', text: 'x'.repeat(30_000) });
    // A prompt is kept whole: the longest one is 20,000 characters.
    expect(log.memory()[0]?.text).toHaveLength(5000);
    expect(log.memory()[1]?.text).toHaveLength(MAX_LOG_TEXT);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A folder where the file should be: the write fails, and add still resolves.
    dir = await mkdtemp(path.join(os.tmpdir(), 'fd assistant log '));
    await new AssistantLog(dir).add({ tool: 't', text: 'x' });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
