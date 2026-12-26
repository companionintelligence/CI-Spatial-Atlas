/**
 * A stand-in for Cesium's viewer, for tests of the app around it. It writes down where its camera goes. It changes its
 * projection in the steps of CesiumStoryViewer, and like the real one it flies nowhere in the meantime.
 */
import * as Cesium from 'cesium';

const { SCENE2D, SCENE3D, COLUMBUS_VIEW, MORPHING } = Cesium.SceneMode;
const MODES = { '3d': SCENE3D, '2d': SCENE2D, columbus: COLUMBUS_VIEW };

export function standInGlobe() {
  /** Each flight: the projection, and the place in degrees or "all". */
  const went: string[] = [];
  const canvas = { clientWidth: 1280, clientHeight: 800, closest: () => null };
  const scene = {
    mode: SCENE3D, canvas, morphComplete: new Cesium.Event(), requestRender() {},
    globe: { ellipsoid: Cesium.Ellipsoid.WGS84, pick: () => undefined, getHeight: () => 0 },
    /** The projection has changed. */
    completeMorph() {
      if (scene.mode !== MORPHING) return;
      scene.mode = asked;
      scene.morphComplete.raiseEvent(null, MORPHING, asked);
    },
  };
  let asked: Cesium.SceneMode = SCENE3D;
  const note = (where: string) => {
    went.push(`${Object.entries(MODES).find(([, mode]) => mode === scene.mode)![0]} ${where}`);
    camera.moveEnd.raiseEvent();
  };
  const goTo = (to: Cesium.Cartesian3 | Cesium.Rectangle) => {
    if (scene.mode === MORPHING) return;
    const at = to instanceof Cesium.Rectangle ? Cesium.Rectangle.center(to) : Cesium.Cartographic.fromCartesian(to);
    camera.positionCartographic = at;
    note([at.latitude, at.longitude].map((angle) => Math.round(Cesium.Math.toDegrees(angle))).join(' '));
  };
  const camera = {
    positionCartographic: Cesium.Cartographic.fromDegrees(-80, 34, 12_600_000), positionWC: new Cesium.Cartesian3(1e7, 0, 0),
    heading: 0, pitch: -Math.PI / 2, roll: 0, frustum: {}, changed: new Cesium.Event(), moveEnd: new Cesium.Event(),
    pickEllipsoid: () => undefined, getPickRay: () => undefined, cancelFlight() {},
    flyTo: ({ destination, complete }: { destination: Cesium.Cartesian3 | Cesium.Rectangle; complete?: () => void }) => { goTo(destination); complete?.(); },
    flyToBoundingSphere: ({ center }: Cesium.BoundingSphere) => goTo(center),
    setView: ({ destination }: { destination: Cesium.Cartesian3 }) => goTo(destination),
  };
  return {
    scene, camera, canvas, went, clock: new Cesium.Clock({ shouldAnimate: false }), entities: { values: [] },
    dataSources: { add: async (source: unknown) => source, remove() {} }, imageryLayers: { length: 0, get: () => undefined },
    isDestroyed: () => false, resize() {},
    /** What the app asks for. */
    project(mode: keyof typeof MODES) {
      if (MODES[mode] === asked) return;
      scene.completeMorph();
      asked = MODES[mode];
      scene.mode = MORPHING;
    },
    /** The whole map, as fitAllCamera shows it. */
    fit() {
      scene.completeMorph();
      note('all');
    },
    /** Somebody moves the map. */
    look(lat: number, lon: number) {
      camera.positionCartographic = Cesium.Cartographic.fromDegrees(lon, lat, 3_000_000);
      camera.moveEnd.raiseEvent();
    },
  };
}
