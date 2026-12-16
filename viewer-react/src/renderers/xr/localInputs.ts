/** Atlas reads the xr-standard gamepad directly. Keep the library's ray,
 * touch and grab pointers with our own small profile, without fetching
 * controller profiles or hand models from its default CDN. */
export function localInputs(page: string) {
  return {
    baseAssetPath: new URL('/xr/', page).href,
    defaultControllerProfileId: 'atlas-local',
    controller: { model: false },
    hand: { model: false },
  };
}
