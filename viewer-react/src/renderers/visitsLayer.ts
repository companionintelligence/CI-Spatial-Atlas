import * as Cesium from 'cesium';
import { cropNoteLabel } from '../authoring/draft.js';
import type { TimelineVisit } from '../memory/timelineVisits.js';

/** The ids of the layer's entities. A press looks through one (`drawnAt`): a visit says where somebody was and opens nothing. */
export const VISIT_PREFIX = 'visit:';
/** Sky blue: apart from the ivory of photos, the violet of places, the amber of the chosen moment and the
 *  teal of the route. */
export const VISIT_COLOR = '#6fb7ff';
/** Names show from this close, in metres, about a street. Further out the names of a town's cafés
 *  cover each other and the photos. */
export const VISIT_LABEL_DISTANCE = 1_200;

/**
 * Google Timeline visits as small rings: open where a photo's pin is solid, smaller than it and drawn
 * under it (`CesiumStoryViewer` puts the layer at the bottom). A place visited a hundred times is a
 * hundred rings on one spot. The screen keeps one of them.
 */
export function buildVisitsLayer(visits: readonly TimelineVisit[]): Cesium.CustomDataSource {
  const ds = new Cesium.CustomDataSource('atlas-timeline-visits');
  const ring = Cesium.Color.fromCssColorString(VISIT_COLOR);
  const fill = ring.withAlpha(0.22);
  const dark = Cesium.Color.fromCssColorString('#041620');
  const fg = Cesium.Color.fromCssColorString('#d7e6e6');
  const onTop = Number.POSITIVE_INFINITY;
  for (const visit of visits) {
    const id = `${VISIT_PREFIX}${visit.id}`;
    if (ds.entities.getById(id)) continue;
    ds.entities.add({
      id,
      position: Cesium.Cartesian3.fromDegrees(visit.position.lon, visit.position.lat),
      point: {
        pixelSize: 7,
        color: fill,
        outlineColor: ring,
        outlineWidth: 2,
        disableDepthTestDistance: onTop,
      },
      label: visit.title ? {
        text: cropNoteLabel(visit.title, 40),
        font: '600 11px Manrope, sans-serif',
        fillColor: fg,
        showBackground: true,
        backgroundColor: dark.withAlpha(0.66),
        backgroundPadding: new Cesium.Cartesian2(5, 2),
        pixelOffset: new Cesium.Cartesian2(0, -10),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: onTop,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, VISIT_LABEL_DISTANCE),
      } : undefined,
    });
  }
  return ds;
}
