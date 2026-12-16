/** Quiet, locally synthesized feedback. No audio or tracking requests. */
export type SoundCue = 'select' | 'fly' | 'arrive' | 'play' | 'pause' | 'open' | 'save' | 'zoom' | 'return';
const preference = 'atlas.sound.v1';
let enabled = true;
let context: AudioContext | undefined;
let last = -Infinity;
try { enabled = localStorage.getItem(preference) !== 'off'; } catch { /* Ephemeral tab */ }

export function soundEnabled() { return enabled; }
export function unlockSound() {
  if (!enabled || typeof AudioContext === 'undefined') return;
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    if (context.state === 'suspended') void context.resume().catch(() => {});
  } catch { /* Unsupported, no output device or blocked by the browser. */ }
}

export function setSoundEnabled(next: boolean) {
  enabled = next;
  try { localStorage.setItem(preference, next ? 'on' : 'off'); } catch { /* Optional */ }
  if (next) { unlockSound(); cue('select'); }
  else if (context) {
    void context.close().catch(() => {});
    context = undefined;
    last = -Infinity;
  }
}

const tones: Record<SoundCue, number[]> = {
  open: [392, 587.33], select: [523.25, 783.99], fly: [196, 293.66],
  arrive: [392, 493.88, 587.33], save: [523.25, 659.25, 783.99],
  play: [293.66, 440], pause: [440, 293.66], zoom: [329.63], return: [293.66, 196],
};

/** A soft felt-mallet attack with a breath of filtered air on camera moves.
 * Scheduling uses the audio clock so a dropped render frame cannot stretch a note. */
export function scheduleCue(ctx: BaseAudioContext, name: SoundCue, at: number) {
  const moving = name === 'fly' || name === 'return' || name === 'zoom';
  const length = moving ? (name === 'zoom' ? .25 : 1.18) : name === 'arrive' ? .95 : .48;
  tones[name].forEach((frequency, i) => {
    const time = at + i * (moving ? .13 : .071);
    const voice = ctx.createOscillator();
    const env = ctx.createGain();
    voice.type = 'sine';
    voice.frequency.setValueAtTime(frequency, time);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime((moving ? .026 : .043) / (1 + i * .44), time + length * (moving ? .24 : .04));
    env.gain.exponentialRampToValueAtTime(.0001, time + length);
    voice.connect(env).connect(ctx.destination);
    voice.start(time);
    voice.stop(time + length + .01);
  });
  if (!moving) return;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  const air = ctx.createBufferSource();
  air.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = .9;
  filter.frequency.setValueAtTime(name === 'return' ? 1450 : 270, at);
  filter.frequency.exponentialRampToValueAtTime(name === 'return' ? 260 : 1200, at + length);
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(.083, at + length * .42);
  envelope.gain.linearRampToValueAtTime(0, at + length);
  air.connect(filter).connect(envelope).connect(ctx.destination);
  air.start(at);
}

export function cue(name: SoundCue) {
  if (!enabled || !context || context.state === 'closed' || typeof document !== 'undefined' && document.hidden) return;
  const t = context.currentTime;
  if (t - last < .09) return;
  last = t;
  try { scheduleCue(context, name, t); } catch { /* Sound can never block navigation. */ }
}
