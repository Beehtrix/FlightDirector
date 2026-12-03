// Helpers for component tests (`*.dom.test.tsx`, which opt in to jsdom with a
// `// @vitest-environment jsdom` first line). They render with React's own `act`, so the tests
// need no library beyond jsdom.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLElement }[] = [];

/** Render into a new element on the page; effects have run when it returns. */
export function render(ui: ReactElement): {
  host: HTMLElement;
  rerender: (next: ReactElement) => void;
} {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => root.render(ui));
  return { host, rerender: (next) => act(() => root.render(next)) };
}

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

/** The one element that matches, or a failure that says what was looked for. */
export function find<E extends Element = HTMLElement>(selector: string, within?: ParentNode): E {
  const all = (within ?? document).querySelectorAll<E>(selector);
  const [el] = all;
  if (!el || all.length !== 1) throw new Error(`${all.length} elements match ${selector}`);
  return el;
}

/** A click as a user makes it: the element takes focus first, as a button does in a browser. */
export function click(el: HTMLElement): void {
  act(() => {
    el.focus();
    el.click();
  });
}

/** A key press on an element (it bubbles, as in a browser). Returns false if it was handled. */
export function press(target: EventTarget, key: string, init: KeyboardEventInit = {}): boolean {
  let unhandled = true;
  act(() => {
    unhandled = target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
  return unhandled;
}

/** A pointer going down on an element, which is what closes a menu from outside. */
export function pointerDown(target: EventTarget): void {
  act(() => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  });
}
