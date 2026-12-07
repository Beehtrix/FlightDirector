import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmUnsaved, useBoard } from './store';

afterEach(() => {
  vi.unstubAllGlobals();
  useBoard.setState({ unsavedFiles: [] });
});

describe('confirmUnsaved, for every file tab', () => {
  it('goes ahead without asking when no file has unsaved edits', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmUnsaved('Change the layout')).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks when a file has unsaved edits, and follows the answer', () => {
    useBoard.setState({ unsavedFiles: ['f1:src/a.ts', 'f1:src/b.ts'] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmUnsaved('Change the layout')).toBe(false);
    expect(confirm).toHaveBeenCalledWith(
      '2 files have unsaved changes. Change the layout and discard them?',
    );
    confirm.mockReturnValue(true);
    expect(confirmUnsaved('Change the layout')).toBe(true);
  });
});

describe('confirmUnsaved, for some tabs', () => {
  it('goes ahead without asking when none of the closing tabs has unsaved edits', () => {
    useBoard.setState({ unsavedFiles: ['file:f2:src/a.ts'] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmUnsaved('Close', ['f1', 'file:f1:src/a.ts'])).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks when a closing tab has unsaved edits, and follows the answer', () => {
    useBoard.setState({ unsavedFiles: ['file:f1:src/a.ts', 'file:f2:src/b.ts'] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    expect(confirmUnsaved('Close', ['f1', 'file:f1:src/a.ts'])).toBe(false);
    expect(confirm).toHaveBeenCalledWith('A file has unsaved changes. Close and discard them?');
    confirm.mockReturnValue(true);
    expect(confirmUnsaved('Close', ['file:f1:src/a.ts', 'file:f2:src/b.ts'])).toBe(true);
    expect(confirm).toHaveBeenLastCalledWith(
      '2 files have unsaved changes. Close and discard them?',
    );
  });
});
