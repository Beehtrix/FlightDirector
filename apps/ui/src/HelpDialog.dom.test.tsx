// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELP_TOPICS, HelpDialog, SUPPORT_URL } from './HelpDialog';
import { click, find, render } from './testDom';

describe('HelpDialog', () => {
  const openExternal = vi.fn();

  beforeEach(() => {
    openExternal.mockClear();
    (window as unknown as { fd: { openExternal: (url: string) => void } }).fd = { openExternal };
    // jsdom has no matchMedia or scrollIntoView, which the guide uses to jump to a topic.
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = () => undefined;
  });
  afterEach(() => {
    delete (window as { fd?: unknown }).fd;
  });

  it('has a section for every topic in its contents row', () => {
    render(<HelpDialog onClose={() => undefined} />);
    for (const t of HELP_TOPICS) expect(find(`#help-${t.id}`).querySelector('h3')).not.toBeNull();
  });

  it('opens the support page on GitHub, the only site Electron main opens', () => {
    render(<HelpDialog onClose={() => undefined} topic="support" />);
    const link = [...find('#help-support').querySelectorAll('button')].at(-1) as HTMLElement;
    click(link);
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(SUPPORT_URL);
    const url = new URL(SUPPORT_URL);
    expect([url.protocol, url.hostname]).toEqual(['https:', 'github.com']);
    expect(url.pathname.endsWith('/SUPPORT.md')).toBe(true);
  });
});
