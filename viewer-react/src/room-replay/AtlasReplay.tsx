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
function Spatial(props:MapProps) {
  const host=useRef<HTMLDivElement>(null);
  const current=useRef(props);
  const active=useRef<ReturnType<typeof import('./spatial.js').showSpatial>|null>(null);
  const [message,setMessage]=useState('Loading 3D…');
  useEffect(()=>{
    current.current=props;
    active.current?.update(props.mode,props.thingId);
  },[props]);
  useEffect(()=>{
    let closed=false;
    const div=host.current!;
    const fail=()=>{if(!closed)setMessage('3D unavailable. Switch to the floor plan to continue.');};
    div.addEventListener('webglcontextlost',fail,true);
    void import('./spatial.js').then(({showSpatial})=>{
      if(closed)return;
      const {replay,mode,thingId}=current.current;
      active.current=showSpatial(div,replay,mode,thingId,id=>current.current.select(id));
      setMessage('Drag to orbit. Pinch or scroll to zoom. Stems show measured height.');
    }).catch(fail);
    return ()=>{
      closed=true;
      div.removeEventListener('webglcontextlost',fail,true);
      active.current?.dispose();
      active.current=null;
    };
  },[]);
  return <><p role="status">{message}</p><div ref={host} style={{height:'clamp(310px,45vh,550px)',overflow:'hidden',borderRadius:12}}/></>;
}
export function AtlasReplay() {
  return <Review Globe={Globe} Spatial={Spatial} />;
}
