import type { MissionInfo, PermissionAnswer, PermissionCard } from '@fd/shared';
import { useState } from 'react';

/** What "Allow like this" covers for a card: the tool, and for Bash the command's program. */
export function allowLikeThis(card: Pick<PermissionCard, 'tool' | 'summary'>): string {
  if (card.tool !== 'Bash') return `every ${card.tool} call`;
  const program = card.summary.trim().split(/\s+/)[0] ?? '';
  return program ? `every ${program} command` : 'every shell command';
}

/**
 * The permissions a mission's flights are waiting on (docs/SPEC.md, Flight Director, step 4), one
 * card each: who, what, and Allow, Allow like this (for the rest of the mission), or Deny with an
 * optional reason. The flight's own tile asks too; whichever is answered first wins.
 */
export function PermissionCards({
  mission,
  onAnswer,
}: {
  mission: MissionInfo;
  onAnswer: (cardId: string, answer: PermissionAnswer) => Promise<void>;
}) {
  if (mission.permissions.length === 0) return null;
  return (
    <ul className="permission-cards" aria-label={`${mission.name}: permissions waiting on you`}>
      {mission.permissions.map((card) => (
        <PermissionItem key={card.id} card={card} onAnswer={(a) => onAnswer(card.id, a)} />
      ))}
    </ul>
  );
}

function PermissionItem({
  card,
  onAnswer,
}: {
  card: PermissionCard;
  onAnswer: (answer: PermissionAnswer) => Promise<void>;
}) {
  const [denying, setDenying] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (answer: PermissionAnswer) => {
    setBusy(true);
    setError(null);
    try {
      await onAnswer(answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const like = allowLikeThis(card);
  return (
    <li className="permission-card">
      <div className="permission-who">
        <strong>{card.member}</strong> wants to use {card.tool}
      </div>
      {card.summary && (
        <code className="permission-what" title={card.summary}>
          {card.summary}
        </code>
      )}
      {card.description && <p className="permission-why">{card.description}</p>}
      {denying ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ decision: 'deny', ...(reason.trim() ? { reason: reason.trim() } : {}) });
          }}
        >
          <input
            value={reason}
            aria-label="Why not (optional)"
            title="Told to the flight, so it knows what to do instead"
            placeholder="Why not (optional)"
            // biome-ignore lint/a11y/noAutofocus: opened on request, ready to type
            autoFocus
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDenying(false);
            }}
          />
          <button type="submit" disabled={busy} title="Refuse this call">
            Deny
          </button>
        </form>
      ) : (
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={busy}
            title="Let it make this one call"
            onClick={() => void send({ decision: 'allow' })}
          >
            Allow
          </button>
          <button
            type="button"
            disabled={busy}
            title={`Allow this, and ${like} from this mission's flights, until the mission ends. Never saved to your Claude settings.`}
            onClick={() => void send({ decision: 'allow-mission' })}
          >
            Allow like this
          </button>
          <button
            type="button"
            disabled={busy}
            title="Refuse it; you can say why"
            onClick={() => setDenying(true)}
          >
            Deny...
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </li>
  );
}
