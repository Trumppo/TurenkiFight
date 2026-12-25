/**
 * What a test between two computers needs to know about an online match, as
 * this page saw it. Observation only: nothing here changes what is sent or
 * drawn. No DOM, so it is tested headless.
 *
 * Privacy: the export is built field by field from numbers, flags and ids.
 * Names, addresses, room codes, tokens and status texts never reach this class.
 */

/** Snapshots this far apart mean a visible hitch at 20 Hz. */
const SNAPSHOT_GAP_MS = 200;
/** A frame this late is visible; a longer gap than the second is a hidden tab. */
const SLOW_FRAME_MS = 50;
const PAUSE_MS = 1000;
/** The server's pace is read over windows this long, and never over less than a second. */
const PACE_WINDOW_MS = 2000;
const PACE_MIN_MS = 1000;
/** The live view shows the last few seconds. */
const LIVE_MS = 5000;
const MAX_SAMPLES = 20_000;
const MAX_MATCHES = 20;

export type MatchMeta = {
  readonly slot: string;
  readonly host: boolean;
  readonly mode: string;
  readonly arena: string;
  readonly players: number;
  readonly bots: number;
  readonly snapshotHz: number;
  readonly tickRate: number;
  readonly prediction: boolean;
  readonly adaptiveLead: boolean;
};

export type MatchOutcome = 'ongoing' | 'ended' | 'left' | 'connection-lost';

export type Spread = {
  readonly samples: number;
  readonly min: number;
  readonly avg: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
};

export type MatchSummary = Omit<MatchMeta, 'slot' | 'mode' | 'arena'> & {
  readonly slot: string | null;
  readonly mode: string | null;
  readonly arena: string | null;
  readonly result: MatchOutcome;
  readonly startedAt: string;
  readonly durationSec: number;
  readonly rttMs: Spread | null;
  /** Mean change between one round trip and the next. */
  readonly jitterMs: number | null;
  readonly snapshotIntervalMs: Spread | null;
  readonly snapshotGapsOver200ms: number;
  /** As seen from this page; `min` is the slowest 2 s window. */
  readonly serverTickHz: { readonly avg: number; readonly min: number } | null;
  /** How far past the latest snapshot input was addressed. */
  readonly inputLeadTicks: Spread | null;
  readonly inputs: {
    readonly sent: number;
    readonly late: number;
    readonly early: number;
    readonly otherRefused: number;
    /** Ticks no frame was sent for because the client fell behind. */
    readonly skippedTicks: number;
  };
  /** Null with prediction off. */
  readonly corrections: {
    readonly count: number;
    readonly avgPx: number;
    readonly maxPx: number;
    readonly snaps: number;
  } | null;
  readonly frames: {
    readonly avgFps: number | null;
    readonly minFps: number | null;
    readonly slowOver50ms: number;
    readonly gapsOver1s: number;
  };
};

export type DiagnosticsExport = {
  readonly schema: 'turenkifight-net-diagnostics';
  readonly version: 1;
  readonly savedAt: string;
  readonly matches: readonly MatchSummary[];
};

export type LiveDiagnostics = {
  readonly match: MatchOutcome | null;
  readonly rttMs: number | null;
  readonly jitterMs: number | null;
  readonly snapshotIntervalMs: { readonly avg: number; readonly max: number } | null;
  readonly serverTickHz: number | null;
  readonly inputLeadTicks: number | null;
  readonly sent: number;
  readonly late: number;
  readonly early: number;
  readonly otherRefused: number;
  readonly skippedTicks: number;
  readonly corrections: number | null;
  readonly snaps: number;
  readonly maxCorrectionPx: number;
  readonly fps: number | null;
};

type Sample = { readonly at: number; readonly value: number };

const round = (value: number): number => Math.round(value * 10) / 10;
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

function spread(samples: readonly Sample[]): Spread | null {
  if (samples.length === 0) return null;
  const sorted = samples.map(sample => sample.value).sort((a, b) => a - b);
  /** Nearest rank. */
  const at = (share: number): number => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)]!;
  return {
    samples: sorted.length,
    min: round(sorted[0]!),
    avg: round(mean(sorted)),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted[sorted.length - 1]!),
  };
}

function jitter(samples: readonly Sample[]): number | null {
  if (samples.length < 2) return null;
  return round(mean(samples.slice(1).map((sample, index) => Math.abs(sample.value - samples[index]!.value))));
}

/** Ticks per second between two snapshots. */
const pace = (from: Sample, to: Sample): number => ((to.value - from.value) * 1000) / (to.at - from.at);

function add(samples: Sample[], at: number, value: number): void {
  if (samples.length < MAX_SAMPLES) samples.push({ at, value });
}

type Running = {
  meta: MatchMeta;
  startedAt: string;
  startMs: number;
  rtt: Sample[];
  intervals: Sample[];
  gaps: number;
  /** Snapshot ticks by arrival time. */
  ticks: Sample[];
  lead: Sample[];
  sent: number;
  late: number;
  early: number;
  otherRefused: number;
  skipped: number;
  corrections: number[];
  snaps: number;
  frames: number;
  frameMs: number;
  slow: number;
  pauses: number;
  second: { frames: number; ms: number };
  minFps: number | null;
};

