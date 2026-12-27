import './orbit.css';

type Engine = typeof import('./spatial');
type Scene = ReturnType<Engine['showSpatial']>;

/** The room plan stays usable while Three loads or if WebGL is unavailable.
 * Late imports must never recreate a scene after Clear, sign-out or expiry. */
export function orbitView(plan: HTMLElement, create: (engine: Engine, host: HTMLElement) => Scene) {
  const controls = document.createElement('div');
  controls.className = 'orbit-views';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Room view');
  const host = document.createElement('div');
  host.className = 'orbit-scene';
  host.hidden = true;
  const message = document.createElement('div');
  message.className = 'orbit-message';
  message.setAttribute('role', 'status');
  const floor = document.createElement('button');
  const orbit = document.createElement('button');
  floor.type = orbit.type = 'button';
  floor.textContent = 'Floor plan';
  orbit.textContent = '3D view';
  controls.append(floor, orbit);
  let scene: Scene | undefined;
  let generation = 0;

  function toggle(is3D: boolean) {
    floor.setAttribute('aria-pressed', String(!is3D));
    orbit.setAttribute('aria-pressed', String(is3D));
    plan.hidden = is3D;
    host.hidden = !is3D;
  }
  function clear() {
    generation++;
    host.removeEventListener('webglcontextlost', fail, true);
    scene?.dispose();
    scene = undefined;
    host.replaceChildren();
    message.textContent = '';
    toggle(false);
  }
  function fail() {
    clear();
    message.textContent = '3D unavailable. Use the floor plan or try 3D again.';
  }
  floor.onclick = clear;
  orbit.onclick = async () => {
    if (!host.hidden) return;
    const ticket = ++generation;
    toggle(true);
    message.textContent = 'Loading the 3D view…';
    try {
      const engine = await import('./spatial');
      if (ticket !== generation || !host.isConnected) return;
      scene = create(engine, host);
      host.addEventListener('webglcontextlost', fail, true);
      message.textContent = 'Drag to rotate. Pinch or scroll to zoom. Tap a point to select it.';
    } catch {
      if (ticket === generation) fail();
    }
  };
  toggle(false);
  return {
    controls, host, message, clear,
    update(...args: Parameters<Scene['update']>) {
      try { scene?.update(...args); } catch { fail(); }
    },
  };
}
