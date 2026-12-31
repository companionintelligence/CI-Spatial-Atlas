import { useEffect, useState, type FormEvent } from 'react';

import { SuccessorNeeded, deleteMemoryAccount, signInToMemory } from '../memory/auth.js';
import { disconnectMemory, openWithoutMemory } from '../story/disconnectMemory.js';
import { ClearDeviceData } from './ClearDeviceData.js';
import { memorySettingsHref } from './memoryConnectHref.js';

type Step = 'credentials' | 'confirm' | 'deleted';

/** The pages where the accounts behind an approval are managed and deleted. */
export function AccountLinks({ memoryUrl }: { memoryUrl?: string }) {
  const onMemory = memoryUrl && memorySettingsHref(memoryUrl, 'account');
  return (
    <details>
      <summary>Manage or delete an account</summary>
      <a className="mc-secondary" href="https://hub.ci.computer/user-settings" target="_blank" rel="noopener noreferrer">
        Your Companion account <span aria-hidden="true">↗</span>
      </a>
      {onMemory && <a className="mc-secondary" href={onMemory} target="_blank" rel="noopener noreferrer">
        Your account on this Memory <span aria-hidden="true">↗</span>
      </a>}
    </details>
  );
}

/**
 * Account deletion inside the app, as Apple's Guideline 5.1.1(v) asks of any app with accounts.
 * The person signs in to the account first, which proves who is asking, then types its email again.
 * That sign-in serves the deletion alone: nothing keeps it, so cancelling leaves no trace of it.
 */
export function DeleteMemoryAccount({ memoryUrl, onClose }: { memoryUrl: string; onClose: () => void }) {
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  /** Who takes over the Memory, once the server has asked for them. */
  const [successor, setSuccessor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState('');
  // The page behind this still shows the memories of that account, however the sheet is closed.
  useEffect(() => (step === 'deleted' ? openWithoutMemory : undefined), [step]);

  const emailConfirmed = email.trim() !== '' && confirmEmail.trim().toLowerCase() === email.trim().toLowerCase();
  const accountPage = memorySettingsHref(memoryUrl, 'account');

  const attempt = (work: () => Promise<void>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
      if (err instanceof SuccessorNeeded) setSuccessor((email) => email ?? '');
    }
    setBusy(false);
  };

  const signIn = attempt(async () => {
    const signedIn = await signInToMemory({ memoryUrl, email: email.trim(), password, persist: false });
    setAccessToken(signedIn.accessToken);
    setPassword('');
    setStep('confirm');
  });

  const remove = attempt(async () => {
    await deleteMemoryAccount({
      memoryUrl, accessToken, confirmEmail: confirmEmail.trim(), successorEmail: successor?.trim(),
    });
    await disconnectMemory().catch(() => undefined);
    setStep('deleted');
  });

  if (step === 'deleted') {
    return (
      <section className="mc-flow">
        <div className="mc-flow" role="status">
          <p><b>Your account has been deleted.</b></p>
          <p className="mc-muted">Nobody can sign in to it any more. The server erases its data after its waiting period, 30 days unless its owner changed that.</p>
          <p className="mc-muted">Drafts and drawings you made here for this Memory stay on this device, out of sight, until you delete them too.</p>
        </div>
        <button className="mc-primary" type="button" onClick={openWithoutMemory}>Done</button>
        <ClearDeviceData/>
      </section>
    );
  }

  if (step === 'credentials') {
    return (
      <form className="mc-flow" onSubmit={signIn}>
        <p><b>Delete your Companion Memory account</b></p>
        <p className="mc-muted">
          Sign in to the account you want to delete. It ends at once. The server erases its data after its waiting
          period, 30 days unless its owner changed that.
        </p>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="mc-row">
          <button className="mc-primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
          <button className="mc-secondary" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        </div>
        {accountPage && <a className="mc-alternative" href={accountPage} target="_blank" rel="noopener noreferrer">
          No password? Delete it on your Memory’s account page <span aria-hidden="true">↗</span>
        </a>}
      </form>
    );
  }

  return (
    <form className="mc-flow" onSubmit={remove}>
      <p><b>Confirm deletion</b></p>
      <p className="mc-muted">Type {email.trim()} to delete this account. This can’t be undone from the app.</p>
      <label>
        Email to confirm
        <input
          type="email"
          autoComplete="off"
          value={confirmEmail}
          onChange={(event) => setConfirmEmail(event.target.value)}
          required
        />
      </label>
      {successor !== null && <label>
        Email of the person who takes over
        <input
          type="email"
          autoComplete="off"
          value={successor}
          onChange={(event) => setSuccessor(event.target.value)}
          required
        />
      </label>}
      {error && <p role="alert">{error}</p>}
      <div className="mc-row">
        <button className="mc-secondary mc-danger" type="submit" disabled={busy || !emailConfirmed}>
          {busy ? 'Deleting…' : 'Delete account'}
        </button>
        <button className="mc-secondary" type="button" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
