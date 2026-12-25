/** Development listening page (`audio-lab.html`): compares sound candidates side by side. */
import { CLIPS, EFFECTS, matchingGain, type Clip } from './dev/audioLab/clips';
import { SAMPLE_RATE, encodeWav } from './dev/audioLab/synthKit';

type Rendered = { readonly samples: Float32Array; readonly matched: number };

const cache = new Map<string, Promise<Rendered>>();
function rendered(clip: Clip): Promise<Rendered> {
  let entry = cache.get(clip.id);
  if (!entry) {
    entry = clip.render().then(samples => ({ samples, matched: matchingGain(clip, samples) }));
    cache.set(clip.id, entry);
  }
  return entry;
}

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const status = element('status');
const rawA = element<HTMLInputElement>('raw-a');
const effectVolume = element<HTMLInputElement>('effect-volume');
const musicVolume = element<HTMLInputElement>('music-volume');

let context: AudioContext | null = null;
let effectBus: GainNode;
let musicBus: GainNode;
function audio(): AudioContext {
  if (!context) {
    context = new AudioContext();
    effectBus = context.createGain();
    musicBus = context.createGain();
    effectBus.connect(context.destination);
    musicBus.connect(context.destination);
    applyVolumes();
  }
  void context.resume();
  return context;
}

function applyVolumes(): void {
  if (!context) return;
  effectBus.gain.value = Number(effectVolume.value);
  musicBus.gain.value = Number(musicVolume.value);
}

const gainOf = (clip: Clip, entry: Rendered): number => clip.option === 'A' && rawA.checked ? 1 : entry.matched;

function start(clip: Clip, entry: Rendered, bus: AudioNode, when: number, loop: boolean): AudioBufferSourceNode {
  const ctx = audio();
  const buffer = ctx.createBuffer(1, entry.samples.length, SAMPLE_RATE);
  const gain = gainOf(clip, entry);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = entry.samples[i] * gain;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.connect(bus);
  source.start(when);
  return source;
}

const effectSources = new Set<AudioBufferSourceNode>();
function trackEffect(source: AudioBufferSourceNode): void {
  effectSources.add(source);
  source.onended = () => effectSources.delete(source);
}

async function playEffect(clip: Clip): Promise<void> {
  const ctx = audio();
  const entry = await rendered(clip);
  trackEffect(start(clip, entry, effectBus, ctx.currentTime, false));
  status.textContent = `Soi: ${clip.option} ${clip.title} (${clip.id})`;
}

/** A short scuffle with one option throughout, to hear it in a row and over the music. */
async function playSeries(option: string): Promise<void> {
  const ctx = audio();
  const steps = [['punch', 0], ['punch', 0.28], ['heavy', 0.7], ['punch', 1.3], ['throw', 1.7], ['heavy', 2.15], ['ko', 2.9]] as const;
  const clips = steps.map(([group]) => CLIPS.find(clip => clip.group === group && clip.option === option)!);
  const entries = await Promise.all(clips.map(rendered));
  const from = ctx.currentTime + 0.05;
  clips.forEach((clip, i) => trackEffect(start(clip, entries[i], effectBus, from + steps[i][1], false)));
  status.textContent = `Soi: taistelunäyte ${option}`;
}

let music: AudioBufferSourceNode | null = null;
let musicRequest = 0;
function markMusic(id: string): void {
  document.querySelectorAll<HTMLButtonElement>('[data-music]').forEach(node => {
    node.setAttribute('aria-pressed', String(node.dataset.music === id));
  });
  document.body.dataset.music = id;
}

function stopMusic(): void {
  musicRequest++;
  music?.stop();
  music = null;
  markMusic('');
}

async function playMusic(clip: Clip): Promise<void> {
  const ctx = audio();
  stopMusic();
  const request = musicRequest;
  status.textContent = `Ladataan: ${clip.title}`;
  const entry = await rendered(clip);
  // A later press wins over a slow render.
  if (request !== musicRequest) return;
  music = start(clip, entry, musicBus, ctx.currentTime, true);
  markMusic(clip.id);
  status.textContent = `Soi silmukkana: ${clip.option} ${clip.title}`;
}

function stopAll(): void {
  stopMusic();
  for (const source of effectSources) source.stop();
  effectSources.clear();
  status.textContent = 'Pysäytetty';
}

function button(label: string, detail: string, press: () => Promise<void>): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  const name = document.createElement('strong');
  name.textContent = label;
  const note = document.createElement('small');
  note.textContent = detail;
  node.append(name, note);
  node.addEventListener('click', () => void press().catch(error => {
    status.textContent = `Virhe: ${error instanceof Error ? error.message : String(error)}`;
  }));
  return node;
}

function section(title: string, buttons: readonly HTMLButtonElement[]): void {
  const node = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = title;
  const row = document.createElement('div');
  row.className = 'row';
  row.append(...buttons);
  node.append(heading, row);
  element('clips').append(node);
}

section('Musiikki (looppaa)', CLIPS.filter(clip => clip.group === 'music').map(clip => {
  const node = button(`${clip.option} ${clip.title}`, clip.detail, () => playMusic(clip));
  node.dataset.music = clip.id;
  node.setAttribute('aria-pressed', 'false');
  return node;
}));
for (const effect of EFFECTS) {
  section(effect.title, CLIPS.filter(clip => clip.group === effect.id).map(clip => {
    const node = button(`${clip.option} ${clip.title}`, clip.detail, () => playEffect(clip));
    node.dataset.clip = clip.id;
    return node;
  }));
}
section('Taistelunäyte: sama vaihtoehto kaikissa', ['A', 'B1', 'B2', 'B3', 'C'].map(option => {
  const node = button(`Sarja ${option}`, 'lyönnit, raskas, heitto, tyrmäys', () => playSeries(option));
  node.dataset.series = option;
  return node;
}));

element('stop-music').addEventListener('click', stopMusic);
element('stop-all').addEventListener('click', stopAll);
effectVolume.addEventListener('input', applyVolumes);
musicVolume.addEventListener('input', applyVolumes);

/** Used by the WAV export script and the browser test. */
const lab = {
  ids: CLIPS.map(clip => clip.id),
  async wav(id: string, atGameLevel = false): Promise<{ base64: string; peak: number; seconds: number }> {
    const clip = CLIPS.find(candidate => candidate.id === id);
    if (!clip) throw new Error(`Unknown clip ${id}`);
    const entry = await rendered(clip);
    const gain = atGameLevel ? 1 : entry.matched;
    const samples = entry.samples.map(value => value * gain);
    const bytes = encodeWav(samples);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
    return { base64: btoa(binary), peak, seconds: samples.length / SAMPLE_RATE };
  },
};
(window as typeof window & { __audioLab?: typeof lab }).__audioLab = lab;
document.body.dataset.ready = 'true';
