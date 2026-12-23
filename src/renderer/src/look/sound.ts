// A look's sound (mod client repair, U6; the engine's `ThemeSound`): an ambience and short cues, made here from the
// numbers the look gives, never a recording. The engine has held every number to its range; a layer that is still not one
// this file knows is left out. Everything goes through one quiet chain, the person's volume, then a limiter, so no look is
// ever louder than MAWS lets it be. No React and no session here (`LookSound.tsx` says when).
import type { LookVolume } from '@shared/ipc/schema/layout';

type Layer = Record<string, unknown>;
const VOLUME: Record<LookVolume, number> = { low: 0.12, medium: 0.28, high: 0.55 };
const WAVES = { sine: 'sine', triangle: 'triangle', square: 'square', saw: 'sawtooth' } as const;
const NOISES = ['white', 'pink', 'brown', 'crackle'] as const;
type Noise = (typeof NOISES)[number];
const LAYERS_MOST = 8;
const FADE_S = 1.5;

const isRecord = (value: unknown): value is Layer => typeof value === 'object' && value !== null && !Array.isArray(value);
const held = (value: unknown, least: number, most: number, own: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : own);
const layersOf = (value: unknown): Layer[] => (isRecord(value) && Array.isArray(value.layers) ? value.layers.filter(isRecord).slice(0, LAYERS_MOST) : []);
const isNoise = (wave: unknown): wave is Noise => (NOISES as readonly unknown[]).includes(wave);

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Hertz of a pitch as a look writes it: a note name, a number, 0 for a rest; null for neither. */
export function pitchOf(note: unknown): number | null {
  if (typeof note === 'number') return note === 0 ? 0 : note >= 20 && note <= 10_000 ? note : null;
  const [, letter, sign, octave] = typeof note === 'string' ? (/^([A-G])([#b]?)(-?\d)$/.exec(note) ?? []) : [];
  if (letter === undefined) return null;
  const semitones = STEPS[letter]! + (sign === '#' ? 1 : sign === 'b' ? -1 : 0) + (Number(octave) - 4) * 12 - 9;
  const hertz = 440 * 2 ** (semitones / 12);
  return hertz >= 20 && hertz <= 10_000 ? hertz : null;
}
const notesOf = (layer: Layer): number[] => (Array.isArray(layer.notes) ? layer.notes.slice(0, 16).map(pitchOf).filter((hertz): hertz is number => hertz !== null) : []);

export interface LookPlayer {
  volume(volume: LookVolume): void;
  /** `across`: where the person clicked, 0 to 1, for a cue that plays one note of each layer. */
  cue(cue: unknown, across?: number): void;
  ambience(ambience: unknown): void; // null: none; the one playing fades out as the next fades in
  close(): void;
}

export function createLookPlayer(audio: AudioContext): LookPlayer {
  const master = audio.createGain();
  const limiter = audio.createDynamicsCompressor();
  limiter.threshold.value = -12;
  limiter.ratio.value = 12;
  master.connect(limiter).connect(audio.destination);
  const noises = new Map<Noise, AudioBuffer>();
  let room: AudioBuffer | null = null;
  let stopAmbience: (() => void) | null = null;

  const noise = (kind: Noise): AudioBuffer => {
    const made = noises.get(kind);
    if (made) return made;
    const buffer = audio.createBuffer(1, audio.sampleRate * 4, audio.sampleRate);
    const data = buffer.getChannelData(0);
    let [low, a, b, c] = [0, 0, 0, 0];
    for (let at = 0; at < data.length; at += 1) {
      const white = Math.random() * 2 - 1;
      if (kind === 'white') data[at] = white * 0.5;
      else if (kind === 'brown') {
        low = (low + 0.02 * white) / 1.02;
        data[at] = low * 3;
      } else if (kind === 'pink') {
        a = 0.997 * a + 0.029591 * white;
        b = 0.985 * b + 0.032534 * white;
        c = 0.95 * c + 0.048056 * white;
        data[at] = (a + b + c + white * 0.05) * 1.6;
      } else data[at] = Math.random() < 0.0006 ? white : (data[at - 1] ?? 0) * 0.7; // ticks, each dying in a few samples
    }
    noises.set(kind, buffer);
    return buffer;
  };

  /** Where a part's layers go: straight on, and through a room for the share of it the part asks. */
  const outlet = (part: Layer): GainNode => {
    const out = audio.createGain();
    out.connect(master);
    const reverb = held(part.reverb, 0, 1, 0);
    if (reverb > 0) {
      if (room === null) {
        room = audio.createBuffer(2, audio.sampleRate * 2, audio.sampleRate);
        for (const channel of [0, 1]) {
          const data = room.getChannelData(channel);
          for (let at = 0; at < data.length; at += 1) data[at] = (Math.random() * 2 - 1) * (1 - at / data.length) ** 3;
        }
      }
      const wet = audio.createConvolver();
      wet.buffer = room;
      const share = audio.createGain();
      share.gain.value = reverb * 0.6;
      out.connect(wet).connect(share).connect(master);
    }
    return out;
  };

  /** A layer's own chain, from its source to `to`: filter, tremolo, place and loudness. */
  const chain = (layer: Layer, to: AudioNode, start: number, seconds: number | null): { input: AudioNode; stop(at: number): void } => {
    const level = audio.createGain();
    level.gain.value = held(layer.gain, 0, 1, 0.5);
    const place = audio.createStereoPanner();
    place.pan.value = held(layer.pan, -1, 1, 0);
    level.connect(place).connect(to);
    const moving: OscillatorNode[] = [];
    const wave = (hertz: number, depth: number, param: AudioParam) => {
      const slow = audio.createOscillator();
      slow.frequency.value = hertz;
      const reach = audio.createGain();
      reach.gain.value = depth;
      slow.connect(reach).connect(param);
      slow.start(start);
      moving.push(slow);
    };
    if (isRecord(layer.tremolo)) {
      const depth = held(layer.tremolo.depth, 0, 1, 0) / 2;
      const swell = audio.createGain();
      swell.gain.value = 1 - depth;
      wave(held(layer.tremolo.hz, 0.05, 30, 1), depth, swell.gain);
      swell.connect(level);
      return { input: filtered(layer, swell, start, seconds, wave), stop: (at) => moving.forEach((slow) => slow.stop(at)) };
    }
    return { input: filtered(layer, level, start, seconds, wave), stop: (at) => moving.forEach((slow) => slow.stop(at)) };
  };
  const filtered = (layer: Layer, to: AudioNode, start: number, seconds: number | null, wave: (hertz: number, depth: number, param: AudioParam) => void): AudioNode => {
    if (!isRecord(layer.filter) || !['lowpass', 'highpass', 'bandpass'].includes(String(layer.filter.type))) return to;
    const filter = audio.createBiquadFilter();
    filter.type = layer.filter.type as BiquadFilterType;
    const from = held(layer.filter.hz, 20, 10_000, 1_000);
    filter.frequency.value = from;
    if (layer.filter.to !== undefined) {
      const end = held(layer.filter.to, 20, 10_000, from);
      if (seconds === null) {
        filter.frequency.value = (from + end) / 2;
        wave(1 / 16, (end - from) / 2, filter.frequency);
      } else {
        filter.frequency.setValueAtTime(from, start);
        filter.frequency.exponentialRampToValueAtTime(end, start + seconds);
      }
    }
    filter.connect(to);
    return filter;
  };

  /** One sound that rises and dies away. */
  const strike = (layer: Layer, hertz: number | null, to: AudioNode, start: number) => {
    const attack = held(layer.attack, 0.002, 2, 0.005);
    const release = held(layer.release, 0.01, 4, 0.4);
    const seconds = attack + release;
    const { input, stop } = chain(layer, to, start, seconds);
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(1, start + attack);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    envelope.connect(input);
    const sources = hertz === null ? [noiseSource(layer.wave as Noise)] : tones(layer, hertz, start, seconds);
    for (const source of sources) {
      source.connect(envelope);
      source.start(start);
      source.stop(start + seconds + 0.05);
    }
    stop(start + seconds + 0.05);
    sources[0]!.onended = () => envelope.disconnect();
  };
  const noiseSource = (kind: Noise): AudioBufferSourceNode => {
    const source = audio.createBufferSource();
    source.buffer = noise(kind);
    source.loop = true;
    source.loopStart = 0;
    return source;
  };
  const tones = (layer: Layer, hertz: number, start: number, seconds: number | null): OscillatorNode[] => {
    // a bell is a tone with the overtones struck metal has, the higher the softer
    const partials = layer.wave === 'bell' ? ([1, 2.76, 5.4] as const) : ([1] as const);
    return partials.filter((ratio) => hertz * ratio < 16_000).map((ratio) => {
      const tone = audio.createOscillator();
      tone.type = layer.wave === 'bell' ? 'sine' : WAVES[layer.wave as keyof typeof WAVES];
      tone.frequency.setValueAtTime(hertz * ratio, start);
      const glide = held(layer.glide, -24, 24, 0);
      if (glide !== 0 && seconds !== null) tone.frequency.exponentialRampToValueAtTime(hertz * ratio * 2 ** (glide / 12), start + seconds);
      return tone;
    });
  };
  const known = (layer: Layer): boolean => isNoise(layer.wave) || layer.wave === 'bell' || Object.hasOwn(WAVES, String(layer.wave));

  const play = (layer: Layer, to: AudioNode, start: number, only: 'all' | number) => {
    if (isNoise(layer.wave)) return strike(layer, null, to, start);
    const notes = notesOf(layer);
    if (notes.length === 0) return;
    if (only !== 'all') {
      const hertz = notes[Math.min(notes.length - 1, Math.floor(only * notes.length))]!;
      if (hertz > 0) strike(layer, hertz, to, start);
      return;
    }
    const step = held(layer.step, 0, 2, 0);
    notes.forEach((hertz, index) => {
      if (hertz > 0 && index * step < 4) strike({ ...layer, gain: held(layer.gain, 0, 1, 0.5) / (step === 0 ? Math.sqrt(notes.length) : 1) }, hertz, to, start + index * step);
    });
  };

  const drone = (layer: Layer, to: AudioNode): (() => void) => {
    const start = audio.currentTime;
    const notes = isNoise(layer.wave) ? [] : notesOf(layer).filter((hertz) => hertz > 0);
    const { input, stop } = chain({ ...layer, gain: held(layer.gain, 0, 1, 0.5) / Math.max(1, Math.sqrt(notes.length)) }, to, start, null);
    const sources: AudioScheduledSourceNode[] = isNoise(layer.wave) ? [noiseSource(layer.wave)] : notes.flatMap((hertz) => tones(layer, hertz, start, null));
    for (const source of sources) {
      source.connect(input);
      source.start(start);
    }
    return () => {
      const end = audio.currentTime + FADE_S;
      for (const source of sources) source.stop(end);
      stop(end);
    };
  };
  const scatter = (layer: Layer, to: AudioNode): (() => void) => {
    const rate = held(layer.scatter, 0.02, 10, 1);
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => {
        play(layer, to, audio.currentTime + 0.01, layer.step === undefined ? Math.random() : 'all');
        next();
      }, (-Math.log(1 - Math.random()) / rate) * 1_000);
    };
    next();
    return () => clearTimeout(timer);
  };

  return {
    volume: (volume) => master.gain.setTargetAtTime(VOLUME[volume], audio.currentTime, 0.05),
    cue(cue, across) {
      const layers = layersOf(cue).filter(known);
      if (layers.length === 0) return;
      const to = outlet(cue as Layer);
      const start = audio.currentTime + 0.01;
      for (const layer of layers) play(layer, to, start, across ?? 'all');
      setTimeout(() => to.disconnect(), 14_000); // the longest cue and its room
    },
    ambience(ambience) {
      stopAmbience?.();
      stopAmbience = null;
      const layers = layersOf(ambience).filter(known);
      if (layers.length === 0) return;
      const to = outlet(ambience as Layer);
      to.gain.setValueAtTime(0.0001, audio.currentTime);
      to.gain.exponentialRampToValueAtTime(1, audio.currentTime + FADE_S);
      const stops = layers.map((layer) => (layer.drone === true ? drone(layer, to) : scatter(layer, to)));
      stopAmbience = () => {
        to.gain.cancelScheduledValues(audio.currentTime);
        to.gain.setTargetAtTime(0, audio.currentTime, FADE_S / 4);
        for (const stop of stops) stop();
        setTimeout(() => to.disconnect(), (FADE_S + 2) * 1_000);
      };
    },
    close() {
      stopAmbience?.();
      stopAmbience = null;
      void audio.close();
    },
  };
}
