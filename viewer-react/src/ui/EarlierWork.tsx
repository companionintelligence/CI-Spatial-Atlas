import { useState } from 'react';
import type { MemorySource } from '../memory/client.js';
import { isInstalledApp } from '../native/bridge.js';
import { earlierWork, inWords, leaveEarlierWork, takeEarlierWork } from '../story/ownWork.js';
import { MemoryDialog } from './MemoryDialog.js';

/**
 * Asks once whose the drawings, scenes, layers and scrapbook are that version 1.0.0 and earlier kept for this Memory.
 * Whoever closes it without an answer is asked again at the next start.
 */
export function EarlierWork({ memory }: { memory: MemorySource }) {
  const [work, setWork] = useState(() => earlierWork(memory));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!work) return null;

  const take = async () => {
    setBusy(true);
    setError('');
    if (await takeEarlierWork(memory)) return window.location.reload();
    setError('There is not enough room for that here. What did not fit stays where it was.');
    setBusy(false);
  };
  const leave = () => {
    leaveEarlierWork(memory);
    setWork(null);
  };

  return (
    <MemoryDialog title="Is this your work?" busy={busy} onClose={() => setWork(null)}>
      <div className="mc-flow">
        <p>{isInstalledApp() ? 'This device' : 'This browser'} has {inWords(work)} for this Memory from an earlier version
          of Atlas, which didn’t note whose work that is.</p>
        {error && <p role="alert">{error}</p>}
        <button className="mc-primary" type="button" disabled={busy} onClick={() => void take()}>Yes, it’s mine</button>
        <button className="mc-secondary" type="button" disabled={busy} onClick={leave}>No</button>
        <p className="mc-muted">If it isn’t yours, it stays here out of sight, and Atlas asks the next account that
          connects. It asks you again too, once you have disconnected.</p>
      </div>
    </MemoryDialog>
  );
}
