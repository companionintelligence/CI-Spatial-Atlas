import * as Cesium from 'cesium';

/** Preserve the positions and broad intensity range of Cesium's Tycho stars.
 * A compressed 1K sky face magnifies into large fuzzy specks on a desktop.
 * Plot only distinct luminous peaks on a low, blue-black background. This
 * runs once and the normal Cesium skybox rotates with the astronomical clock.
 */
export function renderStarPeaks(rgba: Uint8ClampedArray, width: number): void {
  const stride = width * 4;
  const peaks = new Uint8Array(rgba.length / 4);
  for (let g = stride + 5; g < rgba.length - stride - 4; g += 4) {
    const light = rgba[g]!;
    if (light < 52 || light <= rgba[g - 4]! || light < rgba[g + 4]! ||
        light <= rgba[g - stride]! || light < rgba[g + stride]!) continue;
    peaks[g >> 2] = Math.min(242, 44 + 1.7 * (light - 52));
  }
  for (let i = 0; i < peaks.length; i++) {
    const pixel = i * 4, glow = peaks[i]!;
    rgba[pixel] = 4 + glow * 0.93;
    rgba[pixel + 1] = 8 + glow * 0.97;
    rgba[pixel + 2] = 16 + glow;
  }
}

async function starFace(url: string): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  renderStarPeaks(pixels.data, canvas.width);
  context.putImageData(pixels, 0, 0);
  return canvas;
}

export async function createStorySky(): Promise<Cesium.SkyBox> {
  const sky = Cesium.SkyBox.createEarthSkyBox();
  const urls: Record<string, string> = sky.sources;
  const faces = await Promise.all(Object.entries(urls).map(async ([face, url]) =>
    [face, await starFace(url)] as const));
  sky.sources = Object.fromEntries(faces);
  return sky;
}
