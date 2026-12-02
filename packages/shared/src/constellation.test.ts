import { describe, expect, it } from 'vitest';
import { capFiles, constellationOverlaps, mergeable } from './constellation.js';
import { MAX_TOUCHED } from './protocol.js';

describe('capFiles and mergeable', () => {
  it('cuts a file list to what the protocol carries', () => {
    const files = capFiles([...Array.from({ length: MAX_TOUCHED + 1 }, () => 'a'), 'b']);
    expect(files).toHaveLength(MAX_TOUCHED);
    expect(capFiles(['x'.repeat(2000)])[0]).toHaveLength(1024);
  });

  it('merges only finished members', () => {
    expect(['done', 'idle', 'exited'].every((s) => mergeable(s as 'done'))).toBe(true);
    expect(['starting', 'working', 'needs-you'].some((s) => mergeable(s as 'done'))).toBe(false);
  });
});

const c1 = { id: 'c1' };
const c2 = { id: 'c2' };

describe('constellationOverlaps', () => {
  it('finds files two members of one constellation both edited, ignoring case and slashes', () => {
    const map = constellationOverlaps([
      { id: 'api', constellation: c1, touched: ['src/Refund.ts', 'README.md', 'src/api.ts'] },
      { id: 'web', constellation: c1, touched: ['src\\refund.ts', 'web/form.tsx', 'README.md'] },
      { id: 'docs', constellation: c1, touched: ['README.md'] },
      { id: 'other', constellation: c2, touched: ['src/api.ts'] },
      { id: 'loose', touched: ['README.md'] },
    ]);
    expect(map.get('api')).toEqual([
      { file: 'src/Refund.ts', with: ['web'] },
      { file: 'README.md', with: ['web', 'docs'] },
    ]);
    expect(map.get('docs')).toEqual([{ file: 'README.md', with: ['api', 'web'] }]);
    expect(map.has('other')).toBe(false);
    expect(map.has('loose')).toBe(false);
  });

  it('does not count a file a member edited twice as an overlap with itself', () => {
    const map = constellationOverlaps([
      { id: 'api', constellation: c1, touched: ['a.ts', 'A.ts'] },
      { id: 'web', constellation: c1, touched: [] },
    ]);
    expect(map.size).toBe(0);
  });
});
