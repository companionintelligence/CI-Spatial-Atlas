export interface Bolt { strength: number; east: number; north: number }

/** Brightness after a strike: one quick rise, a decay and a single weaker
 * return stroke. Two pulses in a second stays under the three that WCAG 2.3.1
 * allows, and the caller skips lightning altogether for reduced motion. */
export function strike(ms: number): number {
  if (ms < 0 || ms > 900) return 0;
  const pulse = (at: number, peak: number, fall: number) => {
    const t = ms - at;
    return t < 0 ? 0 : peak * Math.min(1, t / 30) * Math.exp(-Math.max(0, t - 30) / fall);
  };
  return Math.max(pulse(0, 1, 90), pulse(420, 0.55, 150));
}

/** Strikes 6 to 17 seconds apart, somewhere within 16 km. */
export function lightning(random: () => number = Math.random): (now: number) => Bolt {
  const bolt: Bolt = { strength: 0, east: 0, north: 0 };
  let next = -1, struck = -Infinity;
  return (now) => {
    if (next < 0) next = now + 1500 + random() * 4000;
    if (now >= next) {
      struck = now;
      next = now + 6000 + random() * 11_000;
      bolt.east = (random() - 0.5) * 32;
      bolt.north = (random() - 0.5) * 32;
    }
    bolt.strength = strike(now - struck);
    return bolt;
  };
}
