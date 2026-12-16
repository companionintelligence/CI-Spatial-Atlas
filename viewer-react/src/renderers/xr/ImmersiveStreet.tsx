import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { BackSide, CanvasTexture, Group, LinearMipmapLinearFilter, MathUtils, Mesh, Quaternion, Raycaster, RepeatWrapping, SRGBColorSpace, Vector3 } from 'three';
import { cue } from '../../story/sound.js';
import { drawInfoCard } from './labelCard.js';
import { nextStreet, streetClient, StreetError, type StreetFailure, type StreetMeta, type StreetTarget } from './streetTiles.js';

const failures: Record<StreetFailure, string> = {
  access: 'Street View tiles are unavailable',
  coverage: 'No panorama nearby',
  quota: 'Daily imagery limit reached',
  network: 'Could not load the street',
  timeout: 'Street View took too long',
};

interface Props {
  lat: number; lon: number; session: XRSession; leave: () => void;
  browser?: () => void;
}
type Shot = { map: CanvasTexture; meta: StreetMeta };

function Panel({ heading, lines, width, x, y, report }: {
  heading: string; lines: string[]; width: number; x: number; y: number; report?: string;
}) {
  const face = useRef<Mesh>(null);
  const label = JSON.stringify(lines);
  const card = useMemo(() => drawInfoCard(heading, lines), [heading, label]);
  useEffect(() => () => card.texture.dispose(), [card]);
  const gl = useThree(s => s.gl);
  useEffect(() => {
    const session = gl.xr.getSession();
    if (!session || !report) return;
    const hit = new Raycaster();
    const select = (e: XRInputSourceEvent) => {
      const base = gl.xr.getReferenceSpace();
      const ray = base && e.frame.getPose(e.inputSource.targetRaySpace, base);
      if (!ray || !face.current) return;
      const { position: p, orientation: q } = ray.transform;
      hit.ray.origin.set(p.x,p.y,p.z);
      hit.ray.direction.set(0,0,-1).applyQuaternion(new Quaternion(q.x,q.y,q.z,q.w));
      if (hit.intersectObject(face.current, false).length) window.open(report, '_blank', 'noopener,noreferrer');
    };
    session.addEventListener('select', select);
    return () => session.removeEventListener('select', select);
  }, [gl, report]);
  return <mesh ref={face} name={report ? 'atlas-street-report' : 'atlas-street-hud'}
    position={[x, y, -1.25]} renderOrder={80} frustumCulled={false}>
    <planeGeometry args={[width, width / card.aspect]} />
    <meshBasicMaterial map={card.texture} transparent toneMapped={false} depthTest={false} depthWrite={false}/>
  </mesh>;
}

/** Eye-centred photo sphere. Turning one's head changes the view. Moving the
 * headset does not translate through the photograph. No synthetic depth. */
