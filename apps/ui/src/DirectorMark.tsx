/**
 * The Flight Director's mark (#257): the brand's wall of screens, small and in one neutral color
 * (no red: red is only for needs you), on its row and its tile's tab. Its words are for screen
 * readers and the tooltip.
 */
export function DirectorMark({ title }: { title: string }) {
  return (
    <span className="director-mark" title={title}>
      <svg viewBox="0 0 11 7" width="11" height="7" fill="currentColor" aria-hidden="true">
        <rect x="0" y="0" width="3" height="3" rx="0.5" />
        <rect x="4" y="0" width="3" height="3" rx="0.5" />
        <rect x="8" y="0" width="3" height="3" rx="0.5" />
        <rect x="0" y="4" width="3" height="3" rx="0.5" />
        <rect x="4" y="4" width="3" height="3" rx="0.5" />
        <rect x="8" y="4" width="3" height="3" rx="0.5" />
      </svg>
      <span className="sr-only">Director</span>
    </span>
  );
}
