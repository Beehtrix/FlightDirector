// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Menu, useMenu } from './Menu';
import type { MenuItem } from './menuMath';
import { click, find, pointerDown, press, render } from './testDom';

type Id = 'open' | 'rename' | 'stop';
const GROUPS: MenuItem<Id>[][] = [
  [
    { id: 'open', label: 'Open', title: 'Open it' },
    { id: 'rename', label: 'Rename', title: 'Rename it' },
  ],
  [{ id: 'stop', label: 'Stop', title: 'Stop it' }],
];

/** A row with a "more" button and its menu, wired as the sidebar's rows are. */
function Row({ onPick }: { onPick: (id: Id) => void }) {
  const menu = useMenu();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: as a sidebar row, for right-click and the Menu key
    <div className="row" onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
      <input aria-label="Name" />
      <button
        type="button"
        className="more"
        aria-haspopup="menu"
        aria-expanded={menu.anchor !== null}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        More
      </button>
      <button type="button" className="other">
        Other
      </button>
      {menu.anchor && (
        <Menu
          anchor={menu.anchor}
          label="Actions"
          groups={GROUPS}
          onPick={onPick}
          onClose={menu.close}
        />
      )}
    </div>
  );
}

const menu = () => document.querySelector('[role="menu"]');
const focused = () => document.activeElement?.textContent;

function open(onPick: (id: Id) => void = () => {}) {
  render(<Row onPick={onPick} />);
  const more = find('.more');
  click(more);
  return more;
}

describe('Menu', () => {
  it('opens from its button with the first item focused', () => {
    render(<Row onPick={() => {}} />);
    expect(menu()).toBeNull();
    const more = find('.more');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    click(more);
    expect(menu()?.getAttribute('aria-label')).toBe('Actions');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(focused()).toBe('Open');
    // It is drawn on the page, not inside the row, so a scroll area cannot clip it.
    expect(menu()?.parentElement).toBe(document.body);
    expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual([
      'Open',
      'Rename',
      'Stop',
    ]);
  });

  it('moves with the arrow keys, Home, and End, and wraps', () => {
    open();
    const key = (k: string) => press(document.activeElement as HTMLElement, k);
    expect(key('ArrowDown')).toBe(false);
    expect(focused()).toBe('Rename');
    key('ArrowDown');
    expect(focused()).toBe('Stop');
    key('ArrowDown');
    expect(focused()).toBe('Open');
    key('ArrowUp');
    expect(focused()).toBe('Stop');
    key('Home');
    expect(focused()).toBe('Open');
    key('End');
    expect(focused()).toBe('Stop');
    // A key that moves nothing is left alone.
    expect(key('a')).toBe(true);
    expect(focused()).toBe('Stop');
  });

  it('closes on Esc and on Tab, and hands focus back to its button', () => {
    const more = open();
    expect(document.activeElement).not.toBe(more);
    expect(press(document.activeElement as HTMLElement, 'Escape')).toBe(false);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');

    click(more);
    press(document.activeElement as HTMLElement, 'Tab');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('closes on a click outside, and not on one inside', () => {
    open();
    pointerDown(find('[role="menuitem"]:last-child', find('.menu-group')));
    expect(menu()).not.toBeNull();
    pointerDown(find('.other'));
    expect(menu()).toBeNull();
  });

  it('closes once, not twice, when its own button is clicked again', () => {
    const more = open();
    // The pointer goes down on the button first: the menu leaves that to the button's click,
    // or the click would open it again.
    pointerDown(more);
    expect(menu()).not.toBeNull();
    click(more);
    expect(menu()).toBeNull();
  });

  it('picks an item on a click, closes, and hands focus back', () => {
    const onPick = vi.fn();
    const more = open(onPick);
    click(find('[role="menuitem"][title="Rename it"]'));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('rename');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('opens from the Menu key and Shift+F10 on the row, but not from a text field', () => {
    render(<Row onPick={() => {}} />);
    const other = find('.other');
    press(other, 'F10');
    expect(menu()).toBeNull();
    expect(press(other, 'F10', { shiftKey: true })).toBe(false);
    expect(menu()).not.toBeNull();
    press(document.activeElement as HTMLElement, 'Escape');
    press(other, 'ContextMenu');
    expect(menu()).not.toBeNull();
    press(document.activeElement as HTMLElement, 'Escape');
    expect(press(find('input'), 'ContextMenu')).toBe(true);
    expect(menu()).toBeNull();
  });
});
