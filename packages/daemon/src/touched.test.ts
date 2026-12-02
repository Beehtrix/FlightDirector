import path from 'node:path';
import { MAX_TOUCHED } from '@fd/shared';
import { describe, expect, it } from 'vitest';
import { addTouched, touchedFile } from './touched.js';

const root = path.resolve('C:\\Users\\Jane Doe\\.flights\\shop\\api');
const post = (tool_name: string, tool_input?: Record<string, unknown>) =>
  ({ hook_event_name: 'PostToolUse', tool_name, tool_input }) as never;

describe('touchedFile', () => {
  it('takes the path an edit tool wrote, relative to the worktree', () => {
    expect(
      touchedFile(root, post('Edit', { file_path: path.join(root, 'src', 'refund.ts') })),
    ).toBe('src/refund.ts');
    expect(touchedFile(root, post('Write', { file_path: path.join('docs', 'Refunds.md') }))).toBe(
      'docs/Refunds.md',
    );
    expect(
      touchedFile(
        root,
        post('NotebookEdit', { notebook_path: path.join(root, 'nb', 'a b.ipynb') }),
      ),
    ).toBe('nb/a b.ipynb');
  });

  // Windows spells one file several ways; the worktree's own files must be known in each, since
  // ownership in a mission is checked on the same path (ownership.ts).
  it.runIf(process.platform === 'win32')('knows a worktree file by its other spellings', () => {
    const file = path.join(root, 'src', 'refund.ts');
    const spellings = [
      `\\\\?\\${file}`,
      `//?/${file.replaceAll('\\', '/')}`,
      // Git Bash: /c/Users/... for C:\Users\...
      `/${file[0]?.toLowerCase()}${file.slice(2).replaceAll('\\', '/')}`,
      file.toUpperCase(),
    ];
    for (const spelled of spellings) {
      expect([spelled, touchedFile(root, post('Edit', { file_path: spelled }))]).toEqual([
        spelled,
        spelled === file.toUpperCase() ? 'SRC/REFUND.TS' : 'src/refund.ts',
      ]);
    }
    // The same spellings of a file somewhere else are still outside.
    expect(touchedFile(root, post('Edit', { file_path: '\\\\?\\D:\\elsewhere\\a.ts' }))).toBeNull();
    expect(touchedFile(root, post('Edit', { file_path: '/d/elsewhere/a.ts' }))).toBeNull();
    expect(
      touchedFile(root, post('Edit', { file_path: '\\\\?\\UNC\\server\\share\\a.ts' })),
    ).toBeNull();
    // A share's own files, named the long way.
    const share = '\\\\server\\share\\shop';
    expect(
      touchedFile(share, post('Edit', { file_path: '\\\\?\\UNC\\server\\share\\shop\\a.ts' })),
    ).toBe('a.ts');
  });

  it('ignores other tools, other events, and files outside the worktree', () => {
    expect(touchedFile(root, post('Read', { file_path: path.join(root, 'a.ts') }))).toBeNull();
    expect(
      touchedFile(root, {
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: path.join(root, 'a.ts') },
      } as never),
    ).toBeNull();
    expect(
      touchedFile(root, post('Edit', { file_path: path.join(root, '..', 'other.ts') })),
    ).toBeNull();
    expect(touchedFile(root, post('Edit', { file_path: 'D:\\elsewhere\\a.ts' }))).toBeNull();
    expect(touchedFile(root, post('Edit', { file_path: root }))).toBeNull();
    expect(touchedFile(root, post('Edit'))).toBeNull();
  });
});

describe('addTouched', () => {
  it('adds a new file once, ignoring case, and stops at the cap', () => {
    expect(addTouched(['a.ts'], 'b.ts')).toEqual(['a.ts', 'b.ts']);
    expect(addTouched(['src/A.ts'], 'src/a.ts')).toBeNull();
    const full = Array.from({ length: MAX_TOUCHED }, (_, i) => `f${i}`);
    expect(addTouched(full, 'new')).toBeNull();
  });
});
