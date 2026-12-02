import { describe, expect, it } from 'vitest';
import { placeTooltip, TIP_GAP, tooltipAnchor } from './tooltip';

const view = { width: 1000, height: 800 };
const tip = { width: 200, height: 40 };

describe('tooltipAnchor', () => {
  it('uses the control, or the pointer for a tall control under the mouse', () => {
    const button = { left: 10, top: 10, width: 80, height: 24 };
    const field = { left: 10, top: 10, width: 600, height: 120 };
    expect(tooltipAnchor(button, { x: 30, y: 20 })).toBe(button);
    expect(tooltipAnchor(field, null)).toBe(field);
    expect(tooltipAnchor(field, { x: 300, y: 60 })).toEqual({
      left: 300,
      top: 60,
      width: 0,
      height: 18,
    });
  });
});

describe('placeTooltip', () => {
  it('centers the tooltip below its control', () => {
    const anchor = { left: 400, top: 100, width: 100, height: 20 };
    expect(placeTooltip(anchor, tip, view)).toEqual({
      left: 350,
      top: 120 + TIP_GAP,
      above: false,
    });
  });

  it('goes above a control near the bottom of the window', () => {
    const anchor = { left: 400, top: 770, width: 100, height: 20 };
    expect(placeTooltip(anchor, tip, view)).toEqual({
      left: 350,
      top: 770 - TIP_GAP - 40,
      above: true,
    });
  });

  it('stays inside the window at either edge', () => {
    expect(placeTooltip({ left: 0, top: 10, width: 20, height: 20 }, tip, view).left).toBe(TIP_GAP);
    expect(placeTooltip({ left: 990, top: 10, width: 10, height: 20 }, tip, view).left).toBe(
      1000 - TIP_GAP - 200,
    );
  });

  it('goes beside a control when asked and there is room, else below', () => {
    const row = { left: 0, top: 300, width: 230, height: 40 };
    expect(placeTooltip(row, tip, view, 'right')).toEqual({
      left: 230 + TIP_GAP,
      top: 300,
      above: false,
    });
    const wide = { left: 0, top: 300, width: 900, height: 40 };
    expect(placeTooltip(wide, tip, view, 'right').top).toBe(340 + TIP_GAP);
  });

  it('stays below when neither side has room but below has more', () => {
    const tall = { width: 200, height: 900 };
    const r = placeTooltip({ left: 400, top: 100, width: 100, height: 20 }, tall, view);
    expect(r.above).toBe(false);
  });
});
