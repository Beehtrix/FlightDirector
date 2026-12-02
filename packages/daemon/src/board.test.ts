import type { FlightInfo } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { handleMcp, MAX_NOTE, MAX_NOTES, NoteBoard } from './board.js';

const refunds = { id: '5f0c2a8e-3b1d-4e6f-9a7b-1c2d3e4f5a6b', name: 'Refunds' };
const other = { id: '0b6c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4', name: 'Search' };
const flight = (id: string, over: Partial<FlightInfo> = {}): FlightInfo => ({
  id,
  cwd: `D:\\work\\.flights\\shop\\${id}`,
  args: [],
  pid: 1,
  exit: null,
  status: 'working',
  statusSince: 0,
  sessionId: null,
  hasConversation: true,
  muted: false,
  notice: null,
  name: id,
  color: '#4e94ce',
  worktree: {
    repo: 'D:\\work\\shop',
    path: `D:\\work\\.flights\\shop\\${id}`,
    branch: `constellation/refunds/${id}`,
    base: 'main',
  },
  constellation: refunds,
  stopped: false,
  crashSeen: false,
  hooksMissing: false,
  promptPending: false,
  ...over,
});

const api = flight('api', {
  task: 'Add the refund endpoint.',
  touched: ['src/routes/login.ts', 'src/refunds.ts'],
  conflicts: [{ with: 'web', files: ['src/routes/login.ts'] }],
});
const web = flight('web', { task: 'Build the form.', touched: ['src/routes/login.ts'] });
const stranger = flight('find', { constellation: other, task: 'Index things.' });
const flights = [api, web, stranger];

const call = (me: FlightInfo, notes: NoteBoard, name: string, args: object = {}) => {
  const answer = handleMcp(
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } },
    { me, flights, notes, now: Date.UTC(2026, 11, 1) },
  ) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = answer.result.content[0]?.text ?? '';
  return { isError: answer.result.isError ?? false, text, json: () => JSON.parse(text) };
};

describe('handleMcp protocol', () => {
  const ctx = { me: api, flights, notes: new NoteBoard(), now: 0 };

  it('answers initialize with the asked version when known, and the newest otherwise', () => {
    const init = (protocolVersion: string) =>
      handleMcp(
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } },
        ctx,
      ) as { result: { protocolVersion: string; capabilities: object } };
    expect(init('2025-06-18').result.protocolVersion).toBe('2025-06-18');
    expect(init('2099-01-01').result.protocolVersion).toBe('2025-11-25');
    expect(init('2025-06-18').result.capabilities).toEqual({ tools: {} });
  });

  it('lists the four tools, ignores notifications, and refuses unknown methods and batches', () => {
    const list = handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      'list_flights',
      'what_is_everyone_doing',
      'post_note',
      'read_notes',
    ]);
    expect(handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).toBeNull();
    // Claude Code asks for a newer handshake first and falls back on "method not found".
    expect(handleMcp({ jsonrpc: '2.0', id: 3, method: 'server/discover' }, ctx)).toMatchObject({
      id: 3,
      error: { code: -32601 },
    });
    expect(handleMcp([{ jsonrpc: '2.0', id: 4, method: 'ping' }], ctx)).toMatchObject({
      error: { code: -32600 },
    });
    expect(handleMcp({ jsonrpc: '2.0', id: 5, method: 'ping' }, ctx)).toEqual({
      jsonrpc: '2.0',
      id: 5,
      result: {},
    });
  });
});

describe('board tools', () => {
  it('shows only the asking member’s constellation, marking the asker', () => {
    const out = call(web, new NoteBoard(), 'list_flights').json();
    expect(out).toEqual({
      constellation: 'Refunds',
      members: [
        { name: 'api', you: false, branch: 'constellation/refunds/api', status: 'working' },
        { name: 'web', you: true, branch: 'constellation/refunds/web', status: 'working' },
      ],
    });
  });

  it('reports tasks, edits, overlaps, and predicted conflicts by member name', () => {
    const out = call(web, new NoteBoard(), 'what_is_everyone_doing').json();
    expect(out.base).toBe('main');
    expect(out.members[0]).toMatchObject({
      name: 'api',
      task: 'Add the refund endpoint.',
      filesEdited: ['src/routes/login.ts', 'src/refunds.ts'],
      alsoEditedByOthers: [{ file: 'src/routes/login.ts', by: ['web'] }],
      wouldConflictIfMerged: [{ with: 'web', files: ['src/routes/login.ts'] }],
    });
    expect(out.members).toHaveLength(2);
  });

  it('posts and reads notes per constellation, newer than an id', () => {
    const notes = new NoteBoard();
    const first = call(api, notes, 'post_note', { text: '  I am changing login.ts  ' }).json()
      .posted as number;
    expect(Number.isInteger(first)).toBe(true);
    call(stranger, notes, 'post_note', { text: 'not for Refunds' });
    call(web, notes, 'post_note', { text: 'Then I will wait.' });
    const read = call(web, notes, 'read_notes').json().notes;
    expect(
      read.map((n: { from: string; you: boolean; text: string }) => [n.from, n.you, n.text]),
    ).toEqual([
      ['api', false, 'I am changing login.ts'],
      ['web', true, 'Then I will wait.'],
    ]);
    expect(call(web, notes, 'read_notes', { after: first }).json().notes).toHaveLength(1);
    expect(call(api, notes, 'post_note', { text: ' ' }).isError).toBe(true);
    expect(call(api, notes, 'post_note', { text: 'x'.repeat(MAX_NOTE + 1) }).isError).toBe(true);
  });

  it('keeps the newest notes only, and refuses a flight outside any constellation', () => {
    const notes = new NoteBoard();
    for (let i = 0; i < MAX_NOTES + 5; i++) notes.post(refunds.id, 'api', 'api', `n${i}`, 0);
    const kept = notes.read(refunds.id);
    expect(kept).toHaveLength(MAX_NOTES);
    expect(kept[0]?.text).toBe('n5');
    const loose = flight('loose', { constellation: undefined });
    expect(call(loose, notes, 'list_flights').isError).toBe(true);
    expect(call(api, notes, 'no_such_tool').isError).toBe(true);
  });
});
