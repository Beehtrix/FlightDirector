import type { ToolName } from '@fd/shared';

/** One line of the empty board's preflight note. */
export interface PreflightNote {
  tool: ToolName;
  text: string;
}

const NOTES: Record<ToolName, string> = {
  claude: 'Claude Code (claude) was not found on PATH. Flights cannot start without it.',
  git: 'Git was not found on PATH. The Git view, launches in worktrees, and missions need it. Git for Windows brings it.',
  curl: 'curl was not found. Claude uses it to report that a session started, so without it a flight shows starting until its first prompt, and a first prompt from a launch is not typed for you: use Send first prompt on the flight. Git for Windows brings it.',
  gh: 'Optional: the GitHub CLI (gh) was not found on PATH. Only pull request info in the Git view needs it.',
};

/** What to say for each missing program, in the order the daemon lists them. */
export function preflightNotes(missing: readonly ToolName[]): PreflightNote[] {
  return missing.map((tool) => ({ tool, text: NOTES[tool] }));
}

/** Shown under the notes: the daemon looks once, when it starts. */
export const PREFLIGHT_RESTART =
  'FlightDirector looks for these once, when it starts: quit it and start it again after installing one.';
