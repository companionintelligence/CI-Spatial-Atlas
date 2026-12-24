/**
 * GLSL for the atmosphere and clouds, shared by both post-process passes.
 *
 * Units are kilometres. The WGS84 ellipsoid is squashed onto a sphere of
 * equatorial radius, which keeps every intersection a plain quadratic; the
 * 0.3% error in polar distances is far below what haze can show.
 *
 * Sky model: Hillaire 2020 with the two tables baked by the WASM kernel.
 * Clouds: a Perlin-Worley volume, marched with Beer-Lambert extinction and
 * three damped scattering octaves (Wrenninge 2013).
 */
export const SKY_COMMON = /* glsl */ `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D uGround;
uniform sampler2D uTransmittance;
uniform sampler2D uMultiscatter;
uniform highp sampler3D uVolume;
uniform int uAirSteps;
uniform float uSunLit;
uniform float uCover, uBase, uTop, uLocal, uWind, uFlash;
uniform vec3 uCamEnu, uEast, uNorth, uUp, uFlashAt;
in vec2 v_textureCoordinates;

const float R = 6378.137;
const float AIR = 100.0;
const float PI = 3.14159265;
const vec3 RAYLEIGH = vec3(5.802e-3, 13.558e-3, 33.1e-3);
const vec3 OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3);
const float SUN = 17.0;

vec3 squash(vec3 p) { return vec3(p.xy, p.z * 1.0033640898); }

// Near and far crossings of a sphere, or (1, -1) for a miss. The camera sits
// one part in a thousand above the surface, so factor the difference of squares.
vec2 sphere(vec3 o, vec3 d, float radius) {
  float a = dot(d, d), b = dot(o, d), r = length(o);
  float c = (r - radius) * (r + radius);
  float q = b * b - a * c;
  if (q < 0.0) return vec2(1.0, -1.0);
  q = sqrt(q);
  return vec2(-b - q, -b + q) / a;
}

vec3 sunThrough(float h, float mu) {
  float r = R + max(h, 0.001);
  float horizon = -sqrt(max(0.0, 1.0 - (R / r) * (R / r)));
  float u = sqrt(clamp((mu - horizon) / (1.0 - horizon), 0.0, 1.0));
  float v = sqrt(clamp(h / AIR, 0.0, 1.0));
  vec3 t = texture(uTransmittance, vec2((u * 255.0 + 0.5) / 256.0, (v * 63.0 + 0.5) / 64.0)).rgb;
  // The solar disc takes half a degree to set.
  return t * t * smoothstep(horizon - 0.0065, horizon + 0.0025, mu);
}

vec3 skyGlow(float h, float mu) {
  float v = sqrt(clamp(h / AIR, 0.0, 1.0));
  vec3 t = texture(uMultiscatter, (vec2(mu * 0.5 + 0.5, v) * 31.0 + 0.5) / 32.0).rgb;
  return t * t * 0.125;
}

float hg(float c, float g) {
  return (1.0 - g * g) / (4.0 * PI * pow(max(1e-4, 1.0 + g * g - 2.0 * g * c), 1.5));
}

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

// In-scattered light and transmittance along o + d * [0, reach].
void air(vec3 o, vec3 d, vec3 sun, float reach, bool ground, int steps, float jitter, out vec3 light, out vec3 through) {
  light = vec3(0.0);
  through = vec3(1.0);
  vec2 shell = sphere(o, d, R + AIR);
  float t0 = max(shell.x, 0.0), t1 = min(shell.y, reach);
  if (t1 <= t0) return;
  // Crowd the samples around the lowest point of the ray, where the air is.
  float low = clamp(-dot(o, d) / dot(d, d), t0, t1);
  float split = (low - t0) / (t1 - t0);
  float c = dot(normalize(d), sun);
  float rayleigh = 3.0 / (16.0 * PI) * (1.0 + c * c);
  float mie = mix(hg(c, 0.78), hg(c, -0.2), 0.08);
  float before = t0;
  for (int i = 0; i < steps; i++) {
    float u = float(i + 1) / float(steps);
    float x = u < split ? (split - u) / split : (u - split) / max(1e-5, 1.0 - split);
    float t = u < split ? low - (low - t0) * x * x : low + (t1 - low) * x * x;
    float dt = t - before;
    vec3 p = o + d * (before + dt * jitter);
    before = t;
    float r = length(p), h = max(0.0, r - R), mu = dot(p, sun) / r;
    float dr = exp(-h / 8.0), dm = exp(-h / 1.2);
    vec3 sr = RAYLEIGH * dr;
    float sm = 3.996e-3 * dm;
    vec3 e = sr + 4.44e-3 * dm + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
    vec3 s = (sr * rayleigh + sm * mie) * sunThrough(h, mu) + (sr + sm) * skyGlow(h, mu);
    vec3 pass = exp(-e * dt);
    light += through * s * (1.0 - pass) / max(e, vec3(1e-7));
    through *= pass;
  }
  light *= SUN;
}

vec3 film(vec3 light) { return 1.0 - exp(-light); }

// ---- the selected place's cloud deck, in its own east-north-up frame
float region(vec2 e) { return uLocal * (1.0 - smoothstep(28.0, 78.0, length(e))); }

float cloud(vec3 e, float h, bool fine) {
  float rise = (h - uBase) / (uTop - uBase);
  if (rise <= 0.0 || rise >= 1.0) return 0.0;
  float here = region(e.xy);
  if (here <= 0.0) return 0.0;
  vec3 p = vec3(e.xy - vec2(uWind, uWind * 0.35), h * 1.25);
  float weather = textureLod(uVolume, p * vec3(0.021, 0.021, 0.0) + 0.37, 0.0).g - 0.48;
  // The volume repeats every seven kilometres, which looks like wallpaper from
  // a plane. Cut it at a slant, so that every copy shows another slice.
  p.z += dot(p.xy, vec2(0.755, 0.570));
  float cover = clamp(uCover + weather * (1.0 - abs(uCover * 2.0 - 1.0)) * 0.8, 0.0, 1.0) * here;
  float edge = mix(0.70, -0.04, cover) + 0.24 * rise * rise;
  float shape = textureLod(uVolume, p * 0.15, fine ? 0.0 : 1.0).r;
  float d = clamp((shape - edge) / 0.30, 0.0, 1.0);
  d *= smoothstep(0.0, 0.10, rise) * (1.0 - smoothstep(0.62, 1.0, rise));
  if (d <= 0.0 || !fine) return d * 0.8;
  // Hard, bubbling tops and ragged bases: erode less as the cloud rises.
  float lump = textureLod(uVolume, p * vec3(0.52, 0.52, 0.6) + 0.3, 0.0).r;
  float wisp = textureLod(uVolume, p * vec3(1.21, 1.21, 1.4), 0.0).g;
  float bite = (1.0 - lump) * 0.62 + (1.0 - wisp) * 0.38;
  return clamp(d - bite * mix(0.95, 0.62, rise) * (1.0 - d), 0.0, 1.0);
}

vec3 toEnu(vec3 world) { return vec3(dot(world, uEast), dot(world, uNorth), dot(world, uUp)); }

vec3 sunDirection(vec3 cam) { return normalize(mix(normalize(cam), czm_sunDirectionWC, uSunLit)); }

// Distance to the drawn surface in kilometres; the sky reads as 1e9.
//
// The depth of the scene does not hold the ground. Cesium wipes the globe out
// of it, so that no pin or model is buried in a hill, and draws a plane through
// the horizon instead, about twice as far away as the ground. The globe's own
// depth is kept apart, in uGround. The nearer of the two is what one sees.
//
// From orbit terrain is under a pixel tall. Use the ellipsoid itself there.
float reach(vec2 uv, float height, bool ground, float ellipsoid) {
  if (height > 200.0) return ground ? ellipsoid : 1e9;
  float drawn = texture(depthTexture, uv).r, land = czm_unpackDepth(texture(uGround, uv));
  // Pins are drawn on the near plane. The ground behind them is what counts.
  if (drawn <= 0.0) drawn = 1.0;
  float depth = land > 0.0 ? min(land, drawn) : drawn;
  if (depth >= 1.0) return 1e9;
  vec4 e = czm_windowToEyeCoordinates(uv * czm_viewport.zw + czm_viewport.xy, depth);
  float far = length(e.xyz / e.w) * 0.001;
  // Where a tile is still missing there is only the plane.
  return ground && land <= 0.0 ? min(far, ellipsoid) : far;
}

vec3 rayAt(vec2 uv) {
  vec4 e = czm_inverseProjection * vec4(uv * 2.0 - 1.0, 0.5, 1.0);
  return normalize(czm_inverseViewRotation * normalize(e.xyz / e.w));
}
`;

