// A build's `mawsd` as a scratch profile's LaunchAgent (P5 O5 M4 and M6; docs/doperpowers/plans/
// 2026-10-31-p5-o5-chromium.md, acceptance 6), for e2e:daemon-unit's packaged case: `program`'s `mawsd` installed for the
// profile (`<entry> install --profile <profile> --label dev.maws.mawsd.e2e-<run>-<case>`, under its runtime as Node), with
// the scene's environment added to the plist (the e2e mark, the scratch engine store) and the job loaded again, then its
// `daemon.status` answered as a unit.
//
// It loads a LaunchAgent, so it runs in CI alone (./daemon-unit-guard.mjs's refusal) and on a Mac, and never on the
// mini's home instance, where the owner's own unit lives (homeInstanceRefusal: thrown before anything is installed, a
// failure, never a skip); `remove` boots the job
// out and deletes its plist, and the gate job's sweep (.github/scripts/launchd-sweep.sh) removes whatever a failed run
// left under the label prefix.
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { expect } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import type { DaemonStatus } from '@shared/ipc/schema/daemon';
import { reachMachine } from '../../src/mawsd/machine-client';
import { homeInstanceRefusal, OWNER_UNIT_LABEL } from './daemon-unit-guard.mjs';

const UID = process.getuid?.() ?? -1;
const SERVE_WITHIN_MS = 45_000; // launchd's start, and a restart past its ThrottleInterval (10 s)

export interface UnitDaemon {
  label: string;
  pid: number; // the unit's `mawsd` once it served with the scene's environment
  status(): Promise<DaemonStatus>;
  request<T>(name: string, input?: unknown, timeoutMs?: number): Promise<T>; // a bare machine.sock client's, as the CLI's
  remove(): void;
}

function jobPid(label: string): number | null {
  const printed = spawnSync('launchctl', ['print', `gui/${UID}/${label}`], { encoding: 'utf8' });
  if (printed.status !== 0) return null;
  const pid = /^\s*pid = (\d+)$/m.exec(printed.stdout);
  return pid ? Number(pid[1]) : null;
}

// A packaged app's `mawsd` (P5 O5 M6, acceptance 6): its own binary as Node, its entry inside the asar, as the app
// installs its unit; the unit's `mawsd` then runs from the bundle and spawns the bundle's binary as the render host
export const packagedProgram = (executable: string) => ({ runtime: executable, entry: join(dirname(dirname(executable)), 'Resources', 'app.asar', 'out', 'main', 'mawsd.js') });

// `env`: what the plist adds to the unit's own environment; `program`: the binary and entry the command line runs under
// (the unit runs the same)
export async function installUnitDaemon(o: { userData: string; label: string; env: Record<string, string>; program: { runtime: string; entry: string } }): Promise<UnitDaemon> {
  const refused = homeInstanceRefusal(process.env, spawnSync('launchctl', ['print', `gui/${UID}/${OWNER_UNIT_LABEL}`], { encoding: 'utf8' }).status === 0);
  if (refused !== null) throw new Error(`a unit mawsd for ${o.label}: ${refused}`);
  const { runtime, entry: mawsd } = o.program;
  expect(existsSync(runtime), `${runtime} exists`).toBe(true);
  // an entry inside an asar is the bundle's to read (its binary as Node does); this process sees the archive alone
  const onDisk = mawsd.includes(`.asar${sep}`) ? mawsd.slice(0, mawsd.indexOf(`.asar${sep}`) + '.asar'.length) : mawsd;
  expect(existsSync(onDisk), `${onDisk} exists`).toBe(true);
  const plist = join(homedir(), 'Library', 'LaunchAgents', `${o.label}.plist`);
  const cliEnv: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete cliEnv.MAWS_USER_DATA;
  delete cliEnv.MAWS_MAWSD_LABEL;
  const remove = () => {
    spawnSync('launchctl', ['bootout', `gui/${UID}/${o.label}`]);
    rmSync(plist, { force: true });
  };
  const installed = spawnSync(runtime, [mawsd, 'install', '--profile', o.userData, '--label', o.label], { encoding: 'utf8', env: cliEnv, timeout: 60_000 });
  expect(installed.status, `${installed.stdout}${installed.stderr}`).toBe(0);
  try {
    // the scene's environment, then the job loaded again with it (bootout ends the first mawsd, which served nothing yet)
    spawnSync('launchctl', ['bootout', `gui/${UID}/${o.label}`]);
    for (const [key, value] of Object.entries(o.env)) {
      const set = spawnSync('plutil', ['-replace', `EnvironmentVariables.${key}`, '-string', value, plist], { encoding: 'utf8' });
      expect(set.status, `plutil ${key}: ${set.stderr}`).toBe(0);
    }
    await expect.poll(() => jobPid(o.label), { timeout: 15_000, message: 'the first mawsd booted out' }).toBeNull();
    const loaded = spawnSync('launchctl', ['bootstrap', `gui/${UID}`, plist], { encoding: 'utf8' });
    expect(loaded.status, `launchctl bootstrap: ${loaded.stderr}`).toBe(0);

    const paths = daemonPaths(o.userData);
    const request = async <T>(name: string, input?: unknown, timeoutMs?: number): Promise<T> => {
      const reached = await reachMachine(paths, { build: 'e2e-unit-daemon' });
      if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
      try {
        const answer = await reached.link.request(name, input, timeoutMs);
        if (!answer.ok) throw new Error(`${name}: ${answer.error.code} ${answer.error.message}`);
        return answer.value as T;
      } finally {
        reached.link.close();
      }
    };
    const status = () => request<DaemonStatus>('daemon.status');
    let pid: number | null = null;
    await expect
      .poll(async () => {
        pid = jobPid(o.label);
        const read = pid === null ? null : await status().catch(() => null);
        return read !== null && read.pid === pid && read.kind === 'unit';
      }, { timeout: SERVE_WITHIN_MS, message: `the unit ${o.label}'s mawsd answers daemon.status` })
      .toBe(true);
    return { label: o.label, pid: pid!, status, request, remove };
  } catch (error) {
    remove();
    throw error;
  }
}
