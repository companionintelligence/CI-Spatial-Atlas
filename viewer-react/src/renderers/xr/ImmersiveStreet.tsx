import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { BackSide, CanvasTexture, Group, LinearMipmapLinearFilter, MathUtils, Mesh, Quaternion, Raycaster, RepeatWrapping, SRGBColorSpace } from 'three';
import { cue } from '../../story/sound.js';
import { ActionCard } from './ActionCard.js';
import { facing, follow, type Follower } from './headFrame.js';
import { streetButtons } from './journeyPlayback.js';
import { CARD_M_PER_PX, drawInfoCard } from './labelCard.js';
import { hearsInput, type RayInput } from './rayInput.js';
import { nextStreet, streetClient, StreetError, type StreetFailure, type StreetMeta, type StreetTarget } from './streetTiles.js';
import { STREET_PHOTO_M } from './worldTransform.js';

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
  rays?: RayInput;
  /** There are controllers, so the rows also name their buttons. */
  buttons?: boolean;
}
type Shot = { map: CanvasTexture; meta: StreetMeta };

/** How far in front of the head the cards hang, and how far below eye level once there is a picture to see. */
const AWAY = 1.25;
const BELOW = -0.5;

/** A card left (-1) or right (1) of the middle one. */
function Panel({ heading, lines, side, report }: {
  heading: string; lines: string[]; side: -1 | 1; report?: string;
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
  const height = card.height * CARD_M_PER_PX;
  const width = height * card.aspect;
  return <mesh ref={face} name={report ? 'atlas-street-report' : 'atlas-street-hud'}
    position={[side * (0.26 + width / 2), BELOW, -AWAY]} renderOrder={80} frustumCulled={false}>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial map={card.texture} transparent toneMapped={false} depthTest={false} depthWrite={false}/>
  </mesh>;
}

/** Eye-centred photo sphere. Turning one's head changes the view. Moving the
 * headset does not translate through the photograph. No synthetic depth. */
export function ImmersiveStreet({ lat, lon, session, leave, browser, rays, buttons = false }: Props) {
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
  /** Which way the head faces, clockwise like a compass, in radians. */
  const heading = useRef(0);
  const follower = useRef<Follower>({ yaw: null, turning: false });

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
      if (hearsInput(session)) cue('arrive');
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

  const startOver = () => go({ lat, lon });
  /** Along the street, the way the head faces (1) or away from it (-1). */
  const step = (direction: number) => {
    if (loading || !shot) return;
    const { links, position, panoId } = shot.meta;
    const towards = MathUtils.radToDeg(heading.current - (north.current ?? 0)) + (direction < 0 ? 180 : 0);
    if (!links.length) {
      setLoading(true);
      go({ ...(position ?? { lat, lon }), findRoad: { heading: towards, exclude: panoId } });
      return;
    }
    const link = nextStreet(links, towards);
    setDeadEnd(!link);
    if (link) { setLoading(true); go({ panoId: link.panoId }); }
  };

  useFrame((state, delta, frame) => {
    const base = state.gl.xr.getReferenceSpace();
    const head = base && frame?.getViewerPose(base)?.transform;
    if (!head || !root.current || !hud.current || !sphere.current) return;
    root.current.position.copy(head.position);
    const yaw = facing(quat.copy(head.orientation), -heading.current);
    heading.current = -yaw;
    hud.current.rotation.y = follow(follower.current, yaw, delta);
    if (shot && north.current === null) north.current = heading.current - MathUtils.degToRad(shot.meta.heading);
    sphere.current.rotation.set(
      MathUtils.degToRad(90 - (shot?.meta.tilt ?? 90)),
      -(north.current ?? 0) - MathUtils.degToRad(shot?.meta.heading ?? 0),
      MathUtils.degToRad(shot?.meta.roll ?? 0), 'YXZ',
    );

    // What is down under a system menu has to come up before it counts here.
    if (!hearsInput(session)) { held.current = true; return; }
    const { close, step: along, turn } = streetButtons(session.inputSources);
    if (!close && !along && !turn) { held.current = false; return; }
    if (held.current) return;
    held.current = true;
    if (close) leave();
    else if (loading) return;
    else if (along && !shot) {
      if (along > 0 && browser) browser();
      else startOver();
    } else if (turn && north.current !== null) {
      north.current -= turn * Math.PI / 6;
      setDeadEnd(false);
    } else if (along) step(along);
  }, -98);

  const meta = shot?.meta;
  const button = (name: string) => buttons ? name : undefined;
  const back = { label: 'Back to Earth', button: button('A / X'), run: leave };
  const status = loading ? 'Loading Street View…' : issue ? failures[issue] :
    !meta?.links.length ? 'No street leads on from here' : deadEnd ? 'Turn to face the street' :
    buttons ? 'Stick to step or turn' : 'Look the way you want to go';
  const actions = !meta
    ? loading ? [back] : [
      { label: 'Try again', button: button('Y'), run: startOver },
      ...(browser ? [{ label: 'Open the browser and leave VR', button: button('B'), run: browser }] : []),
      back,
    ] : [
      back,
      { label: meta.links.length ? 'Step forward' : 'Find a nearby street', button: button('B'), run: () => step(1) },
      ...(meta.links.length ? [{ label: 'Step back', button: button('Y'), run: () => step(-1) }] : []),
    ];
  return <group ref={root} name="atlas-street-room" userData={{ ready: !!shot, loading }}>
    <group ref={sphere}>
      {shot && <mesh name="atlas-street-panorama" scale={[-1, 1, 1]} frustumCulled={false}>
        <sphereGeometry args={[STREET_PHOTO_M, 96, 64, Math.PI / 2]} />
        <meshBasicMaterial map={shot.map} side={BackSide} toneMapped={false} depthWrite={false}/>
      </mesh>}
    </group>
    <group ref={hud}>
      <group position={[0, meta ? BELOW : -0.12, -AWAY]}>
        <ActionCard heading={status} actions={actions} rays={rays} order={60} renderOrder={80} minWidth={340} />
      </group>
      {meta && <>
        <Panel heading="Google Maps" lines={[meta.copyright, 'Street View' + (meta.date ? ' · ' + meta.date : '')]} side={-1} />
        <Panel heading="Report a problem" lines={['with this image ↗']} side={1} report={meta.reportProblemLink}/>
      </>}
    </group>
  </group>;
}
