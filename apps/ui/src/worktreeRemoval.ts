const described = (worktree: { path: string; branch: string | null }, warning?: string) => {
  const kept = `${worktree.branch ? `\n\nThe branch ${worktree.branch} is kept.` : ''}${warning ? `\n\n${warning}` : ''}`;
  return `the worktree folder\n${worktree.path}${kept}`;
};

/**
 * Removing a worktree deletes a folder, so it always asks first, and again with a warning if the
 * worktree has uncommitted changes. The branch is kept either way. `remove` resolves to 0 once
 * removed, or to the count of uncommitted files that kept it. Resolves to whether it was removed.
 */
export async function confirmRemoveWorktree(
  worktree: { path: string; branch: string | null },
  remove: (force: boolean) => Promise<number>,
  /** Said after the branch line, such as a constellation member's unmerged work. */
  warning?: string,
): Promise<boolean> {
  if (!window.confirm(`Delete ${described(worktree, warning)}`)) return false;
  return removeWorktreeAsked(worktree, remove, warning);
}

/**
 * The removal once the first question is answered Yes (a flight's row asks it in place, #207).
 * Uncommitted changes are data that would be lost, so that question stays a dialog.
 */
export async function removeWorktreeAsked(
  worktree: { path: string; branch: string | null },
  remove: (force: boolean) => Promise<number>,
  warning?: string,
): Promise<boolean> {
  const changes = await remove(false);
  if (changes === 0) return true;
  const files = changes === 1 ? '1 file has' : `${changes} files have`;
  if (
    !window.confirm(
      `${files} uncommitted changes that will be lost. Delete ${described(worktree, warning)}`,
    )
  ) {
    return false;
  }
  await remove(true);
  return true;
}