/** Half resolution. Premultiplied colour, already seen through the air in
 * front of it, and opacity. */
export const CLOUD_PASS = SKY_COMMON + /* glsl */ `
uniform int uCloudSteps, uLightSteps;
uniform float uBanks;

// Illustrative global weather for the orbital view. Bands follow the usual
// climatology: a cloudy equator, clear subtropics and mid-latitude storms.
float bank(vec3 n, float lod) {
  vec3 q = n * 0.5 + vec3(uWind * 0.0004, 0.0, 0.0);
  vec3 swirl = vec3(textureLod(uVolume, q * 1.3, lod + 1.0).g, textureLod(uVolume, q.zxy * 1.3 + 0.4, lod + 1.0).g, 0.5) - 0.5;
  q += swirl * vec3(0.16, 0.16, 0.05);
  float lat = asin(clamp(n.z, -1.0, 1.0));
  float big = textureLod(uVolume, q * vec3(0.55, 0.55, 0.9) + 0.21, lod).g;
  // The rain belt wanders and breaks up instead of ringing the planet.
  float belt = lat - 0.09 - (big - 0.48) * 0.5;
  float away = abs(lat);
  float band = 0.10 * exp(-belt * belt * 95.0) + 0.09 * exp(-pow(away - 0.95, 2.0) * 9.0) - 0.07 * exp(-pow(away - 0.42, 2.0) * 22.0);
  float mid = textureLod(uVolume, q * vec3(1.9, 1.9, 2.9), lod).g;
  float small = textureLod(uVolume, q * 6.3 + 0.6, lod).g;
  float fine = textureLod(uVolume, q * 19.0, lod).g;
  float tiny = textureLod(uVolume, q * 57.0, lod).g;
  float d = big * 0.40 + mid * 0.27 + small * 0.16 + fine * 0.10 + tiny * 0.07 + band;
  return pow(smoothstep(0.50, 0.72, d), 1.25);
}

void main() {
  vec2 uv = v_textureCoordinates;
  vec3 camera = czm_viewerPositionWC * 0.001;
  vec3 o = squash(camera), ray = rayAt(uv), d = squash(ray);
  vec3 sun = sunDirection(camera);
  float height = length(o) - R;
  vec2 earth = sphere(o, d, R);
  bool ground = earth.y > 0.0 && earth.x > 0.0;
  float far = reach(uv, height, ground, earth.x);
  float noise = dither(gl_FragCoord.xy);
  out_FragColor = vec4(0.0);

  if (uBanks > 0.0) {
    vec2 deck = sphere(o, d, R + 7.0);
    if (deck.y > 0.0 && deck.x > 0.0) {
      vec3 n = (o + d * deck.x) / (R + 7.0);
      float mu = dot(n, sun);
      float a = bank(n, 0.0);
      // Shade by the cloud between here and the sun, which gives the decks relief.
      vec3 side = normalize(sun - n * mu + 1e-5);
      float ahead = bank(normalize(n + side * 0.006), 0.0);
      float relief = clamp(1.0 - 0.55 * ahead + 0.35 * a, 0.45, 1.1);
      vec3 lit = SUN / PI * (sunThrough(7.0, mu) * max(mu, 0.0) * relief * 0.42 + skyGlow(7.0, mu) * 2.0);
      float shade = ground ? bank(normalize(n + side * 0.0035), 1.0) * 0.38 * smoothstep(0.0, 0.25, mu) : 0.0;
      float slant = clamp(dot(-ray, n) * 3.0, 0.0, 1.0);
      a *= uBanks * 0.78 * slant;
      vec3 front, through;
      air(o, d, sun, deck.x, true, 6, 0.5, front, through);
      vec3 colour = film(lit * through + front * 0.6) * a;
      out_FragColor = vec4(sqrt(colour), a + (1.0 - a) * shade * uBanks * slant);
    }
    return;
  }
  if (uLocal <= 0.0 || uCover <= 0.02) return;

  vec2 roof = sphere(o, d, R + uTop), floor_ = sphere(o, d, R + uBase);
  if (roof.y <= 0.0) return;
  float t0, t1;
  if (height < uBase) { t0 = floor_.y; t1 = roof.y; }
  else if (height > uTop) { t0 = roof.x; t1 = floor_.x > 0.0 ? floor_.x : roof.y; }
  else { t0 = 0.0; t1 = floor_.x > 0.0 ? floor_.x : roof.y; }
  if (ground) t1 = min(t1, earth.x);
  t1 = min(min(t1, far), t0 + 46.0);
  if (t1 <= t0) return;
  // Looking up is a short path; spend the full budget only on long ones.
  int steps = int(mix(float(uCloudSteps) * 0.55, float(uCloudSteps), smoothstep(3.0, 26.0, t1 - t0)));
  vec3 step_ = toEnu(ray), sunE = toEnu(sun);
  float c = dot(ray, sun);
  float through = 1.0, seen = 0.0, weight = 0.0;
  vec3 light = vec3(0.0);
  float before = 0.0;
  for (int i = 0; i < steps; i++) {
    // Short strides near the eye, where a skipped lump would be visible.
    float u = float(i + 1) / float(steps);
    float next = (t1 - t0) * mix(u, u * u, 0.62);
    float dt = next - before;
    float t = t0 + before + dt * noise;
    before = next;
    vec3 e = uCamEnu + step_ * t;
    vec3 p = o + d * t;
    float r = length(p), h = r - R;
    float density = cloud(e, h, true);
    if (density <= 0.0) continue;
    float mu = dot(p, sun) / r;
    float depth = 0.0, stride = 0.09;
    vec3 q = e;
    float qh = h;
    for (int j = 0; j < uLightSteps; j++) {
      q += sunE * stride;
      qh += mu * stride;
      depth += cloud(q, qh, false) * stride;
      stride *= 1.75;
    }
    depth *= 16.0;
    float direct = 0.0, a = 1.0;
    for (int k = 0; k < 3; k++) {
      direct += a * exp(-depth * a) * mix(hg(c, 0.72 * a), hg(c, -0.18 * a), 0.35);
      a *= 0.46;
    }
    float rise = (h - uBase) / (uTop - uBase);
    vec3 lit = SUN * (sunThrough(h, mu) * direct * 2.3 + skyGlow(h, mu) * mix(0.7, 1.7, rise));
    vec3 bolt = e - uFlashAt;
    lit += vec3(0.62, 0.74, 1.0) * uFlash * 3.2 * exp(-dot(bolt, bolt) * 0.035);
    float pass = exp(-density * 17.0 * dt);
    light += through * lit * (1.0 - pass);
    seen += t * through * (1.0 - pass);
    weight += through * (1.0 - pass);
    through *= pass;
    if (through < 0.02) break;
  }
  if (weight <= 0.001) return;
  float a = 1.0 - through;
  float distance_ = seen / weight;
  vec3 front, pass;
  air(o, d, sun, distance_, false, 6, 0.5, front, pass);
  vec3 colour = film(light / a * pass + front);
  // Weather must not hide the map. Where the deck lies in front of the ground,
  // also for an eye in the middle of it, cap its opacity and leave a window
  // over the place itself. In front of the sky draw all of it.
  float down = ground ? smoothstep(0.02, 0.3, dot(-ray, normalize(o))) : 0.0;
  float above = max(down, smoothstep(uBase, uTop + 1.5, height));
  vec2 foot = (uCamEnu + step_ * (ground ? earth.x : distance_)).xy;
  float window_ = mix(1.0, 0.12 + 0.88 * smoothstep(2.0, 11.0, length(foot)), above);
  a *= mix(1.0, 0.58, above) * window_;
  out_FragColor = vec4(sqrt(colour * a), a);
}
`;

