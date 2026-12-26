import type * as Cesium from 'cesium';

/** Watch a live provider rather than issuing a second probe request. A single
 * missing high zoom tile is normal. A blocked service or an initial request
 * that never returns must release the detail layer and reveal the floor. */
export function watchImageryHealth(
  provider: Cesium.ImageryProvider,
  unavailable: () => void,
  timeoutMs = 10_000,
): () => void {
  let active = true;
  let received = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let left = 10;
  const request = provider.requestImage;
  const fail = () => {
    if (!active) return;
    dispose();
    unavailable();
  };
  provider.requestImage = function (x, y, level, req) {
    const image = request.call(this, x, y, level, req);
    if (!image || received) return image;
    // In steps. On a slow phone the first drawing can hold the page for seconds. A step that is late counts
    // once, so a picture that came in the meantime is still taken.
    timer ??= setInterval(() => { if (!--left) fail(); }, timeoutMs / 10);
    return image.then((result) => {
      if (result) {
        received = true;
        clearInterval(timer);
      }
      return result;
    });
  };
  const onError = (error: Cesium.TileProviderError) => {
    if (!active) return;
    // Do not mutate the layer collection inside Cesium's tile state machine.
    const status = (error.error as { statusCode?: number } | undefined)?.statusCode;
    if (status === 401 || status === 403) { queueMicrotask(fail); return; }
    if (error.level !== 0) return;
    if (!retried.has(`${error.x}/${error.y}`)) {
      retried.add(`${error.x}/${error.y}`);
      error.retry = true;
    } else if (!received) queueMicrotask(fail);
  };
  const retried = new Set<string>();
  provider.errorEvent.addEventListener(onError);
  function dispose() {
    active = false;
    clearInterval(timer);
    provider.requestImage = request;
    provider.errorEvent.removeEventListener(onError);
  }
  return dispose;
}
