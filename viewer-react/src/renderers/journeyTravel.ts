import * as Cesium from 'cesium';
import type { Story } from '@companion-atlas/story';
import { julianMs } from './julianMs.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import { activeLeg, travelLegs, type TravelLeg } from '../story/travel.js';
import { canTrace, estimatedPosition, isScrapbook } from '../story/travelDisplay.js';

/** The existing CZML layer owns timed tracks. Never draw a second invented
 * cursor alongside the actual samples in a track-bearing document. */
export function scrapbookPlan(story: Story | null, memories: AtlasMemory[], live: boolean) {
  if (!story || (!live && !isScrapbook(story))) return undefined;
  if (story.items?.some(item => item.type === 'track' && item.path.length > 1)) return [];
  return travelLegs(memories);
}

/** When each recorded track in the story was being made. */
export function recordedSpans(story: Story) {
  return (story.items ?? []).flatMap((item) => {
    if (item.type !== 'track') return [];
    let startMs = Infinity;
    let stopMs = -Infinity;
    for (const sample of item.path) {
      const ms = Date.parse(sample.time);
      if (ms < startMs) startMs = ms;
      if (ms > stopMs) stopMs = ms;
    }
    return stopMs > startMs ? [{ startMs, stopMs }] : [];
  });
}

const TRACE_HEIGHT = 30;

/** One dashed polyline per uninterrupted run. A missing location, a time
 * jump or an explicit skip must split geometry, even on a round trip. */
export function addTravelLayer(ds: Cesium.CustomDataSource, legs: TravelLeg[]) {
  const amber = Cesium.Color.fromCssColorString('#c5e8dc');
  const at = (m: AtlasMemory) => Cesium.Cartesian3.fromDegrees(m.lon!, m.lat!, TRACE_HEIGHT);
  let last: AtlasMemory | undefined;
  let positions: Cesium.Cartesian3[] = [];
  let runs = 0;
  const flush = () => {
    if (positions.length) ds.entities.add({
      id: 'atlas-estimate-' + runs++,
      name: 'Estimated connection',
      polyline: {
        positions, width: 3, arcType: Cesium.ArcType.GEODESIC,
        granularity: Cesium.Math.toRadians(0.15),
        material: new Cesium.PolylineDashMaterialProperty({
          color: amber, gapColor: Cesium.Color.TRANSPARENT, dashLength: 14,
        }),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 12_800_000),
      },
    });
    positions = [];
  };
  for (const leg of legs) {
    if (!canTrace(leg)) continue;
    if (leg.from !== last) {
      flush();
      positions.push(at(leg.from));
    }
    positions.push(at(leg.to));
    last = leg.to;
  }
  flush();
  if (!runs) return;
  ds.entities.add({
    id: 'atlas-traveler', name: 'Estimated position',
    position: new Cesium.CallbackPositionProperty((time, result) => {
      if (!time) return;
      const ms = julianMs(time);
      const leg = activeLeg(legs, ms);
      const p = estimatedPosition(leg, ms);
      if (!p || !leg) return;
      return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, TRACE_HEIGHT, undefined, result);
    }, false),
    point: {
      pixelSize: 12, color: Cesium.Color.WHITE, outlineColor: amber, outlineWidth: 4,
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