export class NetDiagnostics {
  private current: Running | null = null;
  private last: { record: Running; summary: MatchSummary } | null = null;
  private readonly finished: MatchSummary[] = [];
  private lastFrameAt: number | null = null;
  private liveFrames = { frames: 0, ms: 0, fps: null as number | null };

  constructor(private readonly clock: () => string = () => new Date().toISOString()) {}

  start(meta: MatchMeta, now: number): void {
    this.end('ended', now);
    this.current = {
      meta: { ...meta }, startedAt: this.clock(), startMs: now,
      rtt: [], intervals: [], gaps: 0, ticks: [], lead: [],
      sent: 0, late: 0, early: 0, otherRefused: 0, skipped: 0, corrections: [], snaps: 0,
      frames: 0, frameMs: 0, slow: 0, pauses: 0, second: { frames: 0, ms: 0 }, minFps: null,
    };
  }

  /** Closes the running match, if there is one. */
  end(outcome: MatchOutcome, now: number): void {
    const record = this.current;
    if (record === null) return;
    this.current = null;
    // A page that joins on the results screen only sees the final state.
    if (record.ticks.length < 2) return;
    const summary = this.summarise(record, outcome, now);
    this.last = { record, summary };
    this.finished.push(summary);
    if (this.finished.length > MAX_MATCHES) this.finished.shift();
  }

  rtt(ms: number, now: number): void {
    if (this.current) add(this.current.rtt, now, ms);
  }

  snapshot(tick: number, now: number): void {
    const record = this.current;
    if (!record) return;
    const previous = record.ticks[record.ticks.length - 1];
    if (previous) {
      add(record.intervals, now, now - previous.at);
      if (now - previous.at > SNAPSHOT_GAP_MS) record.gaps += 1;
    }
    add(record.ticks, now, tick);
  }

  inputSent(leadTicks: number, now: number): void {
    if (!this.current) return;
    this.current.sent += 1;
    add(this.current.lead, now, leadTicks);
  }

  /** The server's error code for an input frame it did not take. */
  refused(code: string): void {
    if (!this.current) return;
    if (code === 'late-tick') this.current.late += 1;
    else if (code === 'future-tick') this.current.early += 1;
    else this.current.otherRefused += 1;
  }

  skipped(ticks: number): void {
    if (this.current) this.current.skipped += ticks;
  }

  correction(px: number, snapped: boolean): void {
    if (!this.current) return;
    if (this.current.corrections.length < MAX_SAMPLES) this.current.corrections.push(px);
    if (snapped) this.current.snaps += 1;
  }

  /** Once per drawn frame. */
  frame(now: number): void {
    const gap = this.lastFrameAt === null ? null : now - this.lastFrameAt;
    this.lastFrameAt = now;
    if (gap === null || gap <= 0) return;
    const record = this.current;
    if (gap > PAUSE_MS) {
      if (record) record.pauses += 1;
      this.liveFrames = { frames: 0, ms: 0, fps: null };
      return;
    }
    this.liveFrames.frames += 1;
    this.liveFrames.ms += gap;
    if (this.liveFrames.ms >= 1000) {
      this.liveFrames = { frames: 0, ms: 0, fps: round((this.liveFrames.frames * 1000) / this.liveFrames.ms) };
    }
    if (!record) return;
    record.frames += 1;
    record.frameMs += gap;
    if (gap > SLOW_FRAME_MS) record.slow += 1;
    record.second.frames += 1;
    record.second.ms += gap;
    if (record.second.ms >= 1000) {
      const fps = round((record.second.frames * 1000) / record.second.ms);
      record.minFps = record.minFps === null ? fps : Math.min(record.minFps, fps);
      record.second = { frames: 0, ms: 0 };
    }
  }

  /** The running match, or the last one once it is over. */
  live(now: number): LiveDiagnostics {
    const record = this.current ?? this.last?.record ?? null;
    const outcome = this.current ? 'ongoing' : this.last?.summary.result ?? null;
    // A finished match keeps showing its own last seconds.
    const until = this.current ? now : record?.ticks[record.ticks.length - 1]?.at ?? now;
    const recent = (samples: readonly Sample[]): Sample[] => {
      let from = samples.length;
      while (from > 0 && until - samples[from - 1]!.at <= LIVE_MS) from -= 1;
      return samples.slice(from);
    };
    const rtt = recent(record?.rtt ?? []);
    const intervals = recent(record?.intervals ?? []).map(sample => sample.value);
    const lead = recent(record?.lead ?? []).map(sample => sample.value);
    const ticks = recent(record?.ticks ?? []);
    const newest = ticks[ticks.length - 1];
    const oldest = newest && ticks.find(sample => newest.at - sample.at <= PACE_WINDOW_MS);
    return {
      match: outcome,
      rttMs: rtt.length ? round(rtt[rtt.length - 1]!.value) : null,
      jitterMs: jitter(rtt),
      snapshotIntervalMs: intervals.length
        ? { avg: round(mean(intervals)), max: round(Math.max(...intervals)) }
        : null,
      serverTickHz: newest && oldest && newest.at - oldest.at >= PACE_MIN_MS ? round(pace(oldest, newest)) : null,
      inputLeadTicks: lead.length ? round(mean(lead)) : null,
      sent: record?.sent ?? 0,
      late: record?.late ?? 0,
      early: record?.early ?? 0,
      otherRefused: record?.otherRefused ?? 0,
      skippedTicks: record?.skipped ?? 0,
      corrections: record && record.meta.prediction ? record.corrections.length : null,
      snaps: record?.snaps ?? 0,
      maxCorrectionPx: record?.corrections.length ? round(Math.max(...record.corrections)) : 0,
      fps: this.liveFrames.fps,
    };
  }

