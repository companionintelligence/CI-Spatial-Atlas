import { JulianDate } from 'cesium';

/** The Julian day on which `Date` begins to count. */
const EPOCH = 2_440_587.5;

/** An instant of Cesium's clock in epoch ms. `JulianDate.toDate` takes the years 0 to 99 for 1900 to 1999. */
export const clockMs = (time: JulianDate): number =>
  Math.round((time.dayNumber - EPOCH) * 86_400_000 + (time.secondsOfDay - JulianDate.computeTaiMinusUtc(time)) * 1000);
