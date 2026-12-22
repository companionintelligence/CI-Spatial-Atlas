import { reverseGeocode } from '../memory/geocode.js';

export interface PinAddress {
  label: string;
  /** `none` is an answer: there is no address in the middle of an ocean. `failed` can be tried again. */
  state: 'idle' | 'looking' | 'found' | 'none' | 'failed';
}

export const NO_ADDRESS: PinAddress = { label: '', state: 'idle' };

interface Point { lat: number; lon: number }

/** Five decimals is about a metre: finer than anyone can click. */
const keyOf = (point: Point | null) => (point ? `${point.lat.toFixed(5)},${point.lon.toFixed(5)}` : null);

/**
 * The address of the pin that is being placed.
 *
 * Finding it sends the pin's position to a public geocoder, so that waits for
 * `find()`. A pin that moves or goes away takes its address with it.
 */
export function createPinAddress(onChange: (address: PinAddress) => void) {
  let pin: Point | null = null;
  let address = NO_ADDRESS;
  let request: AbortController | undefined;

  const set = (next: PinAddress) => {
    address = next;
    onChange(next);
  };

  return {
    follow(point: Point | null) {
      if (keyOf(point) === keyOf(pin)) return;
      request?.abort();
      pin = point;
      set(NO_ADDRESS);
    },
    /** The pin went to a place from the address search, which has a name already. */
    adopt(place: Point & { label: string }) {
      request?.abort();
      pin = place;
      set({ label: place.label, state: 'found' });
    },
    rename(label: string) {
      set({ ...address, label });
    },
    async find() {
      if (!pin) return;
      request?.abort();
      const { signal } = request = new AbortController();
      set({ label: '', state: 'looking' });
      const answer: PinAddress = await reverseGeocode(pin.lat, pin.lon, { signal }).then(
        (place) => (place ? { label: place.label, state: 'found' } : { label: '', state: 'none' }),
        () => ({ label: '', state: 'failed' }),
      );
      if (!signal.aborted) set(answer);
    },
    stop() {
      request?.abort();
      if (address.state === 'looking') set(NO_ADDRESS);
    },
  };
}
