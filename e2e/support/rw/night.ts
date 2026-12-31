// One uninterrupted exercise of a pair, isolated from the other exercises and the RW8 samples.
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { freezeTree } from '../../../test/support/rw/night-freeze';
import { routeFailure } from '../../../test/support/rw/paired';
import { shortRehearsal, faultAt, nightFile, type NightEvidence, type NightSlot, type RunFile } from '../../../test/support/rw/two-macs';
import { B_NAME } from '../remote-scene';
import { journeys } from './journeys';
import { runNative } from './rig';
import { NotQuiet, beginLoad, link } from './route';
import { otherMac } from './two-macs';

export async function exercise(slot: NightSlot, run: RunFile, dir: string) {
  const { key, ordinal, part } = slot;
  const { collection } = run;
  const rehearsal = shortRehearsal(run.rehearsal);
  const other = otherMac(run, { collection, key, ordinal });
  const file = nightFile(dir, key);
  if (existsSync(file)) throw new Error('already attempted');
  const evidence: NightEvidence = { key, started: false, complete: false };
  const start = performance.now();
  let typing: ((valid: boolean) => string) | undefined;
  const write = () => {
    evidence.seconds = Math.round((performance.now() - start) / 1000);
    writeFileSync(file + '.new', JSON.stringify(evidence), { mode: 0o600 });
    renameSync(file + '.new', file);
  };
  write();
  try {
    await runNative({ other, collection, ordinal, cell: slot.cell, night: { switchable: part === 'recovery' } }, journeys, async n => {
      const endLoad = run.rehearsal ? undefined : await beginLoad();
      try {
        const route = n.route!;
        const peer = { ref: n.scene!.b.ref, name: B_NAME };
        evidence.hostLoad = await other.load();
        const meter = () => ({ ...route.traffic, revision: route.revision });
        const before = meter();
        if ((await link(n.app, peer, true))?.carrier !== slot.carrier) throw new Error('wrong starting route');
        evidence.started = true;
        write();
        switch (part) {
          case 'keys': {
            const { keys, keysReport } = await import('./night-keys');
            const data = await keys(n, rehearsal);
            evidence.result = data;
            typing = valid => keysReport(data, valid);
            break;
          }
          case 'history-A': case 'history-B': {
            const { history, historyReport } = await import('./night-history');
            const data = await history(n, rehearsal);
            evidence.result = data;
            evidence.summary = historyReport(data);
            if (data.failedAt || data.samples.length !== data.goal) evidence.fault = 'incomplete history';
            break;
          }
          case 'recovery': {
            const { recovery, recoveryReport } = await import('./night-recovery');
            const data = await recovery(n, rehearsal, async ms => {
              await other.freeze();
              try {
                const resume = await freezeTree(n.app.app.process());
                try {
                  await wait(ms);
                  // Price the first possible recovery, including the cross-Mac control reply.
                  return { start: performance.now(), traffic: route.traffic };
                } finally { resume(); }
              } finally { await other.thaw(); }
            });
            evidence.result = data;
            evidence.summary = recoveryReport(data);
            if (!data.pass) evidence.fault = 'recovery failed';
            break;
          }
          case 'mixed': {
            const { mixed, mixedReport } = await import('./night-mixed');
            const data = await mixed(n, rehearsal);
            evidence.result = data;
            evidence.summary = mixedReport(data);
            if (data.verdict !== 'PASS') evidence.fault = 'mixed work failed';
            break;
          }
        }
        // History relaunches the app and recovery changes route. They witness each link themselves.
        if (part === 'keys' || part === 'mixed') {
          const fault = routeFailure(slot.cell.path, { before, after: meter(), link: await link(n.app, peer) });
          if (fault) evidence.fault = fault;
        }
      } finally { evidence.load = endLoad?.(); write(); }
    });
    evidence.complete = !evidence.fault;
  } catch (error) {
    evidence.fault = error instanceof NotQuiet ? 'not quiet' : error instanceof Error && /^keys: failed while [a-zA-Z .:()]+$/.test(error.message) ? error.message : faultAt(error);
  } finally {
    if (typing) evidence.summary = typing(evidence.complete && evidence.load?.valid === true);
    write();
  }
}
