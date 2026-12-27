import { geocoderConfig, type GeocoderProvider } from '../memory/geocode.js';
import './PlaceSearchNotice.css';

const PROVIDERS: Record<GeocoderProvider, string> = {
  photon: 'Photon',
  nominatim: 'Nominatim',
  pelias: 'Pelias',
};

function destination(endpoint: string) {
  try {
    return new URL(endpoint, globalThis.location?.href).host || 'this server';
  } catch {
    return endpoint.startsWith('/') ? 'this server' : 'an invalid server address';
  }
}

/** Name the actual recipient without displaying the URL path or query. */
export function PlaceSearchNotice({ id, className, pin }: { id?: string; className: string; pin?: boolean }) {
  const { provider, endpoint } = geocoderConfig();
  return (
    <p id={id} className={`place-notice ${className}`}>
      Place searches send your text to {destination(endpoint)} ({PROVIDERS[provider]}).
      {pin && ' Finding a pin’s address sends its coordinates rounded to four decimal places.'}
      {' '}Map data ©{' '}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>.
    </p>
  );
}
