/**
 * What follows the pointer while a flight's row is dragged (#208): a compact chip with the row's
 * status dot and name, in place of the browser's picture of the whole row. The chip is drawn off
 * screen for the browser to copy, then removed.
 */
export function setFlightDragImage(transfer: DataTransfer, name: Element | null): void {
  if (!name || typeof transfer.setDragImage !== 'function') return;
  const chip = document.createElement('div');
  chip.className = 'drag-chip';
  chip.append(name.cloneNode(true));
  document.body.append(chip);
  transfer.setDragImage(chip, 10, 12);
  setTimeout(() => chip.remove(), 0);
}
