/**
 * The Assistant's mark: one screen with a prompt on it, small and in one neutral color (no red:
 * red is only for needs you), on its pinned row and its tile's tab. Its words are for screen
 * readers and the tooltip.
 */
export function AssistantMark({ title }: { title: string }) {
  return (
    <span className="assistant-mark" title={title}>
      <svg viewBox="0 0 11 9" width="11" height="9" fill="none" aria-hidden="true">
        <rect x="0.5" y="0.5" width="10" height="8" rx="1.5" stroke="currentColor" />
        <path d="M2.8 3l1.8 1.5L2.8 6" stroke="currentColor" strokeLinecap="round" />
        <path d="M6 6h2.2" stroke="currentColor" strokeLinecap="round" />
      </svg>
      <span className="sr-only">Assistant</span>
    </span>
  );
}

export const ASSISTANT_TITLE =
  'The Assistant: an agent you can ask about everything running in FlightDirector';
