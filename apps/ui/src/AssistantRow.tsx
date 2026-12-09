import {
  ASSISTANT_NAME,
  type AssistantAsk,
  type FlightInfo,
  type PermissionAnswer,
  type PermissionCard,
} from '@fd/shared';
import { AssistantAsks } from './AssistantAsks';
import { ASSISTANT_TITLE, AssistantMark } from './AssistantMark';
import type { AssistantRowState } from './assistant';
import { PermissionCards } from './PermissionCards';
import { rowDetail, rowStatus } from './rowText';
import { StatusDot } from './StatusDot';
import { useNow } from './time';

/** Shown on its row while its level is Full, in the board's amber: a caution, not "needs you". */
function FullMark() {
  return (
    <span
      className="assistant-full-mark"
      title="Full: the Assistant acts as you, without asking. Turn it off in Settings, Assistant."
    >
      Full
    </span>
  );
}

/**
 * The Assistant's row, pinned above the flight list (docs/SPEC.md, Assistant). While it runs,
 * the row shows its tile on a click and offers Stop; once it has exited, or before it has
 * started, it offers Start Assistant; and when it has not started because Claude Code is signed
 * out, the sign-in. Its own permission cards sit under it. Nothing while the Assistant is off.
 */
export function AssistantRow({
  state,
  flight,
  cards,
  asks,
  onAnswerAsk,
  full,
  shown,
  hotkey,
  onShow,
  onStart,
  onStop,
  onPopOut,
  onSignIn,
  onAnswer,
}: {
  state: AssistantRowState;
  flight: FlightInfo | null;
  /** The permission cards its own flight waits on. */
  cards: readonly PermissionCard[];
  /** What it is asking the user to allow; while any waits, it shows as needing you. */
  asks: readonly AssistantAsk[];
  onAnswerAsk: (askId: string, allow: boolean) => Promise<void>;
  /** Its level is Full: it acts as the user, and its row always says so. */
  full: boolean;
  /** Its tile is the one in front. */
  shown: boolean;
  /** The key that goes to it, for the tooltip. */
  hotkey: string;
  onShow: () => void;
  onStart: () => void;
  onStop: () => void;
  /** Open its tile in its own window; absent when it is in one already. */
  onPopOut?: (() => void) | undefined;
  onSignIn: () => void;
  onAnswer: (cardId: string, answer: PermissionAnswer) => Promise<void>;
}) {
  const now = useNow(30_000);
  if (state === 'off') return null;
  const running = state === 'running' && flight !== null;
  const detail = running ? rowDetail(flight) : null;
  return (
    <section className="assistant-row" aria-label={ASSISTANT_NAME} data-assistant-protected>
      <div className="assistant-line">
        {running ? (
          <button
            type="button"
            className={`assistant-open${shown ? ' shown' : ''}`}
            title={`Show the Assistant's tile and talk to it (${hotkey})`}
            aria-current={shown ? 'true' : undefined}
            onClick={onShow}
          >
            <span className="row-top">
              <StatusDot status={asks.length > 0 ? 'needs-you' : flight.status} />
              <AssistantMark title={ASSISTANT_TITLE} />
              <span className="name">{ASSISTANT_NAME}</span>
              {full && <FullMark />}
            </span>
            {/* Under its name: beside the buttons the row has no room for it. */}
            <span className="detail">
              <span className="status-text">
                {asks.length > 0 ? 'asks you' : rowStatus(flight, now)}
              </span>
              {detail && ` · ${detail}`}
            </span>
          </button>
        ) : (
          <span className="assistant-idle">
            <span className="row-top">
              <AssistantMark title={ASSISTANT_TITLE} />
              <span className="name">{ASSISTANT_NAME}</span>
              {full && <FullMark />}
            </span>
            {/* Under its name: the row is too narrow for both beside the button. */}
            <span className="detail">
              {state === 'signedOut'
                ? 'Sign in to Claude Code to start it'
                : state === 'stopped'
                  ? 'Stopped'
                  : 'Not started'}
            </span>
          </span>
        )}
        {running && onPopOut && (
          <button
            type="button"
            className="assistant-action"
            aria-label="Pop out the Assistant"
            title="Open the Assistant in its own window"
            onClick={onPopOut}
          >
            Pop out
          </button>
        )}
        {running ? (
          <button
            type="button"
            className="assistant-action"
            title="Stop the Assistant. Start Assistant brings it back with its conversation."
            onClick={onStop}
          >
            Stop
          </button>
        ) : state === 'signedOut' ? (
          <button
            type="button"
            className="assistant-action"
            title="Sign in to Claude Code in a tile running its own sign-in (claude auth login)"
            onClick={onSignIn}
          >
            Sign in
          </button>
        ) : (
          <button
            type="button"
            className="assistant-action"
            title="Start the Assistant again, with its last conversation when it has one"
            onClick={onStart}
          >
            Start Assistant
          </button>
        )}
      </div>
      <AssistantAsks asks={asks} onAnswer={onAnswerAsk} />
      <PermissionCards name={ASSISTANT_NAME} cards={cards} onAnswer={onAnswer} onShow={onShow} />
    </section>
  );
}
