import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BackSide, DataTexture, FrontSide, LinearFilter, LinearMipmapLinearFilter, type Material, Mesh, RedFormat, RepeatWrapping, type Texture, Vector3 } from 'three';
import { EARTH_RADIUS_M } from './worldTransform.js';
import { skyRadius } from './skyShell.js';

const POLAR_RATIO = 6_356_752.314245 / EARTH_RADIUS_M;

export function weatherUniforms() {
  return {
    uAtlasSun: { value: new Vector3() },
    uAtlasPlace: { value: new Vector3() },
    uAtlasEye: { value: new Vector3() },
    uAtlasCloud: { value: 0 },
    uAtlasMeters: { value: 1 },
    uAtlasHeight: { value: 1e7 },
    uAtlasDrift: { value: 0 },
    uNoise: { value: null as Texture | null },
    uEarthMask: { value: null as Texture | null },
  };
}

/** The orbital cloud banks, shared with the ground shader so that the shadows
 * match the clouds above them. `p` is equirectangular and already drifted. */
export const ORBIT_CLOUDS = /* glsl */`
  vec2 cloudPlane(vec3 n, float drift) {
    return vec2(atan(n.y, n.x) * 0.63662 - drift, asin(clamp(n.z, -1.0, 1.0)) * 0.92);
  }
  vec2 cloudWarp(sampler2D noise, vec2 p) {
    float swirl = texture2D(noise, p * vec2(1.0, 1.2)).r;
    return p * vec2(1.75, 3.6) + vec2(0.32, 0.19) * (swirl - 0.5);
  }
  float cloudBank(float density, float detail) { return smoothstep(0.52, 0.75, mix(density, detail, 0.25)); }
`;

