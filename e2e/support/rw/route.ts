import { loadavg } from 'node:os';
import type { ElectronApplication, Page } from '@playwright/test';
import { readVmPaging } from '../../../test/support/daemon-idle';
import { completeCadence } from '../../../test/support/rw/actor-load';
import { loadVerdict } from '../../../test/support/remote-latency';
import type { NativeRoute } from '../../../test/support/rw/route';
import { beginTransfers, uploadFile, type Transfer } from '../../../test/support/rw/route-transfer';
import { QUIET_READ_EVERY_MS, quietWait } from '../quiet';

export { uploadBytes } from '../../../test/support/rw/route-transfer';

type Bench = {
  mark(ref:string):void;
  transitions(ref:string):{carrier:string|null}[];
  machines():{ref:string;name:string;state:string;carrier:string|null}[];
};
// The app's own word on its link to one machine, null when it isn't up; `mark` starts the record of its transitions afresh.
export async function link({app}:{app:ElectronApplication},{ref,name}:{ref:string;name:string},mark=false) {
  return app.evaluate((_electron,{ref,name,mark})=>{
    const bench = (globalThis as {__maws_remote_bench?:Bench}).__maws_remote_bench;
    if (!bench) throw new Error('remote bench not installed');
    const machine = bench.machines().find(entry => entry.ref === ref && entry.name === name);
    if (machine?.state !== 'up') return null;
    if (mark) bench.mark(ref);
    const transitions = bench.transitions(ref);
    return {carrier:machine.carrier,stable:!transitions.length,
      switched:transitions.some(t=>t.carrier && t.carrier !== machine.carrier)};
  },{ref,name,mark});
}

// An app launched while its route is cut: its link's record starts as soon as it has the link, not once that is up.
export async function watch({app}:{app:ElectronApplication},ref:string) {
  await app.evaluate(async (_electron,ref)=>{
    for (const until = Date.now()+60_000; Date.now() < until; await new Promise(resolve=>setTimeout(resolve,10))) {
      const bench = (globalThis as {__maws_remote_bench?:Bench}).__maws_remote_bench;
      if (bench?.machines().some(entry=>entry.ref===ref)) return bench.mark(ref);
    }
    throw new Error('no link to watch');
  },ref);
}

// On restores or cold setup use another matched scene, not the disconnected
// or cold subject. Sample the returned closure at release, not at final paint.
export async function calibrate(route: NativeRoute, app: ElectronApplication, ref: string, barrier: string) {
  let first = true;
  return route.calibrate(barrier, async () => {
    const sample = await app.evaluate(async (_electron, { ref, first }) => {
      const bench = (globalThis as { __maws_remote_bench?: {
        mark(ref: string): void;
        machines(): { ref: string; state: string; carrier: string | null }[];
        ping(ref: string, count: number): Promise<({carrier: string} | null)[]>;
        transitions(ref: string): unknown[];
      }}).__maws_remote_bench;
      if (!bench) throw new Error('remote bench not installed');
      if (first) bench.mark(ref);
      const link = bench.machines().find(m => m.ref === ref);
      if (!link || link.state !== 'up') return null;
      const start = performance.now();
      const [answer] = await bench.ping(ref, 1);
      const rtt = performance.now() - start;
      if (!answer || answer.carrier !== link.carrier || bench.transitions(ref).length) return null;
      return { carrier: answer.carrier, rtt };
    }, { ref, first });
    first = false;
    return sample;
  });
}

type Options = Omit<Transfer, 'invoke'> & {page: Page};

function transfer({ page, ...fixture }: Options): Transfer {
  return {
    ...fixture,
    async invoke(name, input) {
      // The preload, unlike the renderer client, takes bare session ids.
      const { machine, session } = fixture;
      const target = machine && name === 'git.diff' ? { machine, session }
        : name === 'files.upload' ? machine : undefined;
      const result = await page.evaluate(([name, input, target]) =>
        window.maws.invoke(name as never, input as never, target as never), [name, input, target] as const);
      if (!result.ok) throw new Error('bulk command refused: ' + name);
      return result.value;
    },
  };
}

export const upload = (options: Options) => uploadFile(transfer(options));

// Use an unrelated, already-authorized B session's scratch checkout on the
// same machine. Press immediately on return, then await the finisher in finally.
export function beginPressure({ route, ...options }: Options & { route: NativeRoute | null }) {
  return beginTransfers(transfer(options), route);
}

export class NotQuiet extends Error {}

// One guard per matched batch, after setup. Never turn a missing Mac read
// into a quiet sample. This is additional to the measured runner's host guard.
export async function beginLoad(peers?:{quiet():Promise<boolean>;arm():Promise<void>}) {
  if (process.platform !== 'darwin') throw new Error('Mac load observer required');
  const admission = await quietWait({alsoQuiet:peers?.quiet});
  if (!admission.quiet) throw new NotQuiet(peers ? 'paired actors did not reach quiet admission' : 'Mac did not reach quiet admission');
  if (peers) await peers.arm(); // acknowledged before this Mac's first measurement
  const initial = readVmPaging();
  const read = () => +loadavg()[0].toFixed(2);
  const times = [performance.now()];
  const loads = [read()];
  const timer = setInterval(() => {
    times.push(performance.now());
    loads.push(read());
  }, QUIET_READ_EVERY_MS);
  return () => {
    clearInterval(timer);
    const complete = completeCadence(times,performance.now());
    const verdict = loadVerdict(loads, read());
    const swapouts = readVmPaging().swapouts - initial.swapouts;
    return { valid: complete && admission.quiet && !verdict.void && swapouts === 0, quiet: admission.quiet, swapouts, ...verdict };
  };
}