/** Full resolution: haze over the drawn scene, the physical sky behind it,
 * night lights, sun glint, ground fog, then the cloud pass over the top. */
export const COMPOSITE_PASS = SKY_COMMON + /* glsl */ `
uniform sampler2D uClouds;
uniform sampler2D uEarth;
uniform float uFog, uPixel, uDim, uSite;

float mask(vec3 n, float t, float half_) {
  float lon = atan(n.y, n.x), lat = asin(clamp(n.z, -1.0, 1.0));
  // Choose the mip by hand. Implicit derivatives draw a seam at 180 degrees.
  float lod = log2(max(1.0, t * uPixel / 19.6));
  return textureLod(uEarth, vec2(lon / (2.0 * PI) + 0.5, half_ + (lat / PI + 0.5) * 0.5), lod).r;
}

void main() {
  vec2 uv = v_textureCoordinates;
  vec3 camera = czm_viewerPositionWC * 0.001;
  vec3 o = squash(camera), ray = rayAt(uv), d = squash(ray);
  vec3 sun = sunDirection(camera);
  float height = length(o) - R;
  vec4 source = texture(colorTexture, uv);
  // Pins and names are drawn on the near plane, over everything. No air and
  // no cloud lies in front of them.
  if (texture(depthTexture, uv).r <= 0.0) { out_FragColor = source; return; }
  vec3 scene = pow(source.rgb, vec3(2.2));
  vec2 earth = sphere(o, d, R);
  bool ground = earth.y > 0.0 && earth.x > 0.0;
  float far = reach(uv, height, ground, earth.x);
  bool surface = far < 1e8;
  // An unloaded tile is still the planet, never a hole full of sky.
  if (!surface && ground) far = earth.x;

  vec3 light, through;
  float noise = dither(gl_FragCoord.xy);
  air(o, d, sun, far, ground, uAirSteps, 0.5 + (noise - 0.5) * 0.35, light, through);

  if (surface || ground) {
    vec3 p = o + d * far;
    vec3 n = normalize(p);
    float mu = dot(n, sun);
    float orbit = smoothstep(120.0, 520.0, height);
    if (orbit > 0.0) {
      float water = mask(n, far, 0.0);
      if (water > 0.01 && mu > 0.0) {
        vec3 half_ = normalize(sun - ray);
        float nh = max(dot(n, half_), 0.0);
        // Cox-Munk slope variance for a moderate breeze.
        float slope = (1.0 - nh * nh) / max(nh * nh, 1e-4);
        float glint = exp(-slope / 0.036) / (4.0 * PI * 0.036 * nh * nh * nh * nh * max(0.2, dot(n, -ray)));
        float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(half_, -ray), 0.0), 5.0);
        scene += sunThrough(0.0, mu) * vec3(1.0, 0.95, 0.86) * min(glint * fresnel * 6.0 * mu, 0.8) * water * orbit;
      }
      float dark = smoothstep(0.02, -0.16, mu) * uSunLit;
      if (dark > 0.0) {
        float lamps = mask(n, far, 0.5);
        scene += vec3(1.0, 0.66, 0.34) * lamps * (0.35 + lamps) * 1.5 * dark * orbit;
      }
    }
    if (uLocal > 0.0) {
      vec3 e = uCamEnu + toEnu(ray) * far;
      vec3 s = toEnu(sun);
      if (s.z > 0.06 && uCover > 0.02) {
        float shade = 0.0;
        for (int i = 1; i <= 3; i++) {
          float h = mix(uBase, uTop, float(i) * 0.22);
          shade += cloud(e + s * ((h - max(0.0, length(p) - R)) / s.z), h, false);
        }
        scene *= mix(1.0, 0.52, (1.0 - exp(-shade * 1.9)) * smoothstep(0.06, 0.22, s.z));
      }
      scene *= mix(1.0, uDim, region(e.xy));
    }
    // Satellite imagery already holds one vertical path of haze, so add little
    // when looking straight down and the full amount toward the horizon.
    float slant = clamp(dot(-ray, n), 0.0, 1.0);
    float share = mix(0.78, 0.42, smoothstep(12.0, 300.0, height)) * mix(1.0, 0.22, slant * slant * (3.0 - 2.0 * slant));
    scene = scene * mix(vec3(1.0), through, share) + film(light) * share * (1.0 - scene * 0.6);
  } else {
    // Daylight drowns the stars, not the sun or moon.
    float disc = max(smoothstep(0.9975, 0.9996, dot(ray, sun)) * uSunLit,
      smoothstep(0.9990, 0.9999, dot(ray, normalize(czm_inverseViewRotation * czm_moonDirectionEC))));
    float glare = exp(-dot(light, vec3(14.0)));
    scene = scene * through * max(glare, disc);
    vec3 air_ = film(light);
    scene = scene + air_ * (1.0 - scene);
  }
  vec2 px = 1.0 / vec2(textureSize(uClouds, 0));
  // Nine taps cancel the 3x3 period of the interleaved gradient noise.
  vec4 cover = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 tap = texture(uClouds, uv + px * vec2(x, y));
    cover += vec4(tap.rgb * tap.rgb, tap.a) / 9.0;
  }
  scene = scene * (1.0 - cover.a) + cover.rgb;
  if (uLocal > 0.0) {
    float rise = dot(normalize(o), ray), mu = dot(normalize(o), sun);
    vec3 grey = film(SUN * (skyGlow(0.1, mu) * 1.5 + sunThrough(0.1, mu) * 0.045) * (1.0 - 0.68 * uCover));
    // Cloud lit only by the blue sky dome still looks grey under a full deck.
    float over = smoothstep(0.55, 0.95, uCover);
    if (!surface && !ground) {
      float tone = dot(scene, vec3(0.2126, 0.7152, 0.0722));
      float under = smoothstep(uTop + 2.0, uBase, height);
      scene = mix(scene, mix(vec3(tone), grey, 0.25), over * under * uLocal * 0.6);
      // The marched deck ends 80 km out. Carry an overcast on to the horizon,
      // and let real fog hide the sky as well.
      float veil = max(exp(-max(0.0, rise) * 9.0) * over, exp(-max(0.0, rise) * 2.2) * smoothstep(0.1, 0.3, uFog));
      scene = mix(scene, grey, veil * under * uLocal);
    } else {
      // The same murk closes over the far ground, so the horizon has no seam.
      scene = mix(scene, grey, over * smoothstep(25.0, 90.0, far) * smoothstep(uTop + 2.0, uBase, height) * uLocal);
    }
    if (uFog > 0.0) {
      // Exponential ground fog, integrated in closed form along the ray. It
      // ends at the height of the place: below that it would grow without end
      // and hide the map from everybody who looks down on it.
      float path = min(far, 40.0);
      if (rise < 0.0) path = min(path, max(0.1, height - uSite) / -rise);
      float k = rise / 0.35;
      float depth = exp(-max(0.0, height - uSite) / 0.35) * (abs(k * path) < 1e-3 ? path : (1.0 - exp(-clamp(k * path, -30.0, 60.0))) / k);
      scene = mix(scene, grey, (1.0 - exp(-uFog * max(0.0, depth))) * uLocal);
    }
  }
  // Break up eight-bit banding in the wide, smooth gradients.
  out_FragColor = vec4(pow(max(scene, 0.0), vec3(1.0 / 2.2)) + (noise - 0.5) / 255.0, source.a);
}
`;
