import { describe, expect, it } from 'vitest';
import { onDiskRead, readFailurePlace, saveHash } from './editorSync';

const base = { text: 'one\n', hash: 'a'.repeat(64) };
const changed = 'b'.repeat(64);

describe('onDiskRead', () => {
  it('sets up the editor on the first read', () => {
    expect(onDiskRead(null, undefined, changed)).toBe('init');
  });

  it('does nothing when the file is unchanged on disk, edited or not', () => {
    expect(onDiskRead(base, 'one\n', base.hash)).toBe('unchanged');
    expect(onDiskRead(base, 'mine\n', base.hash)).toBe('unchanged');
  });

  it('follows the disk with no unsaved changes, and keeps unsaved changes as a conflict', () => {
    expect(onDiskRead(base, 'one\n', changed)).toBe('follow');
    expect(onDiskRead(base, 'mine\n', changed)).toBe('conflict');
  });
});

describe('readFailurePlace', () => {
  it('takes the place of the editor only before the file was ever read', () => {
    expect(readFailurePlace(null)).toBe('instead');
  });

  it('goes in the bar once the file is open, so unsaved changes stay on screen', () => {
    expect(readFailurePlace(base)).toBe('bar');
  });
});

describe('saveHash', () => {
  const disk = { text: 'theirs\n', hash: changed };

  it('saves against the base, so a file changed on disk since is refused', () => {
    expect(saveHash(base, false, null)).toBe(base.hash);
    expect(saveHash(base, false, disk)).toBe(base.hash);
  });

  it('overwrites against the hash read just before saving', () => {
    expect(saveHash(base, true, disk)).toBe(changed);
  });

  it('falls back to the base when that read has no hash or no text', () => {
    expect(saveHash(base, true, { text: 'x' })).toBe(base.hash);
    expect(saveHash(base, true, { binary: true })).toBe(base.hash);
  });
});
