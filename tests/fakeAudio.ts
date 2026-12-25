/** A silent Web Audio stand-in shared by the audio unit tests; records what was scheduled. */
import { AudioDirector } from '../src/game/presentation/audio/audioDirector';

type Automation = { kind: 'set' | 'linear' | 'exponential' | 'target'; value: number; time: number; constant?: number };

export class Param {
  events: Automation[] = [];
  value = 1;
  private add(event: Automation): void { this.value = event.value; this.events.push(event); }
  setValueAtTime(value: number, time: number): void { this.add({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number): void { this.add({ kind: 'linear', value, time }); }
  exponentialRampToValueAtTime(value: number, time: number): void { this.add({ kind: 'exponential', value, time }); }
  setTargetAtTime(value: number, time: number, constant: number): void { this.add({ kind: 'target', value, time, constant }); }
  cancelScheduledValues(time: number): void { this.events = this.events.filter(event => event.time < time); }
}

export class Node {
  connections: Node[] = [];
  disconnected = false;
  connect(node: Node): void { this.connections.push(node); }
  disconnect(): void { this.disconnected = true; this.connections = []; }
}

export class Gain extends Node { gain = new Param(); }
export class Shaper extends Node { curve: Float32Array | null = null; oversample = 'none'; }

export class Buffer {
  private readonly samples: Float32Array;
  readonly duration: number;
  constructor(length: number, rate: number) { this.samples = new Float32Array(length); this.duration = length / rate; }
  get length(): number { return this.samples.length; }
  getChannelData(): Float32Array { return this.samples; }
}

export class Source extends Node {
  onended: ((event: Event) => void) | null = null;
  buffer: Buffer | null = null;
  loop = false;
  playbackRate = new Param();
  startAt: number | undefined;
  stops: number[] = [];
  start(when = 0): void { this.startAt = when; }
  stop(when = 0): void { this.stops.push(when); }
}

export class Context {
  currentTime = 0;
  sampleRate = 48_000;
  state: AudioContextState = 'suspended';
  destination = new Node();
  gains: Gain[] = [];
  shapers: Shaper[] = [];
  sources: Source[] = [];
  closed = false;
  resumeCalls = 0;
  async resume(): Promise<void> { this.resumeCalls++; this.state = 'running'; }
  async suspend(): Promise<void> { this.state = 'suspended'; }
  async close(): Promise<void> { this.closed = true; this.state = 'closed'; }
  createGain(): GainNode { const node = new Gain(); this.gains.push(node); return node as unknown as GainNode; }
  createWaveShaper(): WaveShaperNode { const node = new Shaper(); this.shapers.push(node); return node as unknown as WaveShaperNode; }
  createBufferSource(): AudioBufferSourceNode { const node = new Source(); this.sources.push(node); return node as unknown as AudioBufferSourceNode; }
  createBuffer(_channels: number, length: number, rate: number): AudioBuffer { return new Buffer(length, rate) as unknown as AudioBuffer; }
  /** One-shot effects; the looping music is not one of them. */
  effects(): Source[] { return this.sources.filter(source => !source.loop); }
  music(): Source[] { return this.sources.filter(source => source.loop); }
  finishAll(): void { for (const source of this.effects()) source.onended?.(new Event('ended')); }
}

export class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

/** A director on a fake context. Songs render as short stand-ins unless a renderer is given. */
export function testDirector(options: ConstructorParameters<typeof AudioDirector>[0] = {}):
  { context: Context; director: AudioDirector } {
  const context = new Context();
  const director = new AudioDirector({
    contextFactory: () => context as unknown as AudioContext,
    storage: null,
    gestureTarget: null,
    songRenderer: () => new Float32Array(64),
    ...options,
  });
  return { context, director };
}

export async function unlockedDirector(options: ConstructorParameters<typeof AudioDirector>[0] = {}):
  Promise<{ context: Context; director: AudioDirector }> {
  const built = testDirector(options);
  await built.director.unlock();
  return built;
}
