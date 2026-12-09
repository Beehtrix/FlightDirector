import { type CSSProperties, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { scrollEdges } from './layout';

/**
 * A part of the sidebar that scrolls, between its fixed head and foot, with a thin shadow at an
 * edge while there is more past it. `className` says which part (its sections, or its flights).
 */
export function SidebarScroll({
  children,
  className,
  style,
  outerRef,
}: {
  children: ReactNode;
  className?: string;
  /** A height the user dragged this part to (SectionResize), and the element it measures. */
  style?: CSSProperties | undefined;
  outerRef?: Ref<HTMLDivElement>;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => {
      const next = scrollEdges(el.scrollTop, el.clientHeight, el.scrollHeight);
      setEdges((prev) => (prev.above === next.above && prev.below === next.below ? prev : next));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    // The window's height and the list's length both change what is past the edges.
    const sizes = new ResizeObserver(update);
    sizes.observe(el);
    if (body.current) sizes.observe(body.current);
    return () => {
      el.removeEventListener('scroll', update);
      sizes.disconnect();
    };
  }, []);

  return (
    <div
      ref={outerRef}
      style={style}
      className={`sidebar-middle${className ? ` ${className}` : ''}${edges.above ? ' more-above' : ''}${edges.below ? ' more-below' : ''}`}
    >
      <div className="sidebar-scroll" ref={scroller}>
        <div className="sidebar-scroll-body" ref={body}>
          {children}
        </div>
      </div>
    </div>
  );
}
