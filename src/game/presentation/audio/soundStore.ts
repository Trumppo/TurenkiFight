/**
 * Rendered samples, made once per page. The worker fills the store in the background; a cue
 * that is needed before its turn is rendered on the spot, which takes a few milliseconds.
 */
import type { AmbienceId } from './ambience';
import type { AudioCue } from './cueBridge';
import type { ShoutId } from './shoutBank';
import { renderSound, type RenderJob } from './soundRenderer';
import type { SongId } from './songs';

const store = new Map<string, Float32Array>();
const waiting = new Map<string, ((samples: Float32Array) => void)[]>();
const requested = new Set<string>();
let worker: Worker | null | undefined;

const keyOf = (job: RenderJob): string => `${job.kind}:${job.id}`;

function deliver(job: RenderJob, samples: Float32Array): void {
  const key = keyOf(job);
  store.set(key, samples);
  for (const resolve of waiting.get(key) ?? []) resolve(samples);
  waiting.delete(key);
}

function startWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    const created = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    created.onmessage = (event: MessageEvent<{ job: RenderJob; samples: Float32Array }>) =>
      deliver(event.data.job, event.data.samples);
    // A blocked or broken worker: render what is owed here instead.
    created.onerror = () => {
      worker = null;
      for (const key of [...waiting.keys()]) {
        const [kind, id] = key.split(':');
        const job = { kind, id } as RenderJob;
        deliver(job, renderSound(job));
      }
    };
    return created;
  } catch { return null; }
}

function request(job: RenderJob): void {
  const key = keyOf(job);
  if (store.has(key) || requested.has(key)) return;
  if (worker === undefined) worker = startWorker();
  if (!worker) return;
  requested.add(key);
  worker.postMessage(job);
}

/** Asks the worker for sounds that will be needed; does nothing without one. */
export function prepareSounds(jobs: readonly RenderJob[]): void {
  jobs.forEach(request);
}

function short(job: RenderJob): Float32Array {
  let samples = store.get(keyOf(job));
  if (!samples) store.set(keyOf(job), samples = renderSound(job));
  return samples;
}

export const cueSamples = (id: AudioCue): Float32Array => short({ kind: 'cue', id });
export const shoutSamples = (id: ShoutId): Float32Array => short({ kind: 'shout', id });

export const songSamples = (id: SongId): Float32Array | Promise<Float32Array> => long({ kind: 'song', id });
export const ambienceSamples = (id: AmbienceId): Float32Array | Promise<Float32Array> => long({ kind: 'ambience', id });

/** The samples at once when they exist or there is no worker, otherwise when the worker is done. */
function long(job: RenderJob): Float32Array | Promise<Float32Array> {
  const key = keyOf(job);
  const ready = store.get(key);
  if (ready) return ready;
  request(job);
  if (!worker) {
    const samples = renderSound(job);
    store.set(key, samples);
    return samples;
  }
  return new Promise(resolve => waiting.set(key, [...waiting.get(key) ?? [], resolve]));
}
