import { quickActions } from '@fd/shared';
import { useBoard } from './store';

/**
 * The Assistant's quick actions (docs/SPEC.md, Assistant): saved prompts in a strip above its
 * terminal. A click types the prompt to the Assistant; one that ends with "..." is left for the
 * user to finish. Edited in Settings, Assistant.
 */
export function QuickActions() {
  const actions = useBoard((s) => s.settings.assistant);
  const shown = quickActions({ ...(actions ? { assistant: actions } : {}) });
  if (shown.length === 0) return null;
  return (
    <div className="quick-actions" role="toolbar" aria-label="Quick actions for the Assistant">
      {shown.map((action) => (
        <button
          key={action.id ?? `own:${action.name}`}
          type="button"
          title={action.prompt}
          onClick={() => useBoard.getState().runQuickAction(action)}
        >
          {action.name}
        </button>
      ))}
    </div>
  );
}
