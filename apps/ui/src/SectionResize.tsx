import type { SectionKey } from '@fd/shared';
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useContext,
  useRef,
  useState,
} from 'react';
import { SECTION_MIN, sectionHeight } from './layout';
import { useBoard } from './store';

/**
 * Saves a section's height, or forgets it (null) so the section takes its own height again. The
 * board provides it; without one (a test, a pop-out) a drag still sizes the section until reload.
 */
export const SaveSectionSizeContext = createContext<(key: SectionKey, size: number | null) => void>(
  () => {},
);

/**
 * A section whose height the user sets by dragging the divider under it (docs/SPEC.md, Layouts):
 * the height that shows now (null: its own), a ref for the element it sizes, and the divider's
 * props. The height is kept in layouts.json with the other sizes.
 */
export function useSectionSize<T extends HTMLElement>(
  section: SectionKey,
  /** For the board itself, which provides the context and so is not inside it. */
  saveWith?: (key: SectionKey, size: number | null) => void,
) {
  const saved = useBoard((s) => s.layouts.sectionSizes?.[section] ?? null);
  const fromContext = useContext(SaveSectionSizeContext);
  const save = saveWith ?? fromContext;
  const [drag, setDrag] = useState<number | null>(null);
  const target = useRef<T>(null);
  const size = drag ?? saved;
  return {
    size,
    target,
    divider: {
      size,
      dragging: drag !== null,
      target: target as RefObject<HTMLElement | null>,
      onDrag: setDrag,
      onChange: (next: number | null) => save(section, next),
    },
  };
}

/**
 * The divider under a section: drag it to set the section's height, double-click to give the
 * section its own height back. With focus, Up and Down move it (Shift for bigger steps) and
 * Delete resets it.
 */
export function SectionResize({
  label,
  size,
  dragging,
  target,
  onDrag,
  onChange,
  min = SECTION_MIN,
}: {
  /** The shortest it may be dragged to, for a section that holds more than a list. */
  min?: number;
  /** What it sizes, for screen readers and the tooltip: "Recent and history height". */
  label: string;
  size: number | null;
  dragging: boolean;
  target: RefObject<HTMLElement | null>;
  onDrag: (size: number | null) => void;
  onChange: (size: number | null) => void;
}) {
  const shown = () => size ?? Math.round(target.current?.getBoundingClientRect().height ?? 0);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const startSize = shown();
    let next: number | null = null;
    const move = (ev: PointerEvent) => {
      // A click that does not move is not a resize: it leaves the section as it was.
      if (next === null && Math.abs(ev.clientY - startY) < 2) return;
      next = sectionHeight(startSize + (ev.clientY - startY), window.innerHeight, min);
      onDrag(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      onDrag(null);
      if (next !== null) onChange(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter has no native element; an hr cannot take focus or keys
    <div
      className={`section-resize${dragging ? ' dragging' : ''}${size !== null ? ' sized' : ''}`}
      title="Drag to resize. Double-click to reset."
      onPointerDown={startResize}
      onDoubleClick={() => onChange(null)}
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={min}
      aria-valuenow={shown()}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          onChange(null);
          return;
        }
        const step = e.shiftKey ? 80 : 20;
        const move = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : null;
        if (move === null) return;
        e.preventDefault();
        onChange(sectionHeight(shown() + move, window.innerHeight, min));
      }}
    />
  );
}

/**
 * A block with the divider under it: its children scroll inside the height the user gave it.
 * Until they give one it is as tall as its children (or as `className` caps it).
 */
export function Resizable({
  section,
  label,
  className,
  children,
}: {
  section: SectionKey;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const { size, target, divider } = useSectionSize<HTMLDivElement>(section);
  const style: CSSProperties | undefined = size === null ? undefined : { height: size };
  return (
    <>
      <div
        ref={target}
        className={`resizable${size !== null ? ' sized' : ''}${className ? ` ${className}` : ''}`}
        style={style}
      >
        {children}
      </div>
      <SectionResize label={label} {...divider} />
    </>
  );
}
