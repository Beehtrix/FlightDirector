import { describe, expect, it } from 'vitest';
import { ACCEPTED_ADVISORIES, unacceptedAdvisories } from './audit-check.mjs';

const advisory = (id, module, paths = [`.>${module}`]) => ({
  github_advisory_id: id,
  severity: 'high',
  module_name: module,
  title: `${module} problem`,
  findings: [{ version: '1.0.0', paths }],
});

const report = (...advisories) =>
  JSON.stringify({ advisories: Object.fromEntries(advisories.map((a, i) => [i + 1, a])) });

describe('unacceptedAdvisories', () => {
  it('leaves out the accepted advisories and names the rest', () => {
    const json = report(
      advisory('GHSA-aaaa', 'dompurify', ['apps__ui>monaco-editor>dompurify']),
      advisory('GHSA-bbbb', 'electron'),
    );
    const accepted = { 'GHSA-aaaa': { paths: ['apps__ui>monaco-editor>'], reason: 'checked' } };
    expect(unacceptedAdvisories(json, accepted)).toEqual([
      {
        id: 'GHSA-bbbb',
        severity: 'high',
        module: 'electron',
        title: 'electron problem',
        paths: ['.>electron'],
      },
    ]);
  });

  it('is empty for a clean report and throws on anything else', () => {
    expect(unacceptedAdvisories(JSON.stringify({ advisories: {} }))).toEqual([]);
    expect(() => unacceptedAdvisories(JSON.stringify({ error: 'offline' }))).toThrow();
  });

  // #355: an accepted advisory id on a path that was never checked must still stop the release.
  it('reports an accepted advisory found on another path, naming only that path', () => {
    const json = report(
      advisory('GHSA-hrxw-jjj6-2g2j', 'dompurify', [
        'apps__ui>monaco-editor>dompurify',
        'apps__ui>dompurify',
      ]),
    );
    expect(unacceptedAdvisories(json)).toEqual([
      {
        id: 'GHSA-hrxw-jjj6-2g2j',
        severity: 'high',
        module: 'dompurify',
        title: 'dompurify problem',
        paths: ['apps__ui>dompurify'],
      },
    ]);
  });

  it('accepts the current audit, where each advisory sits only on its checked path', () => {
    const json = report(
      advisory('GHSA-hrxw-jjj6-2g2j', 'dompurify', ['apps__ui>monaco-editor>dompurify']),
      advisory('GHSA-qm7q-q8h9-jg8q', 'dompurify', ['apps__ui>monaco-editor>dompurify']),
      advisory('GHSA-c6wh-w8c3-cv3g', 'glob', [
        '.>electron-builder>app-builder-lib>@electron/asar>glob',
      ]),
    );
    expect(unacceptedAdvisories(json)).toEqual([]);
  });

  it('does not accept an advisory with no paths to check, or an entry with no paths', () => {
    const noPaths = { ...advisory('GHSA-c6wh-w8c3-cv3g', 'glob'), findings: [] };
    expect(unacceptedAdvisories(report(noPaths)).map((a) => a.id)).toEqual(['GHSA-c6wh-w8c3-cv3g']);
    const json = report(advisory('GHSA-aaaa', 'glob', ['.>electron-builder>glob']));
    expect(
      unacceptedAdvisories(json, { 'GHSA-aaaa': { reason: 'no paths' } }).map((a) => a.id),
    ).toEqual(['GHSA-aaaa']);
  });

  it('gives every accepted entry a reason and at least one path prefix', () => {
    for (const entry of Object.values(ACCEPTED_ADVISORIES)) {
      expect(typeof entry.reason).toBe('string');
      expect(entry.paths.length).toBeGreaterThan(0);
      for (const prefix of entry.paths) expect(prefix.endsWith('>')).toBe(true);
    }
  });
});
