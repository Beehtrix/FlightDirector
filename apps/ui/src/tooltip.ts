// Where a tooltip goes, kept pure so it can be tested: below its control when it fits, otherwise
// above, and always inside the window.

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Space kept between the tooltip and its control, and between the tooltip and the window edge. */
export const TIP_GAP = 6;

/** Controls taller than this (a text box, a whole field) get their tooltip at the pointer. */
const TALL = 44;
/** Roughly the mouse cursor's height, so a tooltip at the pointer sits just under it. */
const CURSOR = 18;

/**
 * What a tooltip is placed against: the control itself, or for a tall control under the mouse,
 * the pointer, so the tooltip does not cover the fields below it.
 */
export function tooltipAnchor(control: Box, pointer: { x: number; y: number } | null): Box {
  if (!pointer || control.height <= TALL) return control;
  return { left: pointer.x, top: pointer.y, width: 0, height: CURSOR };
}

/**
 * The tooltip's top-left corner for a control at `anchor`, centered on it: below when there is
 * room, above when there is more room there, and moved in to stay inside the window.
 */
export function placeTooltip(
  anchor: Box,
  tip: { width: number; height: number },
  view: { width: number; height: number },
  /** 'right' puts it beside the control (a sidebar row), when there is room there. */
  side: 'below' | 'right' = 'below',
): { left: number; top: number; above: boolean } {
  const besideLeft = anchor.left + anchor.width + TIP_GAP;
  if (side === 'right' && besideLeft + tip.width <= view.width - TIP_GAP) {
    const top = Math.min(anchor.top, view.height - TIP_GAP - tip.height);
    return { left: Math.round(besideLeft), top: Math.round(Math.max(TIP_GAP, top)), above: false };
  }
  const below = anchor.top + anchor.height + TIP_GAP;
  const roomBelow = view.height - below - TIP_GAP;
  const roomAbove = anchor.top - TIP_GAP * 2;
  const above = tip.height > roomBelow && roomAbove > roomBelow;
  const top = above ? anchor.top - TIP_GAP - tip.height : below;
  const centered = anchor.left + anchor.width / 2 - tip.width / 2;
  const maxLeft = view.width - TIP_GAP - tip.width;
  return {
    left: Math.round(Math.max(TIP_GAP, Math.min(centered, maxLeft))),
    top: Math.round(Math.max(TIP_GAP, top)),
    above,
  };
}
