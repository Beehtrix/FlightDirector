// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListFoot } from './ListFoot';
import { UNDO_MS, type UndoClose } from './pendingClose';
import { click, find, render } from './testDom';

const UNDO: UndoClose = { ids: ['f1'], text: 'Closed api.' };

function foot(over: Partial<Parameters<typeof ListFoot>[0]> = {}) {
  const props = {
    undo: UNDO as UndoClose | null,
    onUndo: vi.fn(),
    onExpire: vi.fn(),
    error: null as string | null,
    onDismissError: vi.fn(),
    ...over,
  };
  return { props, ...render(<ListFoot {...props} />) };
}
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const undoButton = () => find('[role="status"] button');

describe('ListFoot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says what was closed in a status region, with Undo as a button', () => {
    const { props } = foot();
    expect(find('[role="status"]').textContent).toBe('Closed api.Undo');
    click(undoButton());
    expect(props.onUndo).toHaveBeenCalledOnce();
    expect(props.onExpire).not.toHaveBeenCalled();
  });

  it('keeps the status region when nothing waits, so the next line is announced', () => {
    foot({ undo: null });
    expect(find('[role="status"]').textContent).toBe('');
  });

  it('expires after a few seconds', () => {
    const { props } = foot();
    wait(UNDO_MS - 1);
    expect(props.onExpire).not.toHaveBeenCalled();
    wait(1);
    expect(props.onExpire).toHaveBeenCalledOnce();
  });

  it('stops counting while focus is on Undo, and starts again when it leaves', () => {
    const { props } = foot();
    act(() => undoButton().focus());
    wait(UNDO_MS * 3);
    expect(props.onExpire).not.toHaveBeenCalled();
    act(() => undoButton().blur());
    wait(UNDO_MS);
    expect(props.onExpire).toHaveBeenCalledOnce();
  });

  it('stops counting while the pointer rests on the line', () => {
    const { props } = foot();
    const line = find('[role="status"] p');
    // React listens for pointerover and pointerout to make its enter and leave events.
    act(() => {
      line.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    wait(UNDO_MS * 3);
    expect(props.onExpire).not.toHaveBeenCalled();
    act(() => {
      line.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body }),
      );
    });
    wait(UNDO_MS);
    expect(props.onExpire).toHaveBeenCalledOnce();
  });

  it('counts from the start for a close that takes the place of another', () => {
    const { props, rerender } = foot();
    wait(UNDO_MS - 1);
    rerender(<ListFoot {...props} undo={{ ids: ['f2'], text: 'Closed web.' }} />);
    expect(find('[role="status"]').textContent).toBe('Closed web.Undo');
    wait(UNDO_MS - 1);
    expect(props.onExpire).not.toHaveBeenCalled();
    wait(1);
    expect(props.onExpire).toHaveBeenCalledOnce();
  });

  it('says what could not be done as an alert, until it is dismissed', () => {
    const { props } = foot({ undo: null, error: 'Could not stop the flight: no such flight' });
    const alert = find('[role="alert"]');
    expect(alert.textContent).toBe('Could not stop the flight: no such flightDismiss');
    wait(60_000);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    click(find('button', alert));
    expect(props.onDismissError).toHaveBeenCalledOnce();
  });
});
