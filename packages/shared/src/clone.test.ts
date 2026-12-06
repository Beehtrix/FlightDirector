import { describe, expect, it } from 'vitest';
import { CloneRequest, repoNameFromUrl, validCloneUrl, validFolderName } from './clone.js';

describe('validCloneUrl (#102)', () => {
  it('takes https, ssh://, and scp-like ssh addresses', () => {
    for (const url of [
      'https://github.com/TMHSDigital/FlightDirector.git',
      'https://github.com/owner/repo',
      'https://gitlab.example.com/group/sub/repo.git',
      'ssh://git@github.com/owner/repo.git',
      'git@github.com:owner/repo.git',
      'git@ssh.dev.azure.com:v3/org/project/repo',
    ]) {
      expect(validCloneUrl(url), url).toBe(true);
    }
  });

  it('refuses options, remote helpers, other transports, and whitespace', () => {
    for (const url of [
      '-uhelp',
      '--upload-pack=calc.exe',
      'ext::sh -c calc',
      'https://github.com/a/b::x',
      'file:///C:/repos/a',
      'C:\\repos\\a',
      'git://github.com/a/b',
      'http://github.com/a/b',
      'https://github.com',
      'https://github.com/a b',
      'git@github.com:-oProxyCommand=calc',
      '',
    ]) {
      expect(validCloneUrl(url), url).toBe(false);
    }
  });
});

describe('repoNameFromUrl', () => {
  it('is the last part of the path without .git', () => {
    expect(repoNameFromUrl('https://github.com/owner/repo.git')).toBe('repo');
    expect(repoNameFromUrl('git@github.com:owner/my-repo')).toBe('my-repo');
    expect(repoNameFromUrl('https://github.com/owner/repo/')).toBe('repo');
  });
});

describe('validFolderName', () => {
  it('takes a plain folder name and refuses paths, reserved names, and trailing dots', () => {
    expect(validFolderName('my repo')).toBe(true);
    for (const bad of [
      '',
      '.',
      '..',
      'a\\b',
      'a/b',
      'C:',
      'con',
      'NUL.txt',
      'repo.',
      'x'.repeat(101),
    ]) {
      expect(validFolderName(bad), bad).toBe(false);
    }
  });
});

describe('CloneRequest', () => {
  it('needs an absolute parent folder', () => {
    const ok = { url: 'https://github.com/a/b.git', parent: 'D:\\code', folder: 'b' };
    expect(CloneRequest.safeParse(ok).success).toBe(true);
    expect(CloneRequest.safeParse({ ...ok, parent: 'code' }).success).toBe(false);
  });
});
