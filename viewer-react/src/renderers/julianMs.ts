import * as Cesium from 'cesium';

/** A globe time as epoch milliseconds, exactly as it was set.
 * `JulianDate.toDate` is not that: it drops the last millisecond to rounding
 * error, and `Date.UTC` reads years 0–99 as 1900–1999. */
export function julianMs(time: Cesium.JulianDate): number {
  // Cesium refuses to build a result for year 0, but will fill one in.
  const at = Cesium.JulianDate.toGregorianDate(time, new Cesium.GregorianDate());
  const date = new Date(0);
  date.setUTCFullYear(at.year, at.month - 1, at.day);
  return date.setUTCHours(at.hour, at.minute, at.isLeapSecond ? at.second - 1 : at.second, Math.round(at.millisecond));
}
