import { describe, expect, it } from 'vitest';
import { menuMove, menuPosition } from './menuMath';

describe('menuMove', () => {
  it('moves with the arrows and wraps at both ends', () => {
    expect(menuMove(3, 0, 'ArrowDown')).toBe(1);
    expect(menuMove(3, 2, 'ArrowDown')).toBe(0);
    expect(menuMove(3, 1, 'ArrowUp')).toBe(0);
    expect(menuMove(3, 0, 'ArrowUp')).toBe(2);
  });

  it('starts from an end when nothing in the menu has focus', () => {
    expect(menuMove(3, -1, 'ArrowDown')).toBe(0);
    expect(menuMove(3, -1, 'ArrowUp')).toBe(2);
  });

  it('jumps with Home and End, and leaves other keys alone', () => {
    expect(menuMove(4, 2, 'Home')).toBe(0);
    expect(menuMove(4, 0, 'End')).toBe(3);
    expect(menuMove(4, 0, 'Enter')).toBeNull();
    expect(menuMove(0, 0, 'ArrowDown')).toBeNull();
  });
});

describe('menuPosition', () => {
  const size = { width: 180, height: 200 };
  const viewport = { width: 1000, height: 600 };

  it('opens at its anchor when it fits', () => {
    expect(menuPosition({ x: 40, y: 100 }, size, viewport)).toEqual({ left: 40, top: 100 });
  });

  it('moves left to stay in the window', () => {
    expect(menuPosition({ x: 990, y: 100 }, size, viewport).left).toBe(816);
    expect(menuPosition({ x: -20, y: 100 }, size, viewport).left).toBe(4);
  });

  it('opens above its anchor when there is no room below, never past the top', () => {
    expect(menuPosition({ x: 40, y: 500 }, size, viewport).top).toBe(300);
    expect(menuPosition({ x: 40, y: 150 }, size, { width: 1000, height: 300 }).top).toBe(4);
  });
});