// Tileable fractal density. This is illustrative weather, not an archived
// satellite mosaic. It is generated once, off the immersive frame loop.
export function cloudNoise() {
  const size = 256;
  const data = new Float32Array(size * size);
  let seed = 0x801997;
  for (let n = 8; n <= size; n *= 2) {
    const grid = new Float32Array(n * n);
    for (let i = 0; i < grid.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      grid[i] = seed / 4294967296;
    }
    const strength = 0.42 * (8 / n) ** 0.72;
    for (let y = 0; y < size; y++) {
      const v = y * n / size;
      const j = Math.floor(v);
      const b = (v - j) ** 2 * (3 - 2 * (v - j));
      const row = j * n;
      const next = ((j + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const u = x * n / size;
        const i = Math.floor(u);
        const k = (i + 1) % n;
        const a = (u - i) ** 2 * (3 - 2 * (u - i));
        const top = grid[row + i]! * (1 - a) + grid[row + k]! * a;
        const bottom = grid[next + i]! * (1 - a) + grid[next + k]! * a;
        const p = y * size + x;
        data[p] = data[p]! + strength * (top * (1 - b) + bottom * b);
      }
    }
  }
  const noise = new DataTexture(Uint8Array.from(data, value => Math.min(255, value * 252)), size, size, RedFormat);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.generateMipmaps = true;
  noise.minFilter = LinearMipmapLinearFilter;
  noise.magFilter = LinearFilter;
  noise.needsUpdate = true;
  return noise;
}

/** All normals and celestial directions here are Earth-fixed. The globe
 * group's rotation and the two eye cameras supply the player's viewpoint. */
export function WeatherSky({ uniforms, sky }: { uniforms: ReturnType<typeof weatherUniforms>; sky: boolean }) {
  const dome = useRef<Mesh>(null);
  const clouds = useRef<Mesh>(null);
  useFrame(({ camera }) => {
    if (dome.current) {
      dome.current.visible = uniforms.uAtlasHeight.value < 155_000;
      dome.current.position.copy(uniforms.uAtlasEye.value);
      dome.current.scale.setScalar(skyRadius(camera) * 1.65 * uniforms.uAtlasMeters.value);
    }
    if (clouds.current) {
      // Keep the real room visible in AR, including when inside the shell.
      clouds.current.visible = sky || uniforms.uAtlasHeight.value > 3500;
      // Only the near side of the shell, seen from above or from below.
      (clouds.current.material as Material).side = uniforms.uAtlasHeight.value > 3000 ? FrontSide : BackSide;
    }
  });
  return <>
    <mesh ref={clouds} rotation={[Math.PI / 2, 0, 0]} scale={[1, POLAR_RATIO, 1]} renderOrder={5}>
      <sphereGeometry args={[EARTH_RADIUS_M + 3000, 192, 96]} />
      <shaderMaterial uniforms={uniforms} transparent depthWrite={false}
        vertexShader={`
          varying vec3 earth;
          void main() {
            earth = vec3(normal.x, -normal.z, normal.y);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`}
        fragmentShader={`
          uniform sampler2D uNoise;
          uniform vec3 uAtlasSun, uAtlasPlace;
          uniform float uAtlasCloud, uAtlasDrift, uAtlasHeight;
          varying vec3 earth;
          ${ORBIT_CLOUDS}
          void main() {
            vec3 n = normalize(earth);
            // A small fade hides the transition through the cloud deck as the
            // viewer descends.
            float below = 1.0 - smoothstep(800.0, 2800.0, uAtlasHeight);
            float above = smoothstep(3100.0, 5400.0, uAtlasHeight);
            float side = above + below;
            if (side < 0.001) discard;
            float light = dot(n, uAtlasSun);
            float day = smoothstep(-0.15, 0.21, light);
            float dusk = 1.0 - smoothstep(0.0, 0.19, abs(light));
            vec2 p = cloudPlane(n, uAtlasDrift);
            float d = distance(n, uAtlasPlace) * 6371000.0;
            float local = 1.0 - smoothstep(48000.0, 140000.0, d);
            float nearby = 1.0 - smoothstep(26000.0, 260000.0, uAtlasHeight);
            vec2 q = cloudWarp(uNoise, p);
            float density = texture2D(uNoise, q).r;
            float detail = texture2D(uNoise, q * 4.0).r;
            float banks = cloudBank(density, detail);
            banks *= 1.0 - smoothstep(0.93, 1.0, abs(n.z));
            // The selected archive's estimate affects only its own region.
            // Preserve a clear patch above the pin and its immediate streets.
            vec2 small = p * vec2(103.0, 86.0);
            float fine = texture2D(uNoise, small).r;
            float cumulus = uAtlasCloud * smoothstep(0.65 - 0.35 * uAtlasCloud, 0.81, fine);
            float opening = mix(1.0, smoothstep(2600.0, 7300.0, d), above);
            float alpha = mix(0.52 * banks, 0.48 * cumulus * opening, local) * side;
            alpha *= 1.0 - nearby * (1.0 - local);
            vec3 sunlit = mix(vec3(0.46, 0.55, 0.64), vec3(1.0, 0.99, 0.96), mix(detail, fine, local));
            // One step toward the sun shades the far side of each bank.
            vec3 east = normalize(vec3(-n.y, n.x, 1e-5));
            vec2 toSun = vec2(dot(uAtlasSun, east), dot(uAtlasSun, cross(n, east)));
            float block = cloudBank(texture2D(uNoise, q + toSun * vec2(0.013, 0.027)).r, detail);
            sunlit *= mix(1.0, 0.62, block * (1.0 - 0.45 * max(light, 0.0)) * (1.0 - local));
            sunlit = mix(sunlit, vec3(1.0, 0.68, 0.44), dusk * 0.8);
            gl_FragColor = vec4(mix(vec3(0.10, 0.15, 0.24), sunlit, day), alpha);
          }`}
      />
    </mesh>
    {sky && <mesh ref={dome} frustumCulled={false} renderOrder={-1001}>
      <sphereGeometry args={[1, 32, 16]} />
      <shaderMaterial side={BackSide} uniforms={uniforms} transparent depthWrite={false}
        vertexShader={`
          varying vec3 direction;
          void main() {
            direction = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`}
        fragmentShader={`
          varying vec3 direction;
          uniform vec3 uAtlasSun, uAtlasEye, uAtlasPlace;
          uniform float uAtlasCloud, uAtlasHeight;
          void main() {
            vec3 ray = normalize(direction);
            vec3 up = normalize(uAtlasEye);
            float local = 1.0 - smoothstep(0.008, 0.026, distance(up, uAtlasPlace));
            float overcast = uAtlasCloud * local;
            float sunHeight = dot(uAtlasSun, up);
            float day = smoothstep(-0.19, 0.13, sunHeight);
            float dusk = 1.0 - smoothstep(0.0, 0.24, abs(sunHeight));
            float toward = max(0.0, dot(ray, uAtlasSun));
            float grazing = pow(1.0 - clamp(dot(ray, up), 0.0, 1.0), 2.8);
            vec3 zenith = mix(vec3(0.01, 0.025, 0.07), vec3(0.08, 0.30, 0.59), day);
            vec3 edge = mix(vec3(0.06, 0.10, 0.19), vec3(0.72, 0.85, 0.96), day);
            edge = mix(edge, vec3(1.0, 0.55, 0.31), dusk * (0.25 + 0.75 * toward));
            vec3 color = mix(zenith, edge, grazing);
            color += vec3(1.0, 0.76, 0.50) * (0.33 * pow(toward, 18.0) + 0.55 * pow(toward, 230.0)) * day;
            color = mix(color, vec3(0.60, 0.66, 0.74) * (0.24 + 0.76 * day), 0.6 * overcast);
            float fade = 1.0 - smoothstep(18000.0, 155000.0, uAtlasHeight);
            gl_FragColor = vec4(color, mix(0.27, 1.0, day) * fade);
          }`}
      />
    </mesh>}
  </>;
}
