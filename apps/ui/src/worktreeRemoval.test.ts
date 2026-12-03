import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmRemoveWorktree, removeWorktreeAsked } from './worktreeRemoval';

const tree = { path: 'D:\\.flights\\My Repo\\api', branch: 'flight/api' };

/** Stub window.confirm with these answers in order; returns the spy. */
function answers(...replies: boolean[]) {
  const confirm = vi.fn((_message: string) => replies.shift() ?? false);
  vi.stubGlobal('window', { confirm });
  return confirm;
}

afterEach(() => vi.unstubAllGlobals());

describe('confirmRemoveWorktree', () => {
  it('removes nothing when the first question is declined', async () => {
    answers(false);
    const remove = vi.fn(async () => 0);
    expect(await confirmRemoveWorktree(tree, remove)).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it('removes a clean worktree without force, asking once', async () => {
    const confirm = answers(true);
    const remove = vi.fn(async () => 0);
    expect(await confirmRemoveWorktree(tree, remove)).toBe(true);
    expect(remove.mock.calls).toEqual([[false]]);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]?.[0]).toMatch(/branch flight\/api is kept/);
  });

  it('keeps a dirty worktree when the warning is declined', async () => {
    const confirm = answers(true, false);
    const remove = vi.fn(async () => 3);
    expect(await confirmRemoveWorktree(tree, remove)).toBe(false);
    expect(remove.mock.calls).toEqual([[false]]);
    expect(confirm.mock.calls[1]?.[0]).toMatch(/^3 files have uncommitted changes/);
  });

  it('forces the removal only after the warning is accepted', async () => {
    const confirm = answers(true, true);
    const remove = vi.fn(async (force: boolean) => (force ? 0 : 1));
    expect(await confirmRemoveWorktree(tree, remove)).toBe(true);
    expect(remove.mock.calls).toEqual([[false], [true]]);
    expect(confirm.mock.calls[1]?.[0]).toMatch(/^1 file has uncommitted changes/);
  });

  it('says nothing about a branch for a detached worktree', async () => {
    const confirm = answers(true);
    await confirmRemoveWorktree(
      { ...tree, branch: null },
      vi.fn(async () => 0),
    );
    expect(confirm.mock.calls[0]?.[0]).not.toMatch(/branch/);
  });

  it('asks nothing for a clean worktree once the row has asked in place', async () => {
    const confirm = answers();
    const remove = vi.fn(async () => 0);
    expect(await removeWorktreeAsked(tree, remove)).toBe(true);
    expect(remove.mock.calls).toEqual([[false]]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('still asks in a dialog before uncommitted changes are lost', async () => {
    const confirm = answers(false);
    const remove = vi.fn(async () => 2);
    expect(await removeWorktreeAsked(tree, remove)).toBe(false);
    expect(remove.mock.calls).toEqual([[false]]);
    expect(confirm.mock.calls[0]?.[0]).toMatch(/^2 files have uncommitted changes/);
  });

  it('never forces when the first removal fails', async () => {
    answers(true, true);
    const remove = vi.fn(async (force: boolean) => {
      if (!force) throw new Error('git failed');
      return 0;
    });
    await expect(confirmRemoveWorktree(tree, remove)).rejects.toThrow('git failed');
    expect(remove.mock.calls).toEqual([[false]]);
  });
});