  /** Every match since the page was loaded, the running one last. */
  export(now: number): DiagnosticsExport {
    return {
      schema: 'turenkifight-net-diagnostics',
      version: 1,
      savedAt: this.clock(),
      matches: this.current && this.current.ticks.length >= 2
        ? [...this.finished, this.summarise(this.current, 'ongoing', now)]
        : [...this.finished],
    };
  }

  private summarise(record: Running, result: MatchOutcome, now: number): MatchSummary {
    const { meta, ticks, corrections } = record;
    const id = (value: string): string | null => /^[a-z-]{1,32}$/.test(value) ? value : null;
    let serverTickHz: MatchSummary['serverTickHz'] = null;
    const first = ticks[0];
    const final = ticks[ticks.length - 1];
    if (first && final && final.at > first.at) {
      const avg = pace(first, final);
      let slowest: number | null = null;
      let from = first;
      for (const sample of ticks) {
        if (sample.at - from.at < PACE_WINDOW_MS) continue;
        const hz = pace(from, sample);
        slowest = slowest === null ? hz : Math.min(slowest, hz);
        from = sample;
      }
      serverTickHz = { avg: round(avg), min: round(slowest ?? avg) };
    }
    return {
      result,
      startedAt: record.startedAt,
      durationSec: round(Math.max(0, now - record.startMs) / 1000),
      slot: /^P[1-8]$/.test(meta.slot) ? meta.slot : null,
      host: meta.host,
      mode: id(meta.mode),
      arena: id(meta.arena),
      players: meta.players,
      bots: meta.bots,
      snapshotHz: meta.snapshotHz,
      tickRate: meta.tickRate,
      prediction: meta.prediction,
      adaptiveLead: meta.adaptiveLead,
      rttMs: spread(record.rtt),
      jitterMs: jitter(record.rtt),
      snapshotIntervalMs: spread(record.intervals),
      snapshotGapsOver200ms: record.gaps,
      serverTickHz,
      inputLeadTicks: spread(record.lead),
      inputs: {
        sent: record.sent,
        late: record.late,
        early: record.early,
        otherRefused: record.otherRefused,
        skippedTicks: record.skipped,
      },
      corrections: meta.prediction ? {
        count: corrections.length,
        avgPx: corrections.length ? round(mean(corrections)) : 0,
        maxPx: corrections.length ? round(Math.max(...corrections)) : 0,
        snaps: record.snaps,
      } : null,
      frames: {
        avgFps: record.frameMs > 0 ? round((record.frames * 1000) / record.frameMs) : null,
        minFps: record.minFps,
        slowOver50ms: record.slow,
        gapsOver1s: record.pauses,
      },
    };
  }
}

/** The lines of the on-screen view. */
export function diagnosticsLines(live: LiveDiagnostics): string[] {
  const show = (value: number | null, unit = ''): string => value === null ? '—' : `${value}${unit}`;
  const state: { [outcome in MatchOutcome]: string } = {
    ongoing: 'käynnissä', ended: 'päättynyt', left: 'poistuttu', 'connection-lost': 'yhteys katkesi',
  };
  const interval = live.snapshotIntervalMs;
  return [
    `Ottelu: ${live.match === null ? '—' : state[live.match]}`,
    `RTT ${show(live.rttMs, ' ms')} · jitter ${show(live.jitterMs, ' ms')}`,
    `Snapshot-väli ${interval ? `${interval.avg} ms (max ${interval.max})` : '—'}`,
    `Palvelimen tickit ${show(live.serverTickHz, ' Hz')}`,
    `Input lead ${show(live.inputLeadTicks, ' tickiä')}`,
    `Syötteet ${live.sent} · myöhässä ${live.late} · liian aikaisin ${live.early} · muu hylkäys ${live.otherRefused}` +
      ` · ohitetut tickit ${live.skippedTicks}`,
    live.corrections === null
      ? 'Ennakoinnin korjaukset —'
      : `Ennakoinnin korjaukset ${live.corrections} (max ${live.maxCorrectionPx} px, hypyt ${live.snaps})`,
    `FPS ${show(live.fps)}`,
  ];
}
