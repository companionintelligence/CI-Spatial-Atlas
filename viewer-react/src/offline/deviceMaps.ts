import { DeviceRouter, stored, selection, select, catalog, install, remove, supported } from './deviceStore';

function el<K extends keyof HTMLElementTagNameMap>(type: K, text = '') {
  const element = document.createElement(type);
  element.textContent = text;
  return element;
}
const size = (bytes: number) => (bytes / 1e6).toFixed(1) + ' MB';
export function deviceMaps(standalone: boolean, onChange: () => void) {
  const panel = el('details');
  panel.className = 'wd-maps';
  const summary = el('summary'),
    actions = el('div'),
    message = el('small');
  message.setAttribute('role', 'status');
  panel.append(summary, actions, message);
  let chosen = selection(),
    router: DeviceRouter | undefined,
    loading: Promise<unknown> | undefined;
  const offline = () => standalone || !!chosen;
  const controller = new AbortController(),
    signal = controller.signal;
  let busy = false,
    closed = false;
  function button(label: string, fn: () => void | Promise<void>) {
    const b = el('button', label);
    b.type = 'button';
    b.onclick = async () => {
      if (busy) return;
      busy = true;
      for (const item of actions.querySelectorAll('button')) item.disabled = true;
      try {
        await fn();
      } catch (e) {
        message.textContent =
          e instanceof Error && e.message === 'space'
            ? 'Free up storage and try again.'
            : 'Could not save or open this map. Check the file, checksum, available space and local connection.';
      } finally {
        busy = false;
        for (const item of actions.querySelectorAll('button')) item.disabled = false;
      }
    };
    return b;
  }
  function disposeRouter() {
    router?.close();
    router = undefined;
    loading = undefined;
  }
  function update() {
    disposeRouter();
    chosen = selection();
    if (!closed) onChange();
  }
  async function refresh() {
    summary.textContent = chosen
      ? 'On device · Regional map'
      : standalone
        ? 'No device map selected'
        : 'Download maps to this device';
    if (!supported()) {
      summary.textContent = 'Map downloads need browser storage';
      message.textContent = 'Use HTTPS or localhost and a browser supporting offline storage and gzip.';
      return;
    }
    const list = await stored();
    if (standalone && !chosen && list.length) chosen = list[0].sha256;
    const current = list.find((row) => row.sha256 === chosen);
    if (current) summary.textContent = 'On device · ' + current.name;
    actions.replaceChildren();
    for (const entry of list) {
      const row = el('div');
      row.append(el('span', entry.name + ' · ' + size(entry.bytes)));
      if (entry.sha256 !== chosen)
        row.append(
          button('Use ' + entry.name, async () => {
            select(entry.sha256);
            update();
            await refresh();
            panel.open = false;
          }),
        );
      else row.append(el('b', 'Active'));
      row.append(
        button('Remove', async () => {
          if (!window.confirm('Remove ' + entry.name + ' from this app on this device?')) return;
          await remove(entry.sha256);
          update();
          await refresh();
          message.textContent = 'Map removed.';
        }),
      );
      actions.append(row);
    }
    if (standalone) {
      message.textContent = current
        ? 'All searches and directions stay on this device.'
        : 'Reconnect to your app to download a map.';
      return;
    }
    if (chosen) {
      const link = el('a', 'Open saved navigator');
      link.href = '/device-files/device.html';
      actions.append(
        link,
        button('Use Hub', async () => {
          select('');
          update();
          await refresh();
          panel.open = false;
        }),
      );
    }
    const downloads = el('div');
    const progress = (s: string) => (message.textContent = s);
    async function done() {
      if (signal.aborted) return;
      update();
      await refresh();
      message.textContent = 'Ready offline. Reopen this app or bookmark the saved navigator before leaving.';
    }
    actions.append(
      button('Browse regions', async () => {
        progress('Checking available regions…');
        const rows = await catalog(signal);
        downloads.replaceChildren();
        for (const row of rows) {
          if (list.some((item) => item.sha256 === row.sha256)) continue;
          downloads.append(
            button('Download ' + row.name + ' · ' + size(row.bytes), async () => {
              await install(row, signal, progress);
              await done();
            }),
          );
        }
        progress(
          downloads.childElementCount
            ? 'Select a map to save for offline use.'
            : 'No more regions available here. You can import a map file.',
        );
      }),
      downloads,
    );
    const file = el('input'),
      digest = el('input'),
      custom = el('details');
    file.type = 'file';
    file.accept = '.cimap';
    file.setAttribute('aria-label', 'Map file');
    digest.placeholder = 'Trusted SHA-256 checksum';
    digest.setAttribute('aria-label', 'Map checksum');
    digest.maxLength = 64;
    custom.append(
      el('summary', 'Import a region file'),
      file,
      digest,
      button('Verify and save', async () => {
        const blob = file.files?.[0];
        if (!blob || !/^[0-9a-f]{64}$/i.test(digest.value.trim())) {
          progress('Choose a .cimap file and enter its published checksum.');
          return;
        }
        await install(
          { sha256: digest.value.trim().toLowerCase(), name: '', bytes: blob.size },
          signal,
          progress,
          blob,
        );
        await done();
      }),
    );
    actions.append(custom);
    message.textContent =
      chosen && !current
        ? 'The selected map is missing. Download it again or choose Use Hub.'
        : 'Keep this app open while downloading. Maps use storage in this browser.';
  }
  void refresh().catch(() => (message.textContent = 'Browser storage unavailable.'));
  async function request(input: object, abort: AbortSignal) {
    if (!chosen) throw Error('No device map');
    if (!router) {
      router = new DeviceRouter();
      loading = router.load(chosen, signal);
    }
    const instance = router;
    await loading;
    if (abort.aborted || instance !== router) throw Error('Cancelled');
    return instance.call(input, abort);
  }
  function close() {
    closed = true;
    controller.abort();
    disposeRouter();
  }
  return { panel, offline, request, close };
}
