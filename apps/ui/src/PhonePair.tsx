import { errorText } from '@fd/shared';
import { useState } from 'react';
import { guessPhoneName, pairingCode, pairPhone } from './phone';

/**
 * What a phone that is not paired sees (docs/SPEC.md, Phone access): with the code from the QR in
 * its address, a name for the phone and Pair, which waits for the user to confirm it at the PC;
 * without one, where to get it. `removed` says this phone was paired before and no longer is.
 */
export function PhonePair({ removed = false }: { removed?: boolean }) {
  const code = pairingCode(window.location.hash);
  const [name, setName] = useState(() => guessPhoneName(window.navigator.userAgent));
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pair = async () => {
    if (!code || waiting || name.trim() === '') return;
    setWaiting(true);
    setError(null);
    try {
      await pairPhone(code, name.trim());
      // The code is spent: take it out of the address, then load the board.
      window.history.replaceState(null, '', window.location.pathname);
      window.location.reload();
    } catch (err) {
      setError(errorText(err));
      setWaiting(false);
    }
  };

  return (
    <main className="phone-pair">
      <h1 className="wordmark">FLIGHT DIRECTOR</h1>
      {removed && (
        <p className="phone-pair-note">
          This phone is no longer paired. It was removed at the PC, or phone access was reset.
        </p>
      )}
      {code ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void pair();
          }}
        >
          <label>
            <span>Name for this phone</span>
            <input
              value={name}
              maxLength={40}
              disabled={waiting}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button type="submit" className="primary" disabled={waiting || name.trim() === ''}>
            {waiting ? 'Waiting for your PC...' : 'Pair this phone'}
          </button>
          {waiting && (
            <p className="phone-pair-note">
              On your PC, FlightDirector now shows this phone's name and tailnet login. Press Allow
              there to finish.
            </p>
          )}
        </form>
      ) : (
        <p className="phone-pair-note">
          To pair this phone, open Settings, Phone in FlightDirector on your PC, press Pair a phone,
          and scan the code it shows.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </main>
  );
}
