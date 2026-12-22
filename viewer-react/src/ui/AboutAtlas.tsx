import type { ReactNode } from 'react';
import { ownPageHref } from '../native/publicHref.js';
import { MemoryDialog } from './ConnectMemorySheet.js';
import { InfoIcon } from './icons.js';
import { ExternalArrow } from './StreetViewDialog.js';
import './MemoryConnection.css';

/** Written into the build from package.json (vite.config.ts). A test has none. */
declare const __ATLAS_VERSION__: string;
const version = typeof __ATLAS_VERSION__ === 'undefined' ? 'development' : __ATLAS_VERSION__;

const LICENSE = 'https://github.com/companionintelligence/CI-Spatial-Atlas/blob/main/LICENSE.md';

function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalArrow/></a>;
}

/** Who makes Atlas, what it does with a person's data, and where its pictures and maps come from. */
export function AboutAtlas({ onClose }: { onClose: () => void }) {
  return (
    <MemoryDialog title="About Atlas" icon={<InfoIcon aria-hidden="true"/>} closeLabel="Close about" onClose={onClose}>
      <div className="mc-flow">
        <p>Your places, trips and memories on a globe. Made by Companion Intelligence.</p>
        <nav className="about-links" aria-label="About Atlas">
          <Out href="https://ci.computer/privacy/companion-atlas">Privacy policy</Out>
          <Out href="https://ci.computer/support/companion-atlas">Support</Out>
          <a href="mailto:hello@ci.computer">hello@ci.computer</a>
          <Out href={ownPageHref('/map-credits.html')}>Map and weather credits</Out>
          <Out href={ownPageHref('/stories/credits.html')}>Sample photo credits</Out>
          <Out href={LICENSE}>Licence: free for noncommercial use</Out>
        </nav>
        <p className="mc-muted">Version {version}</p>
      </div>
    </MemoryDialog>
  );
}
