import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { changelogSection, updateManifest } from './release-notes.mjs';

const changelog = [
  '# Changelog',
  '',
  '## Unreleased',
  '',
  '## 1.7.70 (2027-01-01)',
  '',
  '- Seventy.',
  '',
  '## 1.7.7 (2026-12-06)',
  '',
  '### Fixed',
  '',
  '- Seven.',
  '',
  '## 1.7.6 (2026-12-05)',
  '',
  '- Six.',
  '',
].join('\n');

describe('changelogSection (#322)', () => {
  it('cuts one version, not one whose number starts the same', () => {
    expect(changelogSection(changelog, '1.7.7')).toBe('### Fixed\n\n- Seven.');
    expect(changelogSection(changelog, '1.7.70')).toBe('- Seventy.');
  });

  it('takes the last section to the end, and CRLF files', () => {
    expect(changelogSection(changelog, '1.7.6')).toBe('- Six.');
    const crlf = changelog.replaceAll('\n', '\r\n');
    expect(changelogSection(crlf, '1.7.7')?.replaceAll('\r', '')).toBe('### Fixed\n\n- Seven.');
  });

  it('is null for a version with no section', () => {
    expect(changelogSection(changelog, '1.7.8')).toBeNull();
    expect(changelogSection(changelog, '1.7')).toBeNull();
  });
});

describe('updateManifest (#322)', () => {
  it('names the bare file, its size, and its SHA-512', () => {
    const bytes = Buffer.from('installer bytes');
    const at = new Date('2026-12-06T10:00:00Z');
    expect(updateManifest('1.7.8', 'FlightDirector Setup 1.7.8.exe', bytes, at)).toEqual({
      version: '1.7.8',
      file: 'FlightDirector Setup 1.7.8.exe',
      sha512: createHash('sha512').update(bytes).digest('hex'),
      size: bytes.length,
      builtAt: '2026-12-06T10:00:00.000Z',
    });
  });
});
