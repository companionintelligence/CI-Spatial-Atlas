# ADR 0002 — One physical sky pass over Cesium, with WASM tables and WebGPU overlays

- **Status:** Accepted (2026-12-23)
- **Context:** The map used Cesium's stock atmosphere, flat billboard clouds and
  a 2D canvas for rain. It redrew an unchanged globe at the display's full rate.

## Systems compared

| | OpenGlobus | AllWeatherJS | Atlas before | Atlas now |
| --- | --- | --- | --- | --- |
| Scope | Whole planet | Near the ground | Whole planet | Whole planet |
| Graphics API | WebGL2 | WebGL2 and WebGPU (three.js) | WebGL2, WebGPU glare | WebGL2 globe, WebGPU precipitation and glare |
| Atmosphere | Precomputed tables, aerial-perspective volume | Precomputed scattering | Cesium's per-frame approximation | Precomputed transmittance and multiple scattering |
| Clouds | None found | Volumetric, temporal reprojection | Billboards | Volumetric, no reprojection |
| Rain, snow, lightning | None found | Yes | Rain and snow on a canvas | Yes |
| Night lights, ocean glint | None found | Not applicable | None | Both |
| Off the main thread | Not established | Workers | None | Rust to WASM SIMD in a worker |
| Idle | Renders on request | Not applicable | Full rate | 8 frames a second |

"None found" means a search of the repository on 2026-12-23 found none.
[OpenGlobus](https://github.com/openglobus/openglobus) is Apache-2.0 and
[AllWeatherJS](https://github.com/maxliebscher/AllWeatherJS) is MIT. Atlas takes
ideas from both and no code from either.

## Decision

1. **Keep Cesium and add one post-process pass.** Cesium 1.147 renders with
   WebGL2 only. Replacing it to gain WebGPU would lose terrain, 3D Tiles and
   CZML (see [ADR 0001](0001-resium-viewer-r3f-xr.md)). A depth-aware pass
   covers the sky, haze, clouds, ground shadow, glint, city lights and fog.
2. **Bake the tables once in WASM.** `viewer-react/wasm` is a Rust crate without
   dependencies. It makes the transmittance table, the multiple-scattering table
   and a tiling 64³ cloud volume in about 0.2 seconds, in a worker. The 39 KB
   binary is committed, so the app and CI need no Rust toolchain. A test fails
   if `lib.rs` changes without `build.sh`.
3. **Use WebGPU where it stands alone.** Rain, snow and sun glare draw on overlay
   canvases that need no globe depth. Particle positions follow from time, so
   nothing is stored or simulated between frames.
4. **Pace the frame loop** instead of using Cesium's `requestRenderMode`. In that
   mode, a change that nobody announces never appears. At 8 frames a second it
   appears within an eighth of a second.
5. **Fall back rather than fail.** The shaders compile in a trial before the pass
   is installed. If that fails, or on WebGL1 or a software renderer, the previous
   sky stays. Without WebGPU, precipitation uses the canvas version.
6. **Give WebXR a cheaper version.** A headset cannot afford the cloud march, so
   the three.js globe gets city lights, glint and cloud shadows in its existing
   ground shader, active only from orbit.

## Measurements

One desktop (Radeon RX 7900 XTX, Chromium, 1600 × 900, frame rate uncapped).
These show the cost of the change on a fast GPU. Phones, integrated graphics and
headsets have not been measured.

| View, camera moving | Before, frames/s | After, frames/s |
| --- | ---: | ---: |
| Orbit | 461 | 414 |
| Limb | 1265 | 1058 |
| Night side | 492 | 457 |
| 14 km above a city | 615 | 637 |
| 2.5 km above a city | 272 | 227 |
| 9 km, looking across | 260 | 338 |

These are single runs, and tile loading makes the city views vary.

- Idle: from the display's rate to 8 frames a second. The first frame after input
  came 17 ms later.
- Horizon test for 5,000 pins: 0.43 ms to 0.09 ms per camera move.

## Changed before 1.0.0 (2026-12-24)

- **The distance to the ground comes from Cesium's copy of the globe's depth.** The
  depth of the scene holds a plane through the horizon instead, about twice as far
  away as the ground below 200 km. With it, rain, snow and fog hid the map from
  about 1 to 10 km up.
- **Clouds in front of the ground let the map through,** also when the camera is
  inside them. In front of the sky they are drawn in full.
- **The cloud volume is cut at a slant.** It repeats every 7 km, which showed as a
  pattern from 30 km up.
- **A device that begins with the plainest sky keeps its full resolution,** and one
  that had a slow stretch gets its detail back once.
- The switch for the sky is remembered on the device.

## Consequences

- The extra GPU work is real. The frame governor lowers cloud detail, then
  resolution, when a moving view stays above 27 ms a frame.
- Cloud heights, cloud shapes and the orbital clouds are illustrative.
- Edit `viewer-react/wasm/src/lib.rs`, then run `viewer-react/wasm/build.sh`.
- Not done: temporal reprojection of the clouds, and a WebGPU globe. Revisit the
  second when Cesium ships a WebGPU renderer.

## Sources

- Atmosphere model: Hillaire, *A Scalable and Production Ready Sky and Atmosphere
  Rendering Technique* (2020). Ocean glint: Cox and Munk (1954).
- `earth-night-water.webp`: city lights from NASA GIBS `VIIRS_CityLights_2012`,
  ocean mask derived from the NASA Blue Marble image bundled with Atlas.
