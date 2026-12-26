import { localOnly } from '../localOnly.js';
import { geocoderConfig, type GeocoderProvider } from '../memory/geocode.js';
import './PlaceSearchNotice.css';

const PROVIDERS: Record<GeocoderProvider, { name: string; url: string }> = {
  photon: { name: 'Photon', url: 'https://photon.komoot.io/' },
  nominatim: { name: 'Nominatim', url: 'https://nominatim.org/' },
  pelias: { name: 'Pelias', url: 'https://pelias.io/' },
};

/** Says where a looked-up place goes, and credits OpenStreetMap, which asks for that wherever its places show. */
export function PlaceSearchNotice({ id, className }: { id?: string; className: string }) {
  if (localOnly()) return <p id={id} className={'place-notice ' + className}>
    Your Hub searches its downloaded region with Photon. © OpenStreetMap contributors (ODbL).
  </p>;
  const { name, url } = PROVIDERS[geocoderConfig().provider];
  return (
    <p id={id} className={`place-notice ${className}`}>
      Places come from <a href={url} target="_blank" rel="noopener noreferrer">{name}</a>, using{' '}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>.
      {' '}What you look up is sent there.
    </p>
  );
}
