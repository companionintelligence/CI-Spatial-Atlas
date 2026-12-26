import type { Location } from './itinerary';

export type MapStatus = { enabled: boolean; regions?: string[] };
export type ShellDrive = {
  available(): Promise<MapStatus>;
  open(args: { origin: string; destination: string }): Promise<void>;
};

// Earlier app versions expose only the enabled flag. Never infer an installed
// region from the Hub catalog or from this browser's Cache Storage.
export function drivingMap(status: MapStatus) {
  if (status.enabled !== true) return null;
  const names = status.regions?.map((name) => name.trim()).filter(Boolean);
  if (!names?.length) return 'Driving map on this device';
  return names.length === 1 ? names[0] : names.length + ' driving regions';
}

// Capacitor's bundled iOS page has neither a Hub origin nor a service worker.
// The native screen owns the fields, region picker, GPS and voice controls.
export function showDrivingMaps(
  dialog: HTMLDialogElement,
  driver: ShellDrive | undefined,
  destination?: Location,
  title?: string,
) {
  const box = document.createElement('div');
  box.className = 'wd-drive';
  const map = document.createElement('strong');
  map.setAttribute('role', 'status');
  const info = document.createElement('p');
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'wd-primary';
  box.append(map, info, action);
  dialog.append(box);
  document.body.append(dialog);
  dialog.showModal();

  async function check() {
    action.hidden = true;
    map.textContent = 'Checking driving maps…';
    info.textContent = '';
    try {
      if (!driver) throw Error('Missing driver');
      const region = drivingMap(await driver.available());
      if (!dialog.open) return;
      if (!region) {
        map.textContent = 'No driving map installed';
        info.textContent = 'Install a version of the app that includes your region to drive offline.';
        return;
      }
      map.textContent = region;
      info.textContent = 'Maps, voice guidance and rerouting stay on this device.';
      if (destination) info.textContent = 'To ' + (title || format(destination)) + '. ' + info.textContent;
      action.textContent = 'Drive with screen locked';
      action.onclick = async () => {
        if (action.disabled) return;
        action.disabled = true;
        try {
          await driver.open({ origin: '', destination: destination ? format(destination) : '' });
          dialog.close();
        } catch {
          info.textContent = 'Could not open offline driving. Try again.';
          action.disabled = false;
        }
      };
    } catch {
      map.textContent = 'Could not check driving maps';
      action.textContent = 'Try again';
      action.onclick = check;
    }
    action.hidden = false;
  }

  function format(point: Location) {
    return point.lat + ', ' + point.lon;
  }
  void check();
}
