/** The canvas both headset views draw in, joined to the session of their store. */
import type { ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { XR, type XRStore } from '@react-three/xr';

export function XRCanvas({ store, children }: { store: XRStore; children: ReactNode }) {
  return (
    <Canvas
      style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      dpr={[1, 1.75]}
      // `alpha` must be on at context-creation time: a canvas made without
      // it can never composite over passthrough, and the AR session then
      // shows a black rectangle where the room should be. Harmless in VR,
      // where the scene fills the frame anyway.
      gl={{ antialias: true, powerPreference: 'high-performance', alpha: true }}
      // `rotation` is load-bearing: without it R3F aims the default camera at
      // the scene origin, which here is the floor between the viewer's feet —
      // the globe sits in front of them at eye height and never enters the
      // frustum, so the scene renders black with nothing to explain it.
      //
      // Near/far are re-derived every frame from where the viewer is
      // (`depthRange`); these are only what the first frame uses.
      camera={{ fov: 62, near: 0.02, far: 400, position: [0, 1.6, 0], rotation: [0, 0, 0] }}
    >
      <XR store={store}>{children}</XR>
    </Canvas>
  );
}
