// The app Mac's half of RW8's two-Mac check: makes the attempts one after another, each a Playwright process with its own
// scratch, and reports them. scripts/rw-two-macs-mini.sh starts it; the other Mac is there by then.
//   two-macs-run.ts run DIR --minutes N [--keys]        DIR holds run.json; evidence goes to DIR/evidence
//   two-macs-run.ts report DIR [--keys] [--simulated FILE]
//   two-macs-run.ts clear LEDGER                        ends and removes what a stopped attempt left
// Exit 0 when the attempts are made, 1 for a fault of the harness, 3 when this Mac stayed loaded, 4 when time ran out.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { begin, clear, strangers } from './leftovers.ts';
import { runSlots, timeLimit } from './small-run.ts';
import { ATTEMPT_MINUTES, attemptFile, isVoid, MOST, noticed, owed, readAttempts, report, reportText, ROUNDS, round, runFile, simulatedReport, type PairAttempt, type Work } from './two-macs.ts';

const tree = fileURLToPath(new URL('../../..', import.meta.url));

/** How an attempt ended, for the runner that decides whether to go on. */
export function endOf(record: PairAttempt | null) {
  if (!record) return { end: 'refused before it was made', fault: true, refused: true, load: false, cleanup: false };
  const busy = record.quiet === false || (record.attempt !== null && isVoid(record));
  const fault = record.attempt === null && !busy;
  const end = busy ? 'void: this Mac was busy' : fault ? 'fault: ' + (record.error ?? 'it died') : noticed(record).join('; ') || 'as it should';
  return { end, fault, refused: false, load: busy, cleanup: /cleanup/.test(record.error ?? '') };
}

/** The run's exit after some of its attempts, or null where it goes on: past faults that were not two in a row. */
export const exitAfter = ({ exit, stop }: { exit: number; stop?: string }) => stop === undefined ? null : stop === timeLimit ? 4 : exit;

function attempt(dir: string, ledger: string, { key, ordinal }: Work, alone = false) {
  const out = join(dir, 'evidence', alone ? 'alone' : ''), file = attemptFile(out, key, ordinal);
  begin(ledger, strangers());
  const log = openSync(join(out, 'logs', key.replace(/[/:]/g, '-') + '-' + ordinal + '.log'), 'w', 0o600);
  const start = performance.now();
  try {
    spawnSync(join(tree, 'node_modules/.bin/playwright'), ['test', '-c', 'e2e/rw.config.ts', '-g', 'two-Mac attempt'], {
      cwd: tree, stdio: ['ignore', log, log], timeout: (ATTEMPT_MINUTES - 1) * 60_000, killSignal: 'SIGKILL',
      env: { ...process.env, RW_LEDGER: ledger, RW_PAIR: join(dir, 'run.json'), RW_OUTPUT: out, RW_KEY: key, RW_ORDINAL: String(ordinal), ...(alone && { RW_PAIR_ALONE: '1' }) },
    });
  } finally { closeSync(log); }
  const record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as PairAttempt : null;
  const { end, ...rest } = endOf(record);
  return { ...rest, line: `${alone ? 'one-Mac rig, ' : ''}${key}#${ordinal} ${end}: ${((performance.now() - start) / 1000).toFixed(0)} s, round trip ${record?.attempt?.rtt ?? '–'} ms` };
}

async function run(dir: string, minutes: number, keys: boolean): Promise<number> {
  const { rehearsal } = runFile.parse(JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')));
  const out = join(dir, 'evidence');
  for (const logs of ['logs', ...(rehearsal ? ['alone/logs'] : [])]) mkdirSync(join(out, logs), { recursive: true, mode: 0o700 });
  const ledger = join(realpathSync(dir), 'running'), until = performance.now() + minutes * 60_000;
  for (let turn = 0; turn < (rehearsal === '.' ? 1 : MOST); turn++) {
    const all = rehearsal || turn < ROUNDS ? round(turn, keys) : owed(readAttempts(out, keys), keys);
    const work = rehearsal ? all.filter(({ key }) => new RegExp(rehearsal).test(key)) : all;
    if (work.length === 0) break;
    // A rehearsal takes each cell on the one-Mac rig too: what fails there as well is not this check's. And it goes on
    // past faults, where the owner's run stops at two in a row.
    const calls = rehearsal ? work.flatMap((item) => [false, true].map((alone) => ({ items: [item], alone }))) : [{ items: work, alone: false }];
    for (const { items, alone } of calls) {
      const exit = exitAfter(await runSlots(items, {
        minutes: (until - performance.now()) / 60_000, slot: ATTEMPT_MINUTES, run: async (item) => attempt(dir, ledger, item, alone), clear: () => clear(ledger),
        now: () => performance.now(), sleep: async (ms) => { await wait(ms); }, load: () => rehearsal ? 0 : +loadavg()[0]!.toFixed(2),
        say: (line) => console.log(new Date().toISOString().slice(11, 19) + 'Z ' + line),
      }));
      if (exit !== null) return exit;
    }
  }
  return 0;
}

async function main() {
  const { positionals: [command, path], values } = parseArgs({ allowPositionals: true,
    options: { minutes: { type: 'string' }, keys: { type: 'boolean', default: false }, simulated: { type: 'string' } } });
  if (!path) throw new Error('two-macs-run.ts run|report|clear PATH');
  if (command === 'run') { process.exitCode = await run(path, Number(values.minutes), values.keys); return; }
  if (command === 'clear') {
    const { ended, left } = await clear(path);
    for (const line of ended) console.log('ended ' + line);
    for (const line of left) console.log('STILL RUNNING ' + line);
    process.exitCode = left.length ? 1 : 0;
    return;
  }
  if (command !== 'report') throw new Error('two-macs-run.ts run|report|clear PATH');
  const attempts = readAttempts(join(path, 'evidence'), values.keys);
  if (attempts.length === 0) { console.error('no attempt in ' + join(path, 'evidence') + ': nothing to report'); process.exitCode = 1; return; }
  const simulated = values.simulated ? simulatedReport.parse(JSON.parse(readFileSync(values.simulated, 'utf8'))) : undefined;
  const result = report(attempts, values.keys, simulated);
  writeFileSync(join(path, 'report.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  console.log(reportText(result) + `\n${attempts.filter(isVoid).length} attempts were void.`);
}

// The real path: started through a link, it would otherwise do nothing and say so to nobody.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(error); process.exitCode = 2; }
}
