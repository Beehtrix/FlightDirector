import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { placeTooltip, tooltipAnchor } from './tooltip';

/** How long the pointer rests on a control before its tooltip shows. */
const SHOW_DELAY_MS = 450;
/** Moving to another control within this long of a tooltip closing shows the next one at once. */
const SKIM_MS = 400;
/** Where an element's title is kept while its tooltip is in charge, so the native one stays away. */
const KEPT = 'data-fd-title';

/** The element whose tooltip applies to a target: the nearest one with a title. */
function owner(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  // An empty title is no tooltip, so it does not hide its parent's.
  const el = target.closest<HTMLElement>(`[title]:not([title=""]), [${KEPT}]`);
  return el && (el.getAttribute('title') || el.getAttribute(KEPT)) ? el : null;
}

/**
 * The app's tooltips (docs/BRAND.md palette): every `title` in the page shows as a styled tooltip
 * after a short rest, instead of the slow native one. Controls keep using plain `title`
 * attributes. Mouse hover and keyboard focus both show it; leaving, clicking, scrolling, typing,
 * or Esc hides it. An element with data-tip-side="right" gets it beside itself. Mounted once per
 * window.
 */
export function Tooltips() {
  const [tip, setTip] = useState<{
    text: string;
    el: HTMLElement;
    pointer: { x: number; y: number } | null;
  } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closedAt = 0;
    let shown = false;
    // Where the mouse rests now, or null when the tooltip came from keyboard focus.
    let pointer: { x: number; y: number } | null = null;

    // Take the title off while the pointer or focus is on the element, so the native tooltip
    // never shows over ours; put it back after, unless React has set a new one meanwhile.
    // Screen readers keep hearing it meanwhile, as the element's description.
    const claim = (el: HTMLElement) => {
      const title = el.getAttribute('title');
      if (!title) return;
      el.setAttribute(KEPT, title);
      el.removeAttribute('title');
      if (!el.hasAttribute('aria-description')) {
        el.setAttribute('aria-description', title);
        el.setAttribute(`${KEPT}-described`, '');
      }
    };
    const release = (el: HTMLElement) => {
      const kept = el.getAttribute(KEPT);
      el.removeAttribute(KEPT);
      if (el.hasAttribute(`${KEPT}-described`)) {
        el.removeAttribute('aria-description');
        el.removeAttribute(`${KEPT}-described`);
      }
      if (kept && !el.hasAttribute('title')) el.setAttribute('title', kept);
    };
    const hide = () => {
      clearTimeout(timer);
      if (shown) closedAt = Date.now();
      shown = false;
      if (current) release(current);
      current = null;
      setTip(null);
    };
    const start = (el: HTMLElement, from: 'pointer' | 'focus') => {
      if (el === current) return;
      if (from === 'focus') pointer = null;
      hide();
      current = el;
      claim(el);
      const show = () => {
        // A title React changed while the pointer rested wins over the one kept.
        const text = el.getAttribute('title') ?? el.getAttribute(KEPT);
        if (!el.isConnected || !text || current !== el) return;
        claim(el);
        shown = true;
        setTip({ text, el, pointer });
      };
      if (Date.now() - closedAt < SKIM_MS) show();
      else timer = setTimeout(show, SHOW_DELAY_MS);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pointer = { x: e.clientX, y: e.clientY };
      const el = owner(e.target);
      if (el) start(el, 'pointer');
      else if (current) hide();
    };
    // Until it shows, the tooltip follows where the mouse comes to rest.
    const onMove = (e: PointerEvent) => {
      if (!shown && e.pointerType !== 'touch') pointer = { x: e.clientX, y: e.clientY };
    };
    const onOut = (e: PointerEvent) => {
      if (current && !current.contains(e.relatedTarget as Node | null)) hide();
    };
    const onFocus = (e: FocusEvent) => {
      const el = owner(e.target);
      // Keyboard focus only: a click also focuses, and its tooltip would cover what it opened.
      if (el && el === e.target && el.matches(':focus-visible')) start(el, 'focus');
    };
    const onBlur = (e: FocusEvent) => {
      if (current && e.target === current) hide();
    };
    // Only a scroll that moves the control hides its tooltip; a terminal streaming output in
    // another tile scrolls all the time and must not cancel it.
    const onScroll = (e: Event) => {
      if (!current) return;
      const t = e.target;
      if (t instanceof Document || (t instanceof Node && t.contains(current))) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      // Any key but moving focus: typing or Esc should not have a tooltip in the way.
      if (current && e.key !== 'Tab' && e.key !== 'Shift') hide();
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('wheel', hide, { capture: true, passive: true });
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    // A control removed under a still pointer gets no pointerout: drop its tooltip anyway.
    const watch = setInterval(() => {
      if (current && !current.isConnected) hide();
    }, 400);
    return () => {
      hide();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('wheel', hide, true);
      document.removeEventListener('scroll', onScroll, true);
      clearInterval(watch);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
    };
  }, []);

  // Measure, then place: the tooltip's size is only known once it is in the page.
  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) {
      setPos(null);
      return;
    }
    const r = tip.el.getBoundingClientRect();
    const control = { left: r.left, top: r.top, width: r.width, height: r.height };
    const side = tip.el.dataset.tipSide === 'right' ? 'right' : 'below';
    setPos(
      placeTooltip(
        // Beside a control means beside all of it; below a tall one means below the pointer.
        side === 'right' ? control : tooltipAnchor(control, tip.pointer),
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        side,
      ),
    );
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={box}
      role="tooltip"
      className={`fd-tooltip ${pos ? 'placed' : ''} ${pos?.above ? 'above' : ''}`}
      style={pos ? { left: pos.left, top: pos.top } : undefined}
    >
      {tip.text}
    </div>
  );
}
