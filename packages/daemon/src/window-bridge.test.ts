import { afterEach, describe, expect, it, vi } from 'vitest';
import { WindowBridge } from './window-bridge.js';

afterEach(() => vi.useRealTimers());

describe('WindowBridge', () => {
  it('sends a request as one line and settles it with the answer that names it', async () => {
    const sent: string[] = [];
    const bridge = new WindowBridge((line) => sent.push(line));
    const look = bridge.request('window_look');
    const click = bridge.request('window_click', { id: 4 });
    expect(sent.map((l) => JSON.parse(l))).toEqual([
      { type: 'window-request', id: 1, tool: 'window_look', args: {} },
      { type: 'window-request', id: 2, tool: 'window_click', args: { id: 4 } },
    ]);
    expect(sent.every((l) => !l.includes('\n'))).toBe(true);
    // Answers may come in any order.
    bridge.receive(JSON.stringify({ type: 'window-answer', id: 2, ok: false, text: 'protected' }));
    bridge.receive(
      JSON.stringify({ type: 'window-answer', id: 1, ok: true, text: 'outline', image: 'AAAA' }),
    );
    expect(await click).toEqual({ ok: false, text: 'protected' });
    expect(await look).toEqual({ ok: true, text: 'outline', image: 'AAAA' });
  });

  it('ignores lines that are not an answer to something it asked', async () => {
    const bridge = new WindowBridge(() => {}, 50);
    const look = bridge.request('window_look');
    for (const line of [
      'not json',
      '{}',
      JSON.stringify({ type: 'window-answer', id: 9, ok: true, text: 'x' }),
      JSON.stringify({ type: 'window-answer', id: 1, ok: 'yes', text: 'x' }),
      JSON.stringify({ type: 'ready', port: 1, token: 't' }),
    ]) {
      bridge.receive(line);
    }
    bridge.receive(JSON.stringify({ type: 'window-answer', id: 1, ok: true, text: 'real' }));
    expect(await look).toEqual({ ok: true, text: 'real' });
    // Answered once: a second answer changes nothing.
    bridge.receive(JSON.stringify({ type: 'window-answer', id: 1, ok: false, text: 'again' }));
  });

  it('says the window is not available when nothing answers, sending fails, or it is quitting', async () => {
    vi.useFakeTimers();
    const silent = new WindowBridge(() => {}, 1000);
    const waiting = silent.request('window_look');
    vi.advanceTimersByTime(1000);
    expect(await waiting).toMatchObject({
      ok: false,
      text: expect.stringMatching(/not available/),
    });
    const broken = new WindowBridge(() => {
      throw new Error('EPIPE');
    });
    expect((await broken.request('window_look')).text).toMatch(/not available.*EPIPE/);
    const held = silent.request('window_look');
    silent.dispose();
    expect((await held).ok).toBe(false);
    expect((await silent.request('window_look')).ok).toBe(false);
  });
});
