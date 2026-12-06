import type { DiffSpec, FileChange, GitSummary } from '@fd/shared';

export interface ReviewParams {
  flightId: string;
  /** The working tree's changes (staged and not), or every file the branch changed. */
  which: 'changes' | 'branch';
}

/** One file of the review: its change, and the diff spec that shows it. */
export interface ReviewItem {
  key: string;
  file: FileChange;
  spec: DiffSpec;
  label: string;
}

/** The files a Review tab shows, from the flight's git summary, in the Git view's order. */
export function reviewItems(summary: GitSummary, which: ReviewParams['which']): ReviewItem[] {
  if (which === 'branch') {
    const base = summary.mergeBase;
    if (!base) return [];
    return summary.branchFiles.map((file) => ({
      key: `branch:${file.path}`,
      file,
      spec: { kind: 'branch', base, path: file.path, origPath: file.origPath },
      label: 'branch',
    }));
  }
  return [
    ...summary.status.staged.map(
      (file): ReviewItem => ({
        key: `staged:${file.path}`,
        file,
        spec: { kind: 'staged', path: file.path, origPath: file.origPath },
        label: 'staged',
      }),
    ),
    ...summary.status.unstaged.map(
      (file): ReviewItem => ({
        key: `unstaged:${file.path}`,
        file,
        spec: { kind: 'unstaged', path: file.path },
        label: 'not staged',
      }),
    ),
  ];
}
