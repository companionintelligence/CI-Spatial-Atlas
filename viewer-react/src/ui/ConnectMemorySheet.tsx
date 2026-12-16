import { useEffect, useRef, useState, type FormEvent } from 'react';

import { memoryAddressFromInput, memoryConnectHref } from './memoryConnectHref.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { clearMemoryTokenForUrl } from '../memory/auth.js';
import { forgetMemoryUrl, memoryAddress, rememberMemoryUrl, rememberedMemoryUrl } from '../story/rememberedMemory.js';

/**
 * Connect this viewer to a Companion Memory. The address is where the memories live. Signing
 * in to that account happens next, in this tab, when the server asks for it.
 */
export function ConnectMemorySheet({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const savedAddress = rememberedMemoryUrl();
  const [address, setAddress] = useState(
    () => new URL(window.location.href).searchParams.get('memory') ?? savedAddress ?? '',
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), summary, a[href]'))
          .filter((element) => element.getClientRects().length > 0);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!dialogRef.current.contains(document.activeElement) && first && last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first && last) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last && first) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);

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
    <div className="atlas-connect-scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="atlas-connect-card" role="dialog" aria-modal="true" aria-labelledby="atlas-connect-title">
        <div className="atlas-connect-head">
          <div>
            <h2 id="atlas-connect-title">Bring in your history</h2>
            <p className="atlas-connect-lede">Choose a Companion Memory to place your moments on the globe.</p>
          </div>
          <button ref={closeRef} type="button" className="atlas-connect-close" aria-label="Close connection" onClick={onClose}>×</button>
        </div>
        <HistoryGrantConnect />
        <details className="atlas-direct-connect" open={address ? true : undefined}>
          <summary>Use a Memory address instead</summary>
          <form className="atlas-auth-form" onSubmit={submit}>
            <p className="atlas-auth-note">Use this if you already have a Memory address and want a direct connection.</p>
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
              <button className="atlas-btn" type="submit">Connect directly</button>
              {savedAddress && <button className="atlas-btn ghost" type="button" onClick={forget}>Forget address</button>}
            </div>
          </form>
        </details>
      </div>
    </div>
  );
}
