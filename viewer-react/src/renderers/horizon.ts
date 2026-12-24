interface Ecef { x: number; y: number; z: number }

// Both renderers use WGS84 Earth-fixed coordinates in metres. Scale the
// ellipsoid to a unit sphere before testing the tangent at the ground anchor.
const EQUATOR = 6378137;
const POLE = EQUATOR * (1 - 1 / 298.257223563);
const XY = 1 / (EQUATOR * EQUATOR);
const Z = 1 / (POLE * POLE);

/** A marker is visible only on the camera side of the local horizon. Testing
 * the hemisphere alone still shows pins hundreds of kilometres past the limb
 * when zoomed in. Normalize the anchor so a small display offset (e.g. the
 * traveler above the trail) cannot push a nearby pin above a ground camera. */
export function aboveHorizon(eye: Ecef, anchor: Ecef): boolean {
  const x = anchor.x * XY, y = anchor.y * XY, z = anchor.z * Z;
  const dot = eye.x * x + eye.y * y + eye.z * z;
  return dot > 0 && dot * dot > anchor.x * x + anchor.y * y + anchor.z * z;
}

/** Store an anchor as four numbers so that a whole layer can be tested on every
 * camera move without rescaling it. Pair with `anchorAboveHorizon`. */
export function horizonAnchor(anchor: Ecef, out: Float64Array, at: number): void {
  const x = anchor.x * XY, y = anchor.y * XY, z = anchor.z * Z;
  out[at] = x; out[at + 1] = y; out[at + 2] = z;
  out[at + 3] = anchor.x * x + anchor.y * y + anchor.z * z;
}

/** `aboveHorizon` for an anchor stored by `horizonAnchor`. */
export function anchorAboveHorizon(eye: Ecef, anchors: Float64Array, at: number): boolean {
  const dot = eye.x * anchors[at]! + eye.y * anchors[at + 1]! + eye.z * anchors[at + 2]!;
  return dot > 0 && dot * dot > anchors[at + 3]!;
}
