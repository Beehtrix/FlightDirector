import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmDiscardUnsaved, useBoard } from './store';

afterEach(() => {
  vi.unstubAllGlobals();
  useBoard.setState({ unsavedFiles: [] });
});

describe('confirmDiscardUnsaved', () => {
  it('goes ahead without asking when no file has unsaved edits', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmDiscardUnsaved()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks when a file has unsaved edits, and follows the answer', () => {
    useBoard.setState({ unsavedFiles: ['f1:src/a.ts', 'f1:src/b.ts'] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmDiscardUnsaved()).toBe(false);
    expect(confirm).toHaveBeenCalledWith(
      '2 files have unsaved changes. Change the layout and discard them?',
    );
    confirm.mockReturnValue(true);
    expect(confirmDiscardUnsaved()).toBe(true);
  });
});
