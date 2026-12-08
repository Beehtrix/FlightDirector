import { describe, expect, it } from 'vitest';
import { unacceptedAdvisories } from './audit-check.mjs';

const advisory = (id, module) => ({
  github_advisory_id: id,
  severity: 'high',
  module_name: module,
  title: `${module} problem`,
});

describe('unacceptedAdvisories', () => {
  it('leaves out the accepted advisories and names the rest', () => {
    const json = JSON.stringify({
      advisories: {
        1: advisory('GHSA-aaaa', 'dompurify'),
        2: advisory('GHSA-bbbb', 'electron'),
      },
    });
    expect(unacceptedAdvisories(json, { 'GHSA-aaaa': 'checked' })).toEqual([
      { id: 'GHSA-bbbb', severity: 'high', module: 'electron', title: 'electron problem' },
    ]);
  });

  it('is empty for a clean report and throws on anything else', () => {
    expect(unacceptedAdvisories(JSON.stringify({ advisories: {} }))).toEqual([]);
    expect(() => unacceptedAdvisories(JSON.stringify({ error: 'offline' }))).toThrow();
  });
});
