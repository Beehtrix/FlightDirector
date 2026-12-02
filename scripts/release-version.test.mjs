import { describe, expect, it } from 'vitest';
import { releaseVersion } from './release-version.mjs';

describe('releaseVersion', () => {
  it('bumps the patch by default', () => {
    expect(releaseVersion('0.1.9', undefined)).toEqual({ version: '0.1.10' });
  });

  it('takes a higher x.y.z, such as 1.0.0 for v1', () => {
    expect(releaseVersion('0.1.9', '1.0.0')).toEqual({ version: '1.0.0' });
    expect(releaseVersion('0.1.9', '0.2.0')).toEqual({ version: '0.2.0' });
  });

  it('refuses a version that is not higher or not x.y.z', () => {
    for (const bad of ['0.1.9', '0.1.8', '0.0.99', 'v1.0.0', '1.0', '1.0.0-beta']) {
      expect(releaseVersion('0.1.9', bad)).toHaveProperty('error');
    }
  });

  it('refuses leading zeros, which would be tagged before packaging fails on them', () => {
    for (const bad of ['01.0.0', '1.02.0', '1.0.00']) {
      expect(releaseVersion('0.1.9', bad)).toHaveProperty('error');
    }
    expect(releaseVersion('0.1.9', '1.0.0')).toEqual({ version: '1.0.0' });
    expect(releaseVersion('0.1.9', '0.10.0')).toEqual({ version: '0.10.0' });
  });
});
