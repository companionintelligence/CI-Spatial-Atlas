import { useState, type ReactNode } from 'react';
import { ownPageHref } from '../native/publicHref.js';
import { ClearDeviceData } from './ClearDeviceData.js';
import { InfoIcon } from './icons.js';
import { MemoryDialog } from './MemoryDialog.js';
import { PHOTO_CREDITS } from './photoCredits.js';
import { ExternalArrow } from './StreetViewDialog.js';
import './MemoryConnection.css';
import './AboutAtlas.css';

const env = (import.meta as unknown as { env: { BASE_URL: string } }).env;

/** Written into the build from package.json (vite.config.ts). A test has none. */
declare const __ATLAS_VERSION__: string;
const version = typeof __ATLAS_VERSION__ === 'undefined' ? 'development' : __ATLAS_VERSION__;

const LICENSE = 'https://github.com/companionintelligence/CI-Spatial-Atlas/blob/main/LICENSE.md';

function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalArrow/></a>;
}

/** A link inside a sentence. */
function Site({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

const OSM = <Site href="https://www.openstreetmap.org/copyright">OpenStreetMap</Site>;
const EOX = <Site href="https://eox.at">EOX</Site>;
const CC_BY = <Site href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</Site>;

/**
 * The maps, data and pictures that other people made. They are written here and not only on a web
 * page, because much of Atlas works without a connection. public/map-credits.html says the same.
 */
function Credits() {
  return (
    <>
      <p>Each map and layer also shows its credit on the map while you use it.</p>
      <h3>Maps</h3>
      <ul>
        <li>Satellite: EOxCloudless <Site href="https://cloudless.eox.at">https://cloudless.eox.at</Site> by <Site href="https://eox.at">EOX IT Services GmbH</Site> (Contains modified Copernicus Sentinel data 2016 &amp; 2017), {CC_BY}. Atlas adjusts the colors.</li>
        <li><Site href="https://maps.eox.at">Streets</Site>: data © {OSM} contributors, under the Open Database License. Rendering © {EOX} and <Site href="https://github.com/mapserver/basemaps">MapServer</Site>.</li>
        <li><Site href="https://maps.eox.at">Terrain</Site>: data © {OSM} contributors and <Site href="https://maps.eox.at/#data">others</Site>. Rendering © {EOX}.</li>
        <li>Daily and night pictures: <Site href="https://www.earthdata.nasa.gov/engage/open-data-services-software/data-information-policy">NASA EOSDIS Global Imagery Browse Services</Site>.</li>
        <li>Built-in globe: <Site href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/#july">Blue Marble Next Generation</Site>, July 2004, by Reto Stöckli, NASA Earth Observatory. Its backup is <Site href="https://www.naturalearthdata.com/">Natural Earth</Site>.</li>
      </ul>
      <h3>Search, weather and articles</h3>
      <ul>
        <li>Default place and address service: <Site href="https://photon.komoot.io/">Photon</Site> by komoot, using data © {OSM} contributors, under the Open Database License.</li>
        <li>Past weather: adapted from <Site href="https://meteostat.net/docs/license">Meteostat</Site> and its data providers, {CC_BY}.</li>
        <li>Articles: <Site href="https://en.wikipedia.org/wiki/Wikipedia:Reusing_Wikipedia_content">Wikipedia</Site> contributors, <Site href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</Site>.</li>
      </ul>
      <h3>Pictures, type and globe</h3>
      <ul>
        <li>Sample photographs: Wikimedia Commons, resized and cropped. Each one is listed with its photographer and license.</li>
        <li>Typeface: <Site href="https://github.com/googlefonts/manrope">Manrope</Site> by The Manrope Project Authors, SIL Open Font License 1.1.</li>
        <li>Globe: <Site href="https://cesium.com/platform/cesiumjs/">CesiumJS</Site>, Apache License 2.0. The software licenses list everything else.</li>
      </ul>
    </>
  );
}

/** The licences of the software in this build, a long file that comes with it. */
function SoftwareLicences() {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    try {
      const answer = await fetch(`${env.BASE_URL}licenses/THIRD-PARTY-NOTICES.txt`);
      const notices = await answer.text();
      // Some servers answer for a missing file with Atlas's own page.
      if (!answer.ok || notices.startsWith('<')) throw new Error('No notices');
      setText(notices);
    } catch {
      setFailed(true);
    }
  };
  return (
    <details onToggle={(event) => { if (event.currentTarget.open && !text) void load(); }}>
      <summary>Software licenses</summary>
      <div className="about-fold">
        {text
          ? <pre tabIndex={0} role="region" aria-label="Software licenses">{text}</pre>
          : <p role="status">{failed ? 'The licenses did not open. Close this and open it again.' : 'Opening the licenses…'}</p>}
      </div>
    </details>
  );
}

/** Who makes Atlas, what it does with a person's data, and whose work it shows. */
export function AboutAtlas({ onClose }: { onClose: () => void }) {
  return (
    <MemoryDialog title="About Atlas" icon={<InfoIcon aria-hidden="true"/>} closeLabel="Close about" onClose={onClose}>
      <div className="mc-flow">
        <p>Your places, trips and memories on a globe. Made by Companion Intelligence.</p>
        <div>
          <nav className="about-links" aria-label="About Atlas">
            <Out href="https://ci.computer/privacy/companion-atlas">Privacy policy</Out>
            <Out href="https://ci.computer/support/companion-atlas">Support</Out>
            <a href="mailto:hello@ci.computer">hello@ci.computer</a>
            <Out href={LICENSE}>License: free for noncommercial use</Out>
          </nav>
          <div className="about-more">
            <details>
              <summary>Map and weather credits</summary>
              <div className="about-fold">
                <Credits/>
                <Out href={ownPageHref('/map-credits.html')}>Map credits on the web</Out>
              </div>
            </details>
            <details>
              <summary>Sample photo credits</summary>
              <div className="about-fold">
                <p>From Wikimedia Commons, resized and cropped for Atlas.</p>
                <ul>
                  {PHOTO_CREDITS.map(({ photo, title, author, licence, href, licenceHref }) => (
                    <li key={photo}>
                      <Site href={href}>{title}</Site> by {author} · {licenceHref ? <Site href={licenceHref}>{licence}</Site> : licence}
                    </li>
                  ))}
                </ul>
                <Out href={ownPageHref('/stories/credits.html')}>Photo credits on the web</Out>
              </div>
            </details>
            <SoftwareLicences/>
          </div>
        </div>
        <ClearDeviceData/>
        <p className="mc-muted">Version {version}</p>
      </div>
    </MemoryDialog>
  );
}
