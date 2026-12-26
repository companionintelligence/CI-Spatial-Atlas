import type { Location, Route, XY } from './itinerary';
export type RequestMap = (input: object, signal: AbortSignal) => Promise<Response>;

// Draw only installed raster tiles. Keep the geometry visible if a tile is absent.
export function drawRoute(canvas: HTMLCanvasElement, route: Route, request: RequestMap, signal: AbortSignal) {
  const width = 520,
    height = 214,
    pad = 30;
  const world = (lon: number, lat: number): XY => [
    (lon + 180) / 360,
    (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  ];
  const points = route.points.map(([x, y]) => world(x, y));
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  const w = Math.max(...xs) - left,
    h = Math.max(...ys) - top;
  const scale = Math.min(2 ** 24, (width - 2 * pad) / w, (height - 2 * pad) / h);
  const x0 = left + w / 2 - width / 2 / scale,
    y0 = top + h / 2 - height / 2 / scale;
  const pixels = ([x, y]: XY): XY => [(x - x0) * scale, (y - y0) * scale];
  const path = points.map(pixels);
  const background = document.createElement('canvas');
  background.width = canvas.width = width * 2;
  background.height = canvas.height = height * 2;
  const tiles = background.getContext('2d')!,
    ctx = canvas.getContext('2d')!;
  const theme = getComputedStyle(canvas);
  const color = (name: string) => theme.getPropertyValue(name).trim();
  // The offline raster uses a light background in both app themes.
  const line = document.documentElement.classList.contains('dark') ? color('--ci-bg') : color('--ci-accent');
  tiles.scale(2, 2);
  tiles.fillStyle = color('--mist');
  tiles.fillRect(0, 0, width, height);
  ctx.scale(2, 2);
  let position: Location | undefined;
  function marker(p: XY, fill: string) {
    ctx.beginPath();
    ctx.arc(...p, 7, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = color('--mist');
    ctx.stroke();
  }
  function paint() {
    if (signal.aborted) return;
    ctx.drawImage(background, 0, 0, width, height);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const xy of path) ctx.lineTo(...xy);
    ctx.lineWidth = 8;
    ctx.strokeStyle = color('--mist');
    ctx.stroke();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = line;
    ctx.stroke();
    marker(path[0], line);
    marker(path[path.length - 1], color('--ci-danger'));
    if (position) marker(pixels(world(position.lon, position.lat)), color('--info'));
  }
  paint();
  async function loadTiles() {
    const { maxZoom } = await (await request({ op: 'coverage' }, signal)).json();
    const z = Math.min(maxZoom, Math.max(0, Math.ceil(Math.log2(scale / 256))));
    const n = 2 ** z,
      side = scale / n;
    for (let x = Math.floor(x0 * n); x < (x0 + width / scale) * n; x++) {
      for (let y = Math.floor(y0 * n); y < (y0 + height / scale) * n; y++) {
        void request({ op: 'tile', z, x, y }, signal)
          .then((r) => r.blob())
          .then((blob) => createImageBitmap(blob))
          .then((img) => {
            tiles.drawImage(img, ...pixels([x / n, y / n]), side + 0.5, side + 0.5);
            img.close();
            paint();
          })
          .catch(() => {}); // Never retry against an online tile server.
      }
    }
  }
  void loadTiles().catch(() => {});
  return (fix: Location) => {
    position = fix;
    paint();
  };
}
