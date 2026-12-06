// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Switcher } from './Switcher';
import { find, press, render } from './testDom';

describe('Switcher', () => {
  beforeEach(() => {
    // jsdom has no scrollIntoView, which keeps the picked row in view.
    Element.prototype.scrollIntoView = () => undefined;
  });

  it('opens with focus in its input, and Esc there closes it', () => {
    const onClose = vi.fn();
    render(<Switcher onPick={vi.fn()} onClose={onClose} commands={[]} />);
    const input = find('input');
    expect(document.activeElement).toBe(input);
    press(input, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes on Esc when focus is on the dialog itself, as after a click beside the input', () => {
    const onClose = vi.fn();
    render(<Switcher onPick={vi.fn()} onClose={onClose} commands={[]} />);
    const dialog = find('[role="dialog"]');
    dialog.focus();
    press(dialog, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('runs a command typed after ">", with its hotkey shown (#251)', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    const run = vi.fn();
    const onClose = vi.fn();
    const commands = [
      { id: 'a', label: 'Layout: 4 tiles', hotkey: 'Ctrl+Alt+4', run },
      { id: 'b', label: 'Settings', run: vi.fn() },
    ];
    render(<Switcher onPick={vi.fn()} onClose={onClose} commands={commands} />);
    const input = find<HTMLInputElement>('input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
      set?.call(input, '> lay');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...document.querySelectorAll('.command')].map((b) => b.textContent)).toEqual([
      'Layout: 4 tilesCtrl+Alt+4',
    ]);
    press(input, 'Enter');
    expect(onClose).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(run).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
