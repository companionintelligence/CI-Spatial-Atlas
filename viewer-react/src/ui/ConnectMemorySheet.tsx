import { useState, type FormEvent } from 'react';

import { memoryConnectHref } from './memoryConnectHref.js';
import { clearMemoryToken } from '../memory/auth.js';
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

    const next = memoryConnectHref(window.location.href, address);

    if (!next) {
      setError('Enter a Memory address without account details, query text, or a fragment.');
      return;
    }

    rememberMemoryUrl(address);
    window.location.assign(next);
  };

  const forget = () => {
    if (!forgetMemoryUrl()) {
      setError('This browser could not forget the saved address. Check site storage settings.');
      return;
    }
    const next = new URL(window.location.href);
    const currentMemory = memoryAddress(next.searchParams.get('memory'));
    if (!currentMemory || currentMemory === savedAddress) {
      clearMemoryToken();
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
          Enter the address of your Companion Memory. Your memories load in this tab, and you sign
          in to that account here. Atlas remembers the address on this device for the next launch.
        </span>
        <label>
          Companion Memory address
          <input
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://memory.example.com"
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
