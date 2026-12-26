import { mediaFull, type AtlasMemory } from '../model/atlasModel.js';

export interface FilmCard { memory: AtlasMemory; caption: string }
export function recordingType() {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' ||
      !HTMLCanvasElement.prototype.captureStream) return '';
  return ['video/mp4;codecs=avc1.42E01F', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find(kind => MediaRecorder.isTypeSupported(kind)) ?? '';
}

/** Load only the still the user chose. Never copy the map, provider tiles,
 * live camera, microphone or an authenticated third-party canvas into a movie. */
async function still(m: AtlasMemory, signal: AbortSignal) {
  const src = mediaFull(m);
  if (!src || m.media?.kind === 'video') return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  const abort = () => { img.src = ''; };
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    img.src = src;
    await img.decode();
    signal.throwIfAborted();
    const scale = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
    const copy = document.createElement('canvas');
    copy.width = Math.max(1,Math.round(img.naturalWidth * scale));
    copy.height = Math.max(1,Math.round(img.naturalHeight * scale));
    const g = copy.getContext('2d');
    if (!g) throw new Error('Canvas unavailable');
    g.drawImage(img,0,0,copy.width,copy.height);
    g.getImageData(0,0,1,1);
    return copy;
  } catch {
    throw new Error('A photo cannot be included. Choose a local copy or remove that stop.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
  }
}

function lines(ctx: CanvasRenderingContext2D, value: string, width: number, count: number) {
  const out:string[] = [];
  let current = '';
  for (const ch of Array.from(value.replace(/\s+/g, ' ').trim().slice(0,600))) {
    if (ctx.measureText(current + ch).width > width) {
      const last = current.lastIndexOf(' ');
      const at = last > current.length / 2 ? last : current.length;
      if (out.length === count - 1) return [...out, current.slice(0, at).trimEnd() + '…'];
      out.push(current.slice(0,at));
      current = current.slice(at).trimStart();
    }
    current += ch;
  }
  return [...out, current];
}

function paint(g: CanvasRenderingContext2D, card: FilmCard, photo: HTMLCanvasElement | undefined, index: number, total: number, progress: number) {
  const { width:w, height:h } = g.canvas;
  const m = card.memory;
  const bg = g.createLinearGradient(0,0,w,h);
  bg.addColorStop(0, '#164753'); bg.addColorStop(1,'#04121d');
  g.fillStyle = bg; g.fillRect(0,0,w,h);
  g.save();
  g.globalAlpha = Math.min(1,progress*10,(1-progress)*10);
  if (photo) {
    const scale = Math.min(w/photo.width,h/photo.height);
    const width = photo.width*scale, height = photo.height*scale;
    g.drawImage(photo,(w-width)/2,(h-height)/2,width,height);
  }
  const veil = g.createLinearGradient(0,0,0,h);
  veil.addColorStop(0,'rgba(2,14,22,0.7)');
  veil.addColorStop(.30,'rgba(2,14,22,0)');
  veil.addColorStop(.56,'rgba(2,14,22,0.06)');
  veil.addColorStop(1,'rgba(2,14,22,0.97)');
  g.fillStyle = veil; g.fillRect(0,0,w,h);
  g.fillStyle='#d6fff2';g.font='500 25px system-ui';
  g.fillText([m.whenDate,m.whenTime, m.zoneLabel].filter(Boolean).join('  ·  '),58,64,w-230);
  g.textAlign='right';g.fillText((index+1)+' / '+total,w-58,64); g.textAlign='left';
  g.fillStyle='#ffffff'; g.font='600 46px system-ui';
  const title = lines(g, m.title, w-138, 2);
  g.font='400 29px system-ui';
  const caption = lines(g,card.caption,w-138,3).filter(Boolean);
  let y=h-63-39*caption.length;
  g.font='600 46px system-ui';
  title.forEach((s,i)=>g.fillText(s,58,y-(title.length-i-1)*54,w-116));
  g.font='400 29px system-ui'; g.fillStyle='#edf7fa';
  caption.forEach((s,i)=>g.fillText(s,58,y+48+i*39,w-116));
  g.restore();
  g.fillStyle='#a5e5d6'; g.fillRect(0,h-5,w*(index+progress)/total,5);
}

/** A bounded, local captioned movie. Browser speech synthesis cannot be mixed
 * into a recording without recording the user's audio, so the file is silent. */
export async function makeFilm(cards: FilmCard[], signal: AbortSignal, update: (message:string)=>void) {
  const mimeType = recordingType();
  if (!mimeType || !cards.length || cards.length > 12) throw new Error('Choose up to 12 stops in a browser with movie recording.');
  const photos: (HTMLCanvasElement | undefined)[] = [];
  for (const card of cards) {
    signal.throwIfAborted();
    update('Preparing ' + (photos.length+1) + ' of ' + cards.length);
    photos.push(await still(card.memory, signal));
  }
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width=1280; canvas.height=720;
  const g=canvas.getContext('2d');
  if (!g) throw new Error('Video is unavailable in this browser.');
  const stream=canvas.captureStream(24);
  try {
    const recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:4_000_000});
    const chunks:Blob[]=[];
    await new Promise<void>((resolve,reject)=>{
      let id=0, n=-1;
      const cleanup=()=>{
        cancelAnimationFrame(id);
        signal.removeEventListener('abort',cancel);
        document.removeEventListener('visibilitychange',visibility);
      };
      const cancel=()=>{cleanup();reject(new Error('Movie stopped. Keep the page visible while recording.'));if(recorder.state!=='inactive') recorder.stop();};
      const visibility=()=>{if(document.hidden)cancel();};
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onstop=()=>{cleanup();resolve();};
      recorder.onerror=cancel;
      const start=performance.now();
      const frame=(time:number)=>{
        const t=Math.max(0,time-start)/4000;
        if (t>=cards.length) {recorder.stop();return;}
        const i=Math.floor(t);
        if (i!==n) {n=i;update('Recording ' + (n+1) + ' of ' + cards.length);}
        try { paint(g,cards[i],photos[i],i,cards.length,t-i); }
        catch {cancel();return;}
        id=requestAnimationFrame(frame);
      };
      recorder.start();
      signal.addEventListener('abort',cancel,{once:true});
      document.addEventListener('visibilitychange',visibility);
      frame(start);
    });
    signal.throwIfAborted();
    if (!chunks.length) throw new Error('No movie frames were recorded.');
    return new Blob(chunks,{type:mimeType.split(';')[0]});
  } finally {
    stream.getTracks().forEach(track=>track.stop());
    for(const photo of photos)if(photo)photo.width=photo.height=1;
  }
}
