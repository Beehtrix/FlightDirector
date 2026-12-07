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

/** A comment on lines of the changed side of one file's diff (#301), kept in the page only. */
export interface ReviewComment {
  path: string;
  /** The first and last line commented on, 1-based, in the changed file. */
  start: number;
  end: number;
  /** Those lines as they are. */
  quote: string;
  text: string;
}

/** The longest stretch of a file's lines a comment quotes. */
const QUOTE_LINES = 12;

/** Where a comment is: `path:12`, or `path:12-14`. */
export const commentPlace = (c: Pick<ReviewComment, 'path' | 'start' | 'end'>): string =>
  `${c.path}:${c.start}${c.end > c.start ? `-${c.end}` : ''}`;

/**
 * The review as one follow-up prompt: each comment with its file and lines, the lines it is on
 * (quoted, cut after QUOTE_LINES), and what to change.
 */
export function reviewPrompt(comments: readonly ReviewComment[]): string {
  const parts = comments.map((c, i) => {
    const lines = c.quote.split(/\r?\n/);
    const shown = lines.slice(0, QUOTE_LINES).map((l) => `   > ${l}`);
    if (lines.length > QUOTE_LINES)
      shown.push(`   > ... (${lines.length - QUOTE_LINES} more lines)`);
    return [`${i + 1}. ${commentPlace(c)}`, ...shown, `   ${c.text.trim()}`].join('\n');
  });
  return [
    `Review comments on your changes (${comments.length}):`,
    '',
    parts.join('\n\n'),
    '',
    'Please address each one.',
  ].join('\n');
}
