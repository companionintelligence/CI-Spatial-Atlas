import { prompts, sampleRate } from './voiceIndex';
import type { Cue, Profile } from './itinerary';

export type Clip = keyof typeof prompts;
type Phase = 'cruise' | 'advance' | 'turn';
const distances = [10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500];
function maneuver(step: Cue): Clip {
  if (step.action === 'arrive') return 'ahead';
  const exit = 'exit-' + step.exit;
  if (step.action === 'roundabout' && Object.prototype.hasOwnProperty.call(prompts, exit)) return exit as Clip;
  return Object.prototype.hasOwnProperty.call(prompts, step.action) ? (step.action as Clip) : 'depart';
}

// One advance cue and one approach cue per maneuver. Never read arbitrary map text aloud.
export function announcement(step: Cue, meters: number, profile: Profile, speed: number) {
  const car = profile === 'car';
  const velocity = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const advance = car ? Math.min(500, Math.max(150, velocity * 15)) : 60;
  const near = car ? Math.min(45, Math.max(20, velocity * 2)) : 6;
  const phase: Phase = meters > advance ? 'cruise' : meters > near ? 'advance' : 'turn';
  const clips: Clip[] = [];
  if (phase === 'cruise') clips.push('depart');
  else {
    if (phase === 'advance') {
      const number = distances.reduce((a, b) => (Math.abs(a - meters) <= Math.abs(b - meters) ? a : b));
      clips.push(('in-' + number) as Clip);
    }
    clips.push(maneuver(step));
  }
  return { phase, clips };
}

export function narration() {
  let index = -1,
    stage = -1;
  return (i: number, phase: Phase) => {
    const next = { cruise: 0, advance: 1, turn: 2 }[phase];
    if (i === index && next <= stage) return false;
    index = i;
    stage = next;
    return true;
  };
}

// One local speech asset for every trip. No operating system, browser speech service,
// remote synthesizer or per-turn resource requests. Start only from a user gesture.
export class LocalVoice {
  private context?: AudioContext;
  private ready?: Promise<AudioBuffer | undefined>;
  private controller?: AbortController;
  private generation = 0;
  private reroutingUntil = 0;
  private sources = new Set<AudioBufferSourceNode>();

  constructor(private readonly unavailable: () => void) {}

  enable(localBank?: () => Promise<ArrayBuffer>) {
    if (this.context) return;
    try {
      const context = new AudioContext();
      this.context = context;
      const abort = new AbortController();
      this.controller = abort;
      const timer = window.setTimeout(() => abort.abort(), 8000);
      const url = new URL('./guidance-en.wav', import.meta.url);
      const audio = (
        localBank
          ? localBank()
          : fetch(url, { mode: 'same-origin', redirect: 'error', signal: abort.signal }).then((response) => {
              if (!response.ok) throw new Error('Missing local audio');
              return response.arrayBuffer();
            })
      ).then((bytes) => context.decodeAudioData(bytes));
      this.ready = Promise.all([audio, context.resume()])
        .then(([bank]) => bank)
        .catch(() => {
          if (this.context === context) this.fail();
          return undefined;
        })
        .finally(() => window.clearTimeout(timer));
    } catch {
      this.fail();
    }
  }
  private fail() {
    this.close();
    this.unavailable();
  }
  silence() {
    this.generation++;
    this.reroutingUntil = 0;
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
  }
  close() {
    this.silence();
    this.controller?.abort();
    this.controller = undefined;
    const previous = this.context;
    this.context = undefined;
    this.ready = undefined;
    if (previous) void previous.close().catch(() => {});
  }
  async speak(current: () => Clip[], afterReroute = false) {
    if (!afterReroute || !this.reroutingUntil) this.silence();
    const id = this.generation;
    const context = this.context;
    if (!context) return;
    const bank = await this.ready;
    if (!bank || id !== this.generation || document.hidden) return;
    if (context.state !== 'running') return this.fail();
    // Re-read the distance after the bank loads. Several fixes can arrive during decoding.
    const clips = current();
    let time = Math.max(context.currentTime, this.reroutingUntil);
    this.reroutingUntil = 0;
    try {
      for (const key of clips) {
        const [offset, size] = prompts[key];
        if ((offset + size) / sampleRate > bank.duration + 0.001) throw new Error('Incomplete local voice');
        const source = context.createBufferSource();
        source.buffer = bank;
        source.connect(context.destination);
        this.sources.add(source);
        source.onended = () => {
          source.disconnect();
          this.sources.delete(source);
        };
        source.start(time, offset / sampleRate, size / sampleRate);
        time += size / sampleRate + 0.08;
        if (key === 'reroute') this.reroutingUntil = time;
      }
    } catch {
      this.fail();
    }
  }
}
