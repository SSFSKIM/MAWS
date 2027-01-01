// The app Mac's half of RW8's two-Mac check: makes the attempts one after another, each a Playwright process with its own
// scratch, and reports them. scripts/rw-two-macs-mini.sh starts it; the other Mac is there by then.
//   two-macs-run.ts run DIR --minutes N       DIR holds run.json; evidence goes to DIR/evidence
//   two-macs-run.ts report DIR [--simulated FILE]
//   two-macs-run.ts clear LEDGER              ends and removes what a stopped attempt left
// Exit 0 when the attempts are made, 1 for a fault of the harness, 3 when this Mac stayed loaded, 4 when time ran out.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { begin, clear } from './leftovers.ts';
import { runSlots, timeLimit } from './run-slots.ts';
import { shortRehearsal, changesByDirection, nightSlots, readNight, otherWay, type NightEvidence, ATTEMPT_MINUTES, attemptFile, isVoid, MOST, noticed, owed, readAttempts, report, reportText, ROUNDS, round, runFile, simulatedReport, type PairAttempt, type Work } from './two-macs.ts';

const tree = fileURLToPath(new URL('../../..', import.meta.url));

/** How an attempt ended, for the runner that decides whether to go on. */
export function endOf(record: PairAttempt | null) {
  if (!record) return { end: 'refused before it was made', fault: true, refused: true, load: false, cleanup: false };
  const busy = record.quiet === false || (record.attempt !== null && isVoid(record));
  const fault = record.attempt === null && !busy;
  const end = busy ? 'void: this Mac was busy' : fault ? 'fault: ' + (record.error ?? 'it died') : noticed(record).join('; ') || 'as it should';
  return { end, fault, refused: false, load: busy, cleanup: /cleanup/.test(record.error ?? '') };
}

/** A returned diagnostic can fail its checks. Keep that failure in the report without treating it as a broken rig.
 * The result alone isn't enough: the child writes it before teardown, which can still throw (faultAt) or be killed. */
export function endOfNight(data: NightEvidence | null, status: number | null) {
  const load = status === 0 && data?.fault === 'not quiet';
  const cleanup = /cleanup/.test(data?.fault ?? '');
  const finding = data?.result != null && data.fault && !data.fault.startsWith('fault: ') && !cleanup;
  const fault = status !== 0 || cleanup || (!data?.complete && !load && !finding);
  return { end: data?.fault ?? (fault ? 'incomplete' : 'observed'), fault, refused: !data, load, cleanup };
}

/** The run's exit after some of its attempts, or null where it goes on: past faults that were not two in a row. */
export const exitAfter = ({ exit, stop }: { exit: number; stop?: string }) => stop === undefined ? null : stop === timeLimit ? 4 : exit;

function attempt(dir: string, ledger: string, { key, ordinal }: Work, slot: number) {
  const out = join(dir, 'evidence'), file = attemptFile(out, key, ordinal);
  begin(ledger);
  const start = performance.now();
  const child = spawnSync(join(tree, 'node_modules/.bin/playwright'), ['test', '-c', 'e2e/rw.config.ts', '-g', 'two-Mac attempt'], {
    cwd: tree, stdio: 'ignore', timeout: (slot - 1) * 60_000, killSignal: 'SIGKILL',
    env: { ...process.env, RW_LEDGER: ledger, RW_PAIR: join(dir, 'run.json'), RW_OUTPUT: out, RW_KEY: key, RW_ORDINAL: String(ordinal) },
  });
  const record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const seconds = ((performance.now() - start) / 1000).toFixed(0);
  if (key.startsWith('night/')) {
    const { end, ...rest } = endOfNight(record as NightEvidence | null, child.status);
    return { ...rest, line: `${key} ${end}: ${seconds} s` };
  }
  const { end, ...rest } = endOf(record as PairAttempt | null);
  return { ...rest, line: `${key}#${ordinal} ${end}: ${seconds} s, round trip ${record?.attempt?.rtt ?? '–'} ms` };
}

