import { useEffect, useRef, useState } from 'react';
import { loadCesium } from '../cesiumRuntime.js';
import { Review } from './Review.js';
import type { MapProps } from './Plan.js';

type Viewer = ReturnType<typeof import('./globe.js').showGlobe>;

let runtime: Promise<void> | undefined;
function Globe(props: MapProps) {
  const div = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const viewer = useRef<Viewer | null>(null);
  const [status, setStatus] = useState('Opening the local globe…');
  useEffect(() => {
    latest.current = props;
    viewer.current?.update(props.mode, props.thingId);
  }, [props]);
  useEffect(() => {
    let closed = false;
    void (runtime ??= loadCesium().catch(error => { runtime = undefined; throw error; })).then(() => import('./globe.js')).then(({ showGlobe }) => {
      if (closed || !div.current) return;
      const { replay, mode, thingId } = latest.current;
      viewer.current = showGlobe(div.current, replay, mode, thingId, id => latest.current.select(id));
      setStatus('');
    }).catch(() => {
      if (!closed) setStatus('The globe is unavailable here. Switch to the room plan to review both visits.');
    });
    return () => {
      closed = true;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);
  return <>
    {status && <p role="status">{status}</p>}
    <div ref={div} style={{ height: 'clamp(330px, 45vh, 570px)', position: 'relative', overflow:'hidden', borderRadius:12 }} />
  </>;
}
export function AtlasReplay() {
  return <Review Globe={Globe} />;
}
