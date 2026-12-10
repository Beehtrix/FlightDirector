import { QuickActionStrip, RepeatLine } from './QuickActionStrip';
import { useBoard } from './store';

/**
 * The Assistant's quick actions above its terminal (docs/SPEC.md, Assistant): one menu per group,
 * Repeat..., and what repeats. A pick types the prompt to the Assistant; one that ends with "..."
 * is left for the user to finish. Edited in Settings, Assistant.
 */
export function QuickActions() {
  return (
    <div className="quick-actions-bar">
      <QuickActionStrip onRun={(action) => useBoard.getState().runQuickAction(action)} />
      <RepeatLine />
    </div>
  );
}
