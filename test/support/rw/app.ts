// Private scratch only. The producer and the Mac agree on a barrier before a request;
// no prompt, transcript, engine id, launch id or path belongs in a trial.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export { record } from './observation.ts';

export const streamText = (stream: number, index: number) => String(stream).padStart(8, '0') + String(index).padStart(8, '0');

export function appReplay(scratch: string) {
  const bin = join(scratch, 'rw-engine');
  const arg = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const script = join(__dirname, 'app-engine.mjs');
  writeFileSync(bin, `#!/bin/sh\nexec ${arg(process.execPath)} --experimental-strip-types --no-warnings ${arg(script)} ${arg(scratch)} "$@"\n`, { mode: 0o700 });
  return bin;
}

export interface Trace {
  kind: string;
  at: number;
  launch: string;
  barrier?: string;
  index?: number;
}

export function appTrace(scratch: string, engine: string): Trace[] {
  const path = join(scratch, engine + '.trace');
  if (!existsSync(path)) return [];
  const data = readFileSync(path, 'utf8');
  return data.split('\n').slice(0, -1).map(line => JSON.parse(line));
}

// Take the baseline *after* the second device's independent launch. Count the attempted
// write too: a stale answer can reach the wrong process and be refused there.
export function diagnoseStale(before: Trace[], after: Trace[]) {
  const original = before.find(event => event.kind === 'launch');
  if (!original || before.length > after.length) throw new Error('missing launch baseline');
  const delta = after.slice(before.length);
  const attempts = delta.filter(event => event.kind === 'stop' || event.kind === 'answer' || event.kind === 'misdirected');
  return {
    acquisitions: delta.filter(event => event.kind === 'launch').length,
    deliveries: attempts.length,
    successorHit: attempts.some(event => event.launch !== original.launch),
  };
}

export type HostMarks = [string, number][];

// Admission is a lower-bound witness at the engine pipe: e.g. the "started"
// lifecycle can prove entry, but a toolbar callback or user bubble never can.
export function delivery(trace: Trace[], barrier: string, effect: string, launch: string) {
  const marks: HostMarks = [];
  const relevant = trace.filter(t => t.barrier === barrier);
  const first = effect === 'interrupted' ? 'stop' : effect === 'settled' ? 'answer' : 'receive';
  const stages = effect === 'observed' ? [first, 'snapshot'] : [first, 'admit', effect];
  const names = effect === 'observed' ? ['receive', 'snapshot'] : ['receive', 'admit', 'effect'];
  const violation = relevant.some(t => t.launch !== launch || t.kind === 'misdirected') ? 'wrong-target' as const :
    relevant.some(t => t.kind === 'unexpected') ? 'text-loss' as const :
    relevant.filter(t => t.kind === first).length > 1 ? 'duplicate' as const : undefined;
  let start = 0;
  for (const event of relevant) {
    if (event.launch !== launch || event.kind !== stages[marks.length]) continue;
    if (!marks.length) start = event.at;
    marks.push([names[marks.length], Math.ceil(event.at - start)]);
  }
  return { marks, violation, result: !violation && marks.length === stages.length ? effect : 'unknown' };
}
