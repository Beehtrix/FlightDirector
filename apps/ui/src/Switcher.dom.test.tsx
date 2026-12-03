// @vitest-environment jsdom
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
    render(<Switcher onPick={vi.fn()} onClose={onClose} />);
    const input = find('input');
    expect(document.activeElement).toBe(input);
    press(input, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes on Esc when focus is on the dialog itself, as after a click beside the input', () => {
    const onClose = vi.fn();
    render(<Switcher onPick={vi.fn()} onClose={onClose} />);
    const dialog = find('[role="dialog"]');
    dialog.focus();
    press(dialog, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
