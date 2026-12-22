import * as Cesium from 'cesium';

/** The nearest that a fit goes, in metres: one place and what is around it, or as far as the open
 * satellite map has to be from a wide screen to be clear. At a start no map is there yet to ask. */
const nearest = ({ clientWidth, clientHeight }: HTMLCanvasElement) =>
  Math.max(12_000, 6.4 * Math.max(clientWidth, clientHeight));

/** Project the limb of the ellipsoid into the actual perspective frustum.
 * The angular radius of the visible disc is asin(radius / cameraDistance).
 * Fitting a sphere around just the pins can crop most of a continent, or
 * tilt the southern half of Earth underneath the transport controls. */
export function overviewDistance(radius: number, fovy: number, aspect: number): number {
  const halfSpan = Math.tan(fovy / 2) * Math.min(0.72, 0.84 * aspect);
  return radius * Math.hypot(1, 1 / halfSpan);
}

/** Fit the same located story in each projection. A 3D bounding sphere is a
 * poor 2D camera destination: Cesium interprets its offset in Earth-fixed
 * coordinates, leaving a planar map skewed or partly outside the viewport. */
export function fitAllCamera(viewer: Cesium.Viewer, positions: Cesium.Cartesian3[], reduceMotion: boolean): void {
  if (positions.length === 0 || viewer.isDestroyed()) return;
  // On first mount Cesium may still have the aspect of its zero-sized host.
  // Read the current drawing buffer before fitting, including on rotation.
  viewer.resize?.();
  const { camera, scene } = viewer;
  camera.cancelFlight();
  // A fit requested during a projection animation belongs to the destination
  // projection. Completing it now also avoids a later morph callback replacing
  // the reader's fit with the old, single-place view.
  if (scene.mode === Cesium.SceneMode.MORPHING) scene.completeMorph();

  if (scene.mode === Cesium.SceneMode.SCENE2D) {
    // Cesium chooses the smallest enclosing longitude arc, including routes
    // across the date line. A rectangle gives 2D its native top-down framing.
    const bounds = Cesium.Rectangle.fromCartesianArray(positions, scene.globe.ellipsoid);
    const aspect = scene.canvas.clientWidth / Math.max(1, scene.canvas.clientHeight);
    const sourceWidth = Cesium.Rectangle.computeWidth(bounds);
    const sourceHeight = bounds.north - bounds.south;
    // A tight rectangle puts extreme points under the rail or on the canvas
    // edge, especially in a wide desktop view. Leave them readable margins.
    const minSpan = Cesium.Math.toRadians(nearest(scene.canvas) * 1.2 / 111_320);
    const width = Math.min(Cesium.Math.TWO_PI, Math.max(minSpan, sourceWidth * (aspect > 1 ? 1.2 : 1.08)));
    // The top of a desktop map sits under the global header and story count.
    // Give northern labels room below those overlays when fitting a long route.
    const latitudePad = Math.max(minSpan / 2, sourceHeight * (aspect > 1 ? 0.18 : 0.05));
    const south = Math.max(-Math.PI / 2, bounds.south - latitudePad);
    const north = Math.min(Math.PI / 2, bounds.north + latitudePad);
    const height = north - south;
    // A portrait screen may have more vertical map area than the Earth has
    // latitude. Cesium centres a rectangle on its data by default; a route
    // from Iceland to Singapore then leaves a huge empty strip above the map.
    // Centre the *viewport* as close to the equator as the points allow, while
    // keeping every point inside its visible latitude span.
    const halfVisibleLat = Math.max(height / 2, width * scene.canvas.clientHeight /
      Math.max(1, scene.canvas.clientWidth) * 0.465);
    const centerLat = Cesium.Math.clamp(0, north - halfVisibleLat, south + halfVisibleLat);
    const shift = centerLat - (north + south) / 2;
    const longitude = Cesium.Rectangle.center(bounds).longitude;
    const west = width >= Cesium.Math.TWO_PI ? -Math.PI : Cesium.Math.negativePiToPi(longitude - width / 2);
    const east = width >= Cesium.Math.TWO_PI ? Math.PI : Cesium.Math.negativePiToPi(longitude + width / 2);
    const destination = new Cesium.Rectangle(west, south + shift, east, north + shift);
    void camera.flyTo({ destination, duration: reduceMotion ? 0 : 1.6 });
  } else {
    const sphere = Cesium.BoundingSphere.fromPoints(positions);
    const radius = scene.globe.ellipsoid.maximumRadius;
    if (scene.mode === Cesium.SceneMode.SCENE3D && sphere.radius >= radius * 0.65 &&
        camera.frustum instanceof Cesium.PerspectiveFrustum && camera.frustum.aspectRatio &&
        camera.frustum.fovy) {
      // For a nearly symmetric round-the-world trip the sphere centre can be
      // at Earth's origin, which has no longitude. Use the first stop then.
      const target = Cesium.Cartesian3.magnitude(sphere.center) < radius * 0.01
        ? positions[0] : sphere.center;
      const normal = Cesium.Cartesian3.normalize(target, new Cesium.Cartesian3());
      const distance = overviewDistance(radius, camera.frustum.fovy, camera.frustum.aspectRatio);
      void camera.flyTo({
        destination: Cesium.Cartesian3.multiplyByScalar(normal, distance, normal),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        duration: reduceMotion ? 0 : 1.6,
        easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
      });
      scene.requestRender();
      return;
    }
    // A fixed multiple of the sphere radius can crop an intercontinental
    // route on a narrow screen, so fit it to the frustum, with a margin:
    // the ends of a route otherwise touch the edges of the screen.
    const portrait = scene.canvas.clientHeight > scene.canvas.clientWidth;
    const { fovy = Math.PI / 3, aspectRatio = 1 } = camera.frustum as Partial<Cesium.PerspectiveFrustum>;
    const fitted = 1.1 * sphere.radius / (Math.tan(fovy / 2) * Math.min(1, aspectRatio));
    const range = Math.max(nearest(scene.canvas), fitted);
    void camera.flyToBoundingSphere(sphere, {
      duration: reduceMotion ? 0 : 1.6,
      offset: new Cesium.HeadingPitchRange(0, portrait ? -Math.PI / 2 : -Math.PI / 3, range),
    });
  }
  scene.requestRender();
}