export async function run(dir: string, minutes: number, { perform, load, say }: {
  perform: typeof attempt; load: () => number; say: (line: string) => void;
}): Promise<number> {
  const { rehearsal, only } = runFile.parse(JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')));
  const pattern = rehearsal ?? only ?? '.';
  const out = join(dir, 'evidence');
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const ledger = join(realpathSync(dir), 'running'), until = performance.now() + minutes * 60_000;
  let failed = false;
  const streak = { fault: 0, load: 0 };
  const call = async (items: Work[], slot: number) => {
    if (!items.length) return null;
    const result = await runSlots(items, {
      minutes: (until - performance.now()) / 60_000, slot, streak,
      run: async item => perform(dir, ledger, item, slot), clear: () => clear(ledger),
      now: () => performance.now(), sleep: async ms => { await wait(ms); }, load: rehearsal ? () => 0 : load, say,
    });
    if (result.faults) failed = true;
    return exitAfter(result);
  };
  // One round of the old comparison before the long exercises; the second and any tie-breaks last,
  // so a slow slot cannot consume the time for an entire journey that hasn't run yet.
  for (let turn = 0; turn < (rehearsal ? 1 : MOST); turn++) {
    const all = only || turn < ROUNDS ? round(turn) : owed(readAttempts(out));
    const work = all.filter(({ key }) => new RegExp(pattern).test(key));
    const end = await call(work, ATTEMPT_MINUTES);
    if (end !== null) return end;
    if (turn === 0) {
      for (const slot of nightSlots(pattern)) {
        const stop = await call([slot], shortRehearsal(rehearsal) ? ATTEMPT_MINUTES : slot.minutes);
        if (stop !== null) return stop;
      }
    }
    if (!work.length) break;
  }
  return failed ? 1 : 0;
}

async function main() {
  const { positionals: [command, path], values } = parseArgs({ allowPositionals: true,
    options: { minutes: { type: 'string' }, simulated: { type: 'string' } } });
  if (!path) throw new Error('two-macs-run.ts run|report|clear PATH');
  if (command === 'run') {
    process.exitCode = await run(path, Number(values.minutes), {
      perform: attempt, load: () => +loadavg()[0]!.toFixed(2),
      say: line => console.log(new Date().toISOString().slice(11, 19) + 'Z ' + line),
    });
    return;
  }
  if (command === 'clear') {
    const { ended, left } = await clear(path);
    for (const line of ended) console.log('ended ' + line);
    for (const line of left) console.log('STILL RUNNING ' + line);
    process.exitCode = left.length ? 1 : 0;
    return;
  }
  if (command !== 'report') throw new Error('two-macs-run.ts run|report|clear PATH');
  const out = join(path, 'evidence');
  const attempts = readAttempts(out);
  const { rehearsal, only, build } = runFile.parse(JSON.parse(readFileSync(join(path, 'run.json'), 'utf8')));
  const pattern = rehearsal ?? only;
  const night = readNight(out, pattern);
  const simulated = values.simulated ? simulatedReport.parse(JSON.parse(readFileSync(values.simulated, 'utf8'))) : undefined;
  const result = report(attempts, pattern, simulated);
  const missing = night.filter(n => !n.complete);
  const bad = attempts.filter(a => a.error || ((a.attempt?.outcome !== 'ok' || a.attempt.violations.some(v => v !== 'text-loss')) && otherWay(a) === null));
  const complete = !missing.length && (night.length > 0 || result.cells.length > 0) && (rehearsal ?
    !bad.length && result.cells.every(c => c.made === 1) : !result.unread);
  const recovery = night.some(n => n.key.startsWith('night/recovery:')) ? changesByDirection(night) : [];
  writeFileSync(join(path, 'report.json'), JSON.stringify({ ...result, build, recovery, complete, rehearsal: !!rehearsal, night }, null, 2), { mode: 0o600 });
  console.log([
    '# RW12 · Staging 23 (58c22de870) · ' + (rehearsal ? 'rehearsal only — not two-Mac timings' : 'mini to MacBook'),
    ...(build ? [`Product ${build.release} · instruments ${build.instruments} · producer ${build.producer} · output SHA-256 ${build.output}`] : []),
    complete ? 'All selected exercises recorded.' : 'INCOMPLETE — see missing, failed or interrupted exercises below.',
    'Private test hub, scripted engine. A is a terminal session, B an app session. Load-invalid timings are observations only.',
    ...(result.cells.length ? ['## RW8 comparison', 'Same five journeys. Small samples, no p95. Marks in attempt order; no pooling.',
      reportText(result), attempts.filter(isVoid).length + ' void attempts.',
      ...bad.map(a => a.key + ' #' + a.ordinal + ': ' + (a.error ?? a.attempt?.outcome ?? 'unknown'))] : []),
    ...(recovery.length ? ['## Recovery by direction', 'SIGSTOP/SIGCONT of the private app and daemon process trees stands in for sleep. The Macs and network stay awake. Freezes are single observations. Changes: no p95 without 40 verified, load-valid samples.',
      ...recovery.map(r => `${r.from} → ${r.to}: ${r.verified}/${r.made} verified; current within 1 s: ${r.withinSecond}. Current p95: ${r.currentP95 ?? '—'} ms; upload p95: ${r.uploadP95 ?? '—'} ms.`)] : []),
    ...night.flatMap(n => ['## ' + n.key, [
      n.complete ? 'Recorded' : 'INCOMPLETE: ' + (n.fault ?? 'interrupted'),
      n.seconds !== undefined ? n.seconds + ' s' : '', n.hostLoad !== undefined ? 'host load ' + n.hostLoad : '',
      n.load ? (n.load.valid ? 'load valid' : 'LOAD INVALID — no timing verdict') : '',
    ].filter(Boolean).join(' · '), n.summary ?? 'No complete observation.']),
  ].join('\n\n'));
  if (!complete) process.exitCode = 1;
}

// The real path: started through a link, it would otherwise do nothing and say so to nobody.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(error); process.exitCode = 2; }
}
