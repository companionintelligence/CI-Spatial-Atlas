import { useState, type FormEvent } from 'react';

import { memoryAddressFromInput, memoryConnectHref } from './memoryConnectHref.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { clearMemoryTokenForUrl } from '../memory/auth.js';
import { forgetMemoryUrl, memoryAddress, rememberMemoryUrl, rememberedMemoryUrl } from '../story/rememberedMemory.js';

/**
 * Connect this viewer to a Companion Memory. The address is where the memories live. Signing
 * in to that account happens next, in this tab, when the server asks for it.
 */
export function ConnectMemorySheet({ onClose }: { onClose: () => void }) {
  const savedAddress = rememberedMemoryUrl();
  const [address, setAddress] = useState(
    () => new URL(window.location.href).searchParams.get('memory') ?? savedAddress ?? '',
  );
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const normalized = memoryAddressFromInput(window.location.href, address);
    const next = normalized ? memoryConnectHref(window.location.href, normalized) : null;

    if (!normalized || !next) {
      setError('Enter an HTTPS Memory page or API address without account details.');
      return;
    }

    rememberMemoryUrl(normalized);
    window.location.assign(next);
  };

  const forget = () => {
    if (!forgetMemoryUrl()) {
      setError('This browser could not forget the saved address. Check site storage settings.');
      return;
    }
    const next = new URL(window.location.href);
    const currentMemory = memoryAddress(next.searchParams.get('memory'));
    if (savedAddress) clearMemoryTokenForUrl(savedAddress);
    if (!currentMemory || currentMemory === savedAddress) {
      next.searchParams.delete('memory');
      next.searchParams.delete('token');
      next.searchParams.delete('apiKey');
    }
    window.location.assign(next.href);
  };

  return (
    <div className="atlas-connect" role="dialog" aria-modal="true" aria-labelledby="atlas-connect-title">
      <form className="atlas-auth-form atlas-connect-card" onSubmit={submit}>
        <strong id="atlas-connect-title">Connect your memories</strong>
        <span className="atlas-connect-lede">
          Approve one Companion Memory through Portal to see its located history. You can also
          enter its address directly; Atlas remembers that address on this device.
        </span>
        <HistoryGrantConnect />
        <span className="atlas-auth-note">Or connect directly to a Memory address:</span>
        <label>
          Companion Memory address
          <input
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://memory.example.com/memory?view=list"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              setError(null);
            }}
            required
          />
        </label>
        {error && <span className="atlas-auth-error" role="alert">{error}</span>}
        <div className="atlas-auth-actions">
          <button className="atlas-btn primary" type="submit">
            Connect
          </button>
          <button className="atlas-btn ghost" type="button" onClick={onClose}>
            Not now
          </button>
        </div>
        {savedAddress && (
          <button className="atlas-btn ghost" type="button" onClick={forget}>
            Forget saved address
          </button>
        )}
      </form>
    </div>
  );
}
