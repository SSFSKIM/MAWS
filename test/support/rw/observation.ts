// The Playwright process survives both app and service restarts. It owns only the Mac clock.
import { applicability, attemptSchema, hostMarks, readAttempt, requireEvidence } from './evidence.ts';
import { deadline, streamMarkers, type Cell } from './scenarios.ts';
import type { z } from 'zod';

export type Trial = z.infer<typeof attemptSchema>;
export type Executor = Omit<Trial['executor'], 'wireBytes'>;
export type Intervention = keyof Trial['sender']['interventions'];
export type Violation = Trial['violations'][number];
type Route = Trial['sender']['hops']['route'];

// Fixed before the last 8192 × 256 B on both builds, outside even the
// larger 2 MiB initial window without counting any framing overhead.
export const olderEnd = 24575;

export function record(ordinal: number, row: number) {
  return String(ordinal).padStart(8, '0') + String(row).padStart(8, '0') + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(10).slice(0,239) + '\n';
}

export class Observation {
  readonly barrier: string;
  private readonly sender: Trial['sender'];
  private readonly violations: Violation[] = [];
  private readonly clock: () => number;
  private origin?: number;
  private progress = 0;
  private next = 0;
  private ended?: number;
  private failed = false;
  private freeze?: () => void;

  get started() { return this.origin !== undefined; }

  onEnd(freeze: () => void) {
    requireEvidence(!this.freeze && this.ended === undefined, 'already stopped');
    this.freeze = freeze;
  }

  stop() {
    if (this.ended !== undefined || !this.started) return;
    this.ended = this.nextMark ? this.elapsed() : this.progress;
    this.freeze?.();
  }

  fail() {
    requireEvidence(this.started, 'failure before action');
    this.stop();
    this.failed = true;
  }

  // A host write can succeed without the requesting page receiving it. Keep
  // that independent witness and all earlier sender marks, never the suffix.
  unproven(mark:string) {
    this.fail();
    const index=this.sender.marks.findIndex(([name])=>name===mark);
    if (index<0) return;
    this.sender.marks.length=index;
    this.next=this.cell.scene.marks.indexOf(mark);
    this.violate('gap');
    if (!this.sender.marks.some(([name])=>name==='current')) this.sender.result='unknown';
  }

  // The driver died with the route it was driving, so no host witness came back. Keep what the Mac alone can vouch for:
  // nothing a host has to corroborate (a receipt, a result), and no violation for lacking it.
  lost(): Executor {
    this.fail();
    const {scene} = this.cell;
    const at = this.sender.marks.findIndex(([name]) => name === 'receipt' || name === (scene.marks.includes('current') ? 'current' : scene.marks.at(-1)) ||
      (scene.bytes > 0 && name !== 'window' && scene.marks.includes(name)));
    if (at >= 0) this.sender.marks.length = at;
    this.effect('unknown',0);
    const {endpoint,daemon,bridge,inbox,uplink} = applicability(this.cell);
    const hop = (applies:boolean) => applies ? 'failed' as const : 'na' as const;
    return {barrier:this.barrier,clock:'host',owner:scene.owner,marks:[],reads:0,repeated:0,result:'unknown',
      hops:{endpoint:hop(endpoint),daemon:hop(daemon),bridge:hop(bridge),inbox:hop(inbox),uplink:hop(uplink)}};
  }

  readonly cell: Cell;
  readonly ordinal: number;
  private readonly collection: string;

  constructor(collection: string, cell: Cell, ordinal: number, clock = () => performance.now()) {
    requireEvidence(/^[0-9a-f]{32}$/.test(collection) && cell.sender === 'mac'
      && Number.isInteger(ordinal) && ordinal >= 0 && ordinal < cell.count, 'bad native slot');
    this.collection = collection;
    this.cell = cell;
    this.ordinal = ordinal;
    this.clock = clock;
    this.barrier = collection + ':' + cell.key + '#' + ordinal;
    this.sender = {
      clock: 'mac', barrier: this.barrier, start: cell.scene.start, result: 'unknown', bytes: 0, marks: [],
      confirmation: null, interventions: { retries: 0, stalls: 0, flaps: 0, disruptions: 0, retypes: 0, clicks: 0 },
      hops: { window: 'real', route: 'na' },
    };
  }

  private release?: () => void;
  onStart(release: () => void) {
    requireEvidence(!this.release && this.origin === undefined, 'already armed');
    this.release = release;
  }

  start() { this.startAt(this.clock()); }

  startAt(origin:number) {
    requireEvidence(this.origin === undefined, 'duplicate trigger');
    this.release?.();
    this.origin = origin;
  }

