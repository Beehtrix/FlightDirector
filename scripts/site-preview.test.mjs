import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveSitePath } from './site-preview.mjs';

const site = path.resolve('C:\\Jane Doe\\repo\\site');
const images = path.resolve('C:\\Jane Doe\\repo\\docs\\images');
const mounts = [
  ['/images/', images],
  ['/', site],
];

describe('resolveSitePath', () => {
  it('maps the page and its media to their folders', () => {
    expect(resolveSitePath('/', mounts)).toBe(path.join(site, 'index.html'));
    expect(resolveSitePath('/style.css?v=1', mounts)).toBe(path.join(site, 'style.css'));
    expect(resolveSitePath('/images/board%20one.png', mounts)).toBe(
      path.join(images, 'board one.png'),
    );
  });

  it('refuses paths that leave their folder', () => {
    expect(resolveSitePath('/../package.json', mounts)).toBeNull();
    expect(resolveSitePath('/images/..%2F..%2Fsecret', mounts)).toBeNull();
    expect(resolveSitePath('/%E0%A4%A', mounts)).toBeNull();
  });
});
