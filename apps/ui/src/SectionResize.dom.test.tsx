// @vitest-environment jsdom
import type { SectionKey } from '@fd/shared';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Resizable, SaveSectionSizeContext } from './SectionResize';
import { useBoard } from './store';
import { find, press, render } from './testDom';

const layouts = useBoard.getState().layouts;

function show(save = vi.fn<(key: SectionKey, size: number | null) => void>()) {
  const view = render(
    <SaveSectionSizeContext.Provider value={save}>
      <Resizable section="gitChanges" label="Height of Changes">
        <p>files</p>
      </Resizable>
    </SaveSectionSizeContext.Provider>,
  );
  return {
    ...view,
    save,
    block: () => find('.resizable'),
    divider: () => find('[role=separator]'),
  };
}

describe('Resizable', () => {
  beforeEach(() => {
    useBoard.setState({ layouts });
  });

  it('takes its own height until the user gives it one', () => {
    const { block, divider } = show();
    expect(block().style.height).toBe('');
    expect(block().className).not.toContain('sized');
    expect(divider().getAttribute('aria-label')).toBe('Height of Changes');
  });

  it('shows the height layouts.json holds for it, and only its own', () => {
    useBoard.setState({ layouts: { ...layouts, sectionSizes: { gitCommits: 300 } } });
    expect(show().block().style.height).toBe('');
    act(() => {
      useBoard.setState({ layouts: { ...layouts, sectionSizes: { gitChanges: 180 } } });
    });
    expect(find('.resizable.sized').style.height).toBe('180px');
  });

  it('moves with the arrow keys from the height it has, never under the minimum', () => {
    useBoard.setState({ layouts: { ...layouts, sectionSizes: { gitChanges: 100 } } });
    const { divider, save } = show();
    expect(press(divider(), 'ArrowDown')).toBe(false);
    expect(save).toHaveBeenLastCalledWith('gitChanges', 120);
    press(divider(), 'ArrowUp', { shiftKey: true });
    expect(save).toHaveBeenLastCalledWith('gitChanges', 48);
    // Another key is not its to take.
    expect(press(divider(), 'a')).toBe(true);
  });

  it('gives the section its own height back on a double-click or Delete', () => {
    useBoard.setState({ layouts: { ...layouts, sectionSizes: { gitChanges: 100 } } });
    const { divider, save } = show();
    act(() => {
      divider().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(save).toHaveBeenLastCalledWith('gitChanges', null);
    save.mockClear();
    press(divider(), 'Delete');
    expect(save).toHaveBeenLastCalledWith('gitChanges', null);
  });

  it('follows a drag and saves where it ends; a click that does not move saves nothing', () => {
    useBoard.setState({ layouts: { ...layouts, sectionSizes: { gitChanges: 100 } } });
    const { block, divider, save } = show();
    const pointer = (type: string, clientY: number, on: EventTarget = window) =>
      act(() => {
        on.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY, button: 0 }));
      });
    pointer('pointerdown', 200, divider());
    pointer('pointerup', 200);
    expect(save).not.toHaveBeenCalled();
    pointer('pointerdown', 200, divider());
    pointer('pointermove', 260);
    expect(block().style.height).toBe('160px');
    pointer('pointerup', 260);
    expect(save).toHaveBeenCalledExactlyOnceWith('gitChanges', 160);
    // The drag is over: the height is the saved one again.
    expect(block().style.height).toBe('100px');
  });
});
