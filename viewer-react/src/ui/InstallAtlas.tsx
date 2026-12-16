import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { installHelp, watchInstall } from '../pwa/install.js';
import { DownloadIcon } from './icons.js';

// The shell imports this eagerly, even when XR or the More menu mounts later.
const install = typeof window === 'undefined' ? null : watchInstall(window);
const hidden = () => false;
const subscribe = () => () => {};

export function InstallAtlas() {
  const visible = useSyncExternalStore(install?.subscribe ?? subscribe, install?.visible ?? hidden, hidden);
  const [showHelp, setShowHelp] = useState(false);
  const id = useId();
  const help = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (showHelp) help.current?.scrollIntoView({ block: 'nearest' });
  }, [showHelp]);
  if (!visible || !install) return null;

  return <>
    <button className="atlas-install" type="button" aria-expanded={showHelp} aria-controls={showHelp ? id : undefined}
      onClick={async () => {
        if (showHelp) setShowHelp(false);
        else if (!await install.prompt()) setShowHelp(true);
      }}>
      <DownloadIcon />Install Atlas
    </button>
    {showHelp && <p className="atlas-install-help" role="status" id={id} ref={help}>{installHelp(navigator)}</p>}
  </>;
}
