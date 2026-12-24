import { useState } from 'react';

import { memoryConnectAvailable } from '../memory/available.js';
import { isInstalledApp, isNativeShell } from '../native/bridge.js';
import { deleteDeviceData, startAfresh } from '../story/deviceData.js';
import type { StillListed } from '../story/disconnectMemory.js';
import { StillListedDialog } from './DisconnectMemory.js';
import { MemoryDialog } from './MemoryDialog.js';
import { TrashIcon } from './icons.js';

/** Delete everything Atlas keeps on this device: a button that asks first. */
export function ClearDeviceData() {
  const [step, setStep] = useState<'closed' | 'asking' | 'deleting'>('closed');
  const [error, setError] = useState('');
  const [left, setLeft] = useState<StillListed | null>(null);
  const connects = memoryConnectAvailable();

  const remove = async () => {
    setStep('deleting');
    setError('');
    try {
      const still = await deleteDeviceData();
      if (!still) return startAfresh();
      setLeft(still);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Atlas could not delete everything. Try again.');
    }
    setStep('asking');
  };

  // After a failure most of it is gone, and the open page would save its own copy again.
  const close = () => (error ? startAfresh() : setStep('closed'));

  return (
    <>
      <button className="mc-alternative" type="button" onClick={() => setStep('asking')}>
        Delete everything {isInstalledApp() ? 'on this device' : 'in this browser'}
      </button>
      {step !== 'closed' && !left && (
        <MemoryDialog title="Delete everything?" icon={<TrashIcon aria-hidden="true"/>} busy={step === 'deleting'} onClose={close}>
          <div className="mc-flow">
            <p>
              This deletes what Atlas keeps here: your own map with its files, drawings and scenes, scrapbook drafts,
              the saved view{connects ? ', your settings and your sign-in' : ' and your settings'}.
              {isNativeShell() && ' The copies the app made of them go too.'} It can’t be undone.
            </p>
            {connects && <p className="mc-muted">What you saved to a Companion Memory stays there.</p>}
            {error && <p role="alert">{error}</p>}
            <div className="mc-row">
              <button className="mc-secondary mc-danger" type="button" disabled={step === 'deleting'} onClick={() => void remove()}>
                {step === 'deleting' ? 'Deleting…' : 'Delete everything'}
              </button>
              <button className="mc-secondary" type="button" disabled={step === 'deleting'} onClick={close}>
                {error ? 'Close' : 'Cancel'}
              </button>
            </div>
          </div>
        </MemoryDialog>
      )}
      {left && <StillListedDialog title="Deleted here" left={left} onDone={startAfresh}/>}
    </>
  );
}
