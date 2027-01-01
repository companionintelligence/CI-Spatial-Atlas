import * as Cesium from 'cesium';
import type { Story } from '@companion-atlas/story';
import { toCartesians } from '../authoring/pick.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import { clockMs } from '../model/cesiumClock.js';
import { activeLeg, travelLegs, type TravelLeg } from '../story/travel.js';
import { withRecordedRoutes } from '../story/recordedWays.js';
import { routeLines } from '../story/routeLines.js';
import { canTrace, estimatedPosition, isScrapbook } from '../story/travelDisplay.js';

/** The existing CZML layer owns timed tracks. Never draw a second invented
 * cursor alongside the actual samples in a track-bearing document. A track
 * that lies in one leg's time is that leg's way. The others still get
 * estimates (see `withRecordedRoutes`). */
export function scrapbookPlan(story: Story | null, memories: AtlasMemory[], live: boolean) {
  if (!story || (!live && !isScrapbook(story))) return undefined;
  return withRecordedRoutes(travelLegs(memories), story) ?? [];
}

const TRACE_HEIGHT = 30;

type Located = AtlasMemory & { lat: number; lon: number };

/** One dashed polyline per uninterrupted run. A missing location, a time
 * jump or an explicit skip must split geometry, even on a round trip.
 * `everyStop`: see `routeLines`. */
export function addTravelLayer(ds: Cesium.CustomDataSource, legs: TravelLeg[], everyStop = false) {
  // The land can be dark or light, so the line and the traveler have a color for each.
  const mint = Cesium.Color.fromCssColorString('#c5e8dc');
  const dark = Cesium.Color.fromCssColorString('#041620');
  const material = new Cesium.PolylineDashMaterialProperty({
    color: mint, gapColor: dark.withAlpha(0.5), dashLength: 14,
  });
  // The story's CZML draws a recorded way and moves its own point along it.
  const runs = routeLines(
    legs.filter((leg) => canTrace(leg) && !leg.path).map((leg) => [leg.from as Located, leg.to as Located] as const), everyStop);
  if (!runs.length) return;
  runs.forEach((run, i) => ds.entities.add({
    id: `atlas-estimate-${i}`,
    name: 'Estimated connection',
    polyline: {
      positions: toCartesians(run, TRACE_HEIGHT),
      width: 3, arcType: Cesium.ArcType.GEODESIC,
      granularity: Cesium.Math.toRadians(0.15),
      material,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 12_800_000),
    },
  }));
  ds.entities.add({
    id: 'atlas-traveler', name: 'Estimated position',
    position: new Cesium.CallbackPositionProperty((time, result) => {
      if (!time) return;
      const ms = clockMs(time);
      const leg = activeLeg(legs, ms);
      const p = estimatedPosition(leg, ms);
      if (!p || !leg || leg.path) return;
      return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, TRACE_HEIGHT, undefined, result);
    }, false),
    point: {
      pixelSize: 14, color: mint, outlineColor: dark, outlineWidth: 3,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });
}

function stopHeight(leg: TravelLeg) {
  return Cesium.Math.clamp(leg.distanceKm * 1_100, 1_400, 18_000);
}

/** Both legs share one altitude at a stop, even when a short walk is
 * immediately followed by a long train ride. */
function sharedHeight(leg: TravelLeg, neighbour: TravelLeg | undefined) {
  return neighbour && canTrace(neighbour)
    ? Math.min(stopHeight(leg), stopHeight(neighbour))
    : stopHeight(leg);
}

/** Camera and cursor read the same clock. Sample directly rather than
 * stacking flyTo calls, so pause, reverse and seeks work on the first tick. */
export function travelPose(legs: TravelLeg[], ms: number) {
  const leg = activeLeg(legs, ms);
  const position = estimatedPosition(leg, ms);
  if (!leg || !position) return;
  const t = (ms - leg.startMs) / (leg.endMs - leg.startMs);
  const start = sharedHeight(leg, activeLeg(legs, leg.startMs - 1));
  const end = sharedHeight(leg, activeLeg(legs, leg.endMs));
  const high = Cesium.Math.clamp(leg.distanceKm * 530, stopHeight(leg), 5_500_000);
  const low = t < 0.5 ? start : end;
  return { ...position, height: low + (high - low) * Math.sin(Math.PI * t) ** 2 };
}

export function showTravelPosition(viewer: Cesium.Viewer, legs: TravelLeg[], ms: number) {
  if (viewer.isDestroyed() || viewer.scene.mode !== Cesium.SceneMode.SCENE3D) return false;
  const pose = travelPose(legs, ms);
  if (!pose) return false;
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(pose.lon, pose.lat, pose.height),
    orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
  });
  return true;
}
