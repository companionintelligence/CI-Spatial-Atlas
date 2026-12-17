import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { MathUtils, Mesh, Vector3 } from 'three';
import { particleField } from '../precipitation.js';
import type { HistoricalAtmospherePreset } from '../historicalAtmosphere.js';
import type { weatherUniforms } from './WeatherSky.js';

const UP = new Vector3(0, 1, 0);

/** One stereo draw, in metres relative to the viewer. Gravity follows the
 * tilted Earth. Keep the nearest metre and the outer atmosphere clear. */
export function LocalPrecipitation({ preset, uniforms }: {
  preset: HistoricalAtmospherePreset;
  uniforms: ReturnType<typeof weatherUniforms>;
}) {
  const mesh = useRef<Mesh>(null);
  const up = useMemo(() => new Vector3(), []);
  const simulation = useMemo(() => {
    const seeds: number[] = [], corners: number[] = [], points: number[] = [];
    for (const p of particleField(preset, 480_000)) {
      for (const [x, y] of [[-1,-1], [1,-1], [1,1], [1,1], [-1,1], [-1,-1]]) {
        points.push(p.x, p.y, p.phase / (Math.PI * 2));
        seeds.push(p.speed / 110, p.drift / 110, p.opacity);
        corners.push(x!, y!);
      }
    }
    return {
      motion: { value: 0 }, fade: { value: 0 }, snow: { value: preset.precipitation.kind === 'snow' },
      seeds: new Float32Array(seeds), points: new Float32Array(points), corners: new Float32Array(corners),
    };
  }, [preset]);
  const shader = useMemo(() => ({
    uTime: simulation.motion, uFade: simulation.fade, uSnow: simulation.snow,
  }), [simulation]);
  useFrame((_, delta) => {
    const effect = mesh.current;
    if (!effect) return;
    const eye = uniforms.uAtlasEye.value;
    up.copy(eye).normalize();
    const distance = up.distanceTo(uniforms.uAtlasPlace.value);
    const fade = (1 - MathUtils.smoothstep(distance, 0.005, 0.012)) *
      (1 - MathUtils.smoothstep(uniforms.uAtlasHeight.value, 1800, 34_000));
    effect.visible = fade > 0;
    if (!effect.visible) return;
    effect.position.copy(eye);
    effect.scale.setScalar(uniforms.uAtlasMeters.value);
    effect.quaternion.setFromUnitVectors(UP, up);
    simulation.motion.value += Math.min(0.05, delta);
    simulation.fade.value = fade;
  });
  return <mesh name="local-precipitation" ref={mesh} frustumCulled={false} renderOrder={3}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[simulation.points, 3]}/>
      <bufferAttribute attach="attributes-velocity" args={[simulation.seeds, 3]}/>
      <bufferAttribute attach="attributes-corner" args={[simulation.corners, 2]}/>
    </bufferGeometry>
    <shaderMaterial uniforms={shader} transparent depthWrite={false}
      vertexShader={`
        attribute vec3 velocity;
        attribute vec2 corner;
        uniform float uTime, uFade;
        uniform bool uSnow;
        varying float opacity;
        varying vec2 uvDrop;
        void main() {
          vec3 speed = vec3(velocity.y, -velocity.x, 0.);
          vec3 p = mod(position * 10. + speed * uTime, 10.) - 5.;
          if (uSnow) p.x += 0.18 * sin(uTime + position.z * 18.);
          float r = length(p);
          opacity = velocity.z * uFade * smoothstep(1., 1.8, r) * (1. - smoothstep(3.8, 5., r));
          vec4 centre = modelViewMatrix * vec4(p, 1.);
          vec3 fall = mat3(modelViewMatrix) * speed;
          vec2 side = vec2(-fall.y, fall.x) / max(0.0001, length(fall.xy));
          centre.xy += uSnow ? corner * 0.012 : corner.x * side * 0.004 + corner.y * fall.xy * 0.007;
          uvDrop = corner;
          gl_Position = projectionMatrix * centre;
        }
      `}
      fragmentShader={`
        varying float opacity;
        varying vec2 uvDrop;
        void main() {
          gl_FragColor = vec4(0.84, 0.92, 1., opacity * (1. - smoothstep(0.3, 1., length(uvDrop))));
        }
      `}/>
  </mesh>;
}
