// A repo's open GitHub issues for a launch row's Issue picker (#332), read with the GitHub CLI
// (a fixed, read-only `gh issue list` query; docs/SPEC.md, Launches).
import { execFile } from 'node:child_process';
import { type IssueList, MAX_ISSUES } from '@fd/shared';

export type Issue = IssueList['issues'][number];

/** `gh issue list --json number,title` output as the picker's list; rows that do not fit are left out. */
export function parseIssues(json: string): Issue[] {
  const rows = JSON.parse(json) as unknown;
  if (!Array.isArray(rows)) return [];
  return rows
    .flatMap((r) => {
      const row = r as Record<string, unknown>;
      return Number.isInteger(row.number) &&
        (row.number as number) > 0 &&
        typeof row.title === 'string'
        ? [{ number: row.number as number, title: row.title.slice(0, 1000) }]
        : [];
    })
    .slice(0, MAX_ISSUES);
}

/** The open issues of the repo at `root`, newest first; none when gh is missing, signed out, or offline. */
export function readIssues(root: string): Promise<Issue[]> {
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['issue', 'list', '--state', 'open', '--json', 'number,title', '--limit', String(MAX_ISSUES)],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 15_000,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      },
      (err, stdout) => {
        if (err) return resolve([]);
        try {
          resolve(parseIssues(stdout));
        } catch {
          resolve([]);
        }
      },
    );
  });
}