export function ImmersiveStreet({ lat, lon, session, leave, browser }: Props) {
  const gl = useThree(s => s.gl);
  const client = useMemo(() => streetClient(), [session]);
  const [target, go] = useState<StreetTarget>({ lat, lon });
  const [shot, setShot] = useState<Shot>();
  const [issue, fail] = useState<StreetFailure>();
  const [loading, setLoading] = useState(true);
  const [deadEnd, setDeadEnd] = useState(false);
  const root = useRef<Group>(null);
  const sphere = useRef<Group>(null);
  const hud = useRef<Group>(null);
  const north = useRef<number | null>(null);
  const held = useRef(true);
  const quat = useMemo(() => new Quaternion(), []);
  const forward = useMemo(() => new Vector3(), []);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = window.setTimeout(cancel, 20_000);
    session.addEventListener('end', cancel);
    setLoading(true);
    fail(undefined);
    setDeadEnd(false);
    // StrictMode tears down its first mount before this microtask.
    void Promise.resolve().then(async () => {
      if (!live) return;
      const { meta, canvas } = await client(target, controller.signal, gl.capabilities.maxTextureSize);
      if (!live || controller.signal.aborted) { canvas.width = 0; return; }
      const map = new CanvasTexture(canvas);
      map.colorSpace = SRGBColorSpace;
      map.minFilter = LinearMipmapLinearFilter;
      map.wrapS = RepeatWrapping;
      map.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
      setShot({ meta, map });
      cue('arrive');
    }).catch(error => {
      if (live) fail(controller.signal.aborted ? 'timeout' : error instanceof StreetError ? error.kind : 'network');
    }).finally(() => {
      window.clearTimeout(timer);
      if (live) setLoading(false);
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
      session.removeEventListener('end', cancel);
      cancel();
    };
  }, [client, target, gl, session]);
  useEffect(() => () => {
    if (shot) { shot.map.dispose(); shot.map.image.width = 0; }
  }, [shot]);

  useFrame((state, _dt, frame) => {
    const base = state.gl.xr.getReferenceSpace();
    const pose = base && frame?.getViewerPose(base);
    if (!pose || !root.current || !hud.current || !sphere.current) return;
    const { position: p, orientation: q } = pose.transform;
    root.current.position.set(p.x,p.y,p.z);
    quat.set(q.x,q.y,q.z,q.w);
    hud.current.quaternion.copy(quat);
    forward.set(0,0,-1).applyQuaternion(quat);
    const yaw = Math.atan2(forward.x, -forward.z);
    if (shot && north.current === null) north.current = yaw - MathUtils.degToRad(shot.meta.heading);
    sphere.current.rotation.set(
      MathUtils.degToRad(90 - (shot?.meta.tilt ?? 90)),
      -(north.current ?? 0) - MathUtils.degToRad(shot?.meta.heading ?? 0),
      MathUtils.degToRad(shot?.meta.roll ?? 0), 'YXZ',
    );

    let close = false, step = 0, turn = 0;
    for (const input of session.inputSources) {
      const pad = input.gamepad;
      if (!pad) continue;
      const x = pad.axes[2] ?? pad.axes[0] ?? 0;
      const y = pad.axes[3] ?? pad.axes[1] ?? 0;
      if (pad.buttons[4]?.pressed) close = true;
      if (pad.buttons[5]?.pressed) step = input.handedness === 'left' ? -1 : 1;
      else if (Math.abs(y) > 0.7 && Math.abs(y) > Math.abs(x)) step = y < 0 ? 1 : -1;
      else if (Math.abs(x) > 0.7) turn = Math.sign(x);
    }
    if (!close && !step && !turn) { held.current = false; return; }
    if (held.current) return;
    held.current = true;
    if (close) { leave(); return; }
    if (loading) return;
    if (step && issue && !shot) {
      if (step > 0 && browser) browser();
      else go({ lat, lon });
    } else if (turn && north.current !== null) {
      north.current -= turn * Math.PI / 6;
      setDeadEnd(false);
    } else if (step && shot) {
      const heading = MathUtils.radToDeg(yaw - (north.current ?? 0)) + (step < 0 ? 180 : 0);
      if (!shot.meta.links.length) {
        setLoading(true);
        go({ ...(shot.meta.position ?? { lat, lon }), findRoad: { heading, exclude: shot.meta.panoId } });
        return;
      }
      const link = nextStreet(shot.meta.links, heading);
      setDeadEnd(!link);
      if (link) { setLoading(true); go({ panoId: link.panoId }); }
    }
  }, -98);

  const meta = shot?.meta;
  const status = loading ? 'Loading Street View…' : issue ? failures[issue] :
    !meta?.links.length ? 'B  Find a nearby street' : deadEnd ? 'Turn to face the street' : 'Stick to step or turn';
  return <group ref={root} name="atlas-street-room" userData={{ ready: !!shot, loading }}>
    <group ref={sphere}>
      {shot && <mesh name="atlas-street-panorama" scale={[-1, 1, 1]} frustumCulled={false}>
        <sphereGeometry args={[80, 96, 64, Math.PI / 2]} />
        <meshBasicMaterial map={shot.map} side={BackSide} toneMapped={false} depthWrite={false}/>
      </mesh>}
    </group>
    <group ref={hud}>
      {!meta ? <Panel heading={status} width={0.88} x={0} y={-0.12}
        lines={issue ? [browser ? 'B  Open browser and leave VR' : 'B  Retry', 'Y  Retry   ·   A / X  Back to Earth'] : ['A / X  Cancel']} /> :
        <>
          <Panel heading={status} lines={['A / X  Back to Earth']} x={0} y={-0.48} width={0.49} />
          <Panel heading="Google Maps" lines={[meta.copyright, 'Street View' + (meta.date ? ' · ' + meta.date : '')]} x={-0.54} y={-0.49} width={0.46} />
          <Panel heading="Report a problem" lines={['with this image ↗']} x={0.54} y={-0.49} width={0.43} report={meta.reportProblemLink}/>
        </>}
    </group>
  </group>;
}