  get startedAt() {
    requireEvidence(this.origin !== undefined, 'missing trigger');
    return this.origin;
  }

  elapsed() {
    requireEvidence(this.origin !== undefined, 'missing trigger');
    return Math.ceil(this.clock() - this.origin);
  }

  get nextMark() { return this.cell.scene.marks[this.next]; }

  mark(name: string) {
    requireEvidence(this.ended === undefined, 'observation already stopped');
    const time = this.elapsed();
    if (!['callback', 'partial', 'cached', 'progress'].includes(name)) {
      requireEvidence(this.cell.scene.marks[this.next] === name, 'missing preceding observation');
      this.next++;
    }
    if (name !== 'callback') {
      if (time - this.progress >= 1000) this.intervene('stalls');
      this.progress = time;
    }
    this.sender.marks.push([name, time]);
    if (!this.nextMark) this.stop();
  }

  effect(result: string, bytes: number) {
    this.sender.result = result;
    this.sender.bytes = bytes;
  }

  violate(name: Violation) { this.violations.push(name); }
  intervene(name: Intervention) { this.sender.interventions[name]++; }
  confirm(from: number, to: number) { this.sender.confirmation = [from, to]; }

  finish(host: unknown, calibration: unknown, route: Route, failure?: Exclude<Trial['outcome'], 'ok'>): Trial {
    this.stop();
    const end = this.ended ?? this.elapsed();
    const executor = attemptSchema.shape.executor.parse(host);
    const probe = attemptSchema.shape.probe.parse(calibration);
    const sender = structuredClone(this.sender);
    sender.hops.route = route;
    const violations = [...this.violations];
    const { scene } = this.cell;
    if (this.next < scene.marks.length && end - this.progress >= 1000) sender.interventions.stalls++;
    // An uncorroborated paint is a violation, not a valid nested X1 interval.
    const required = hostMarks(scene.effect);
    const fresh = scene.marks.includes('current') ? 'current' : scene.marks.at(-1)!;
    const seen = new Set(executor.marks.map(([name]) => name));
    const unproven = sender.marks.findIndex(([name]) =>
      (name === 'receipt' && !seen.has('admit')) ||
      (name === fresh && (!seen.has(required.at(-1)!) || executor.result !== scene.effect)));
    if (unproven >= 0) {
      sender.marks.length = unproven;
      violations.push('false-state');
      sender.result = 'unknown';
    }
    if (sender.bytes !== scene.bytes) {
      // A failed virtual-page audit invalidates result paints, but not an
      // independently witnessed window, progress indicator or callback.
      const at = sender.marks.findIndex(([name])=>name!=='window' && scene.marks.includes(name));
      if (at >= 0) {
        sender.marks.length = at;
        sender.result = 'unknown';
        violations.push('gap');
      }
    }
    const complete = sender.result === scene.effect && executor.result === scene.effect
      && this.next === scene.marks.length && (route === 'real' || route === 'standin' || route === 'na');
    const trial: Trial = {
      outcome: end >= deadline ? 'timeout' : failure ?? (this.failed ? 'failed' : complete ? 'ok' : this.next ? 'partial' : 'failed'),
      end, violations, sender, executor, probe,
      ...(scene.id.endsWith('/stream') && { marker: streamMarkers[this.ordinal % streamMarkers.length] }),
    };
    readAttempt(this.cell, this.ordinal, trial, this.collection);
    return trial;
  }
}

type Entry = { id:string; text:string };
export function windowRows(rows:Entry[], ordinal:number, last:number) {
  return rows.length === 32 && new Set(rows.map(r => r.id)).size === 32 &&
    rows.every(({text},i) => text === record(ordinal,last - 31 + i).slice(0,-1));
}

// The delivery and record zero have identical text. Require a *new* rendered row
// in conversation order after the last seeded assistant, not just any match.
export function newEntry(rows:Entry[], ordinal:number, before:string[] = []) {
  const anchor = rows.findLastIndex(r => r.text === record(ordinal,31).slice(0,-1));
  const tail = rows.at(-1);
  return anchor >= 0 && anchor === rows.length - 2 && !!tail &&
    !before.includes(tail.id) && tail.text === record(ordinal,0).slice(0,-1);
}

type Key={writer:string;seq:number};
export function reconciled(before:Key[],after:{key:Key;state:string;resentAs?:Key}[],fresh:boolean) {
  return fresh && before.length===1 && after.length===1 && after[0].state==='entered' && !after[0].resentAs &&
    after[0].key.writer===before[0].writer && after[0].key.seq===before[0].seq;
}
