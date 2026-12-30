// The world of a run for its tests: an org with real keys and this device's own step-up over them, the machine of
// ./service.fake.ts behind ssh, and a pack whose installer is a stand-in that answers as `mawsd install --json --update` does and
// moves that machine. The record and the links are real files. Test-only.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { generateSigningKey, keyId, memoryOrgView, type SignedOrgState } from 'org-protocol';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_RESTART_CAPABILITY } from '@shared/machine/restart';
import { MACHINE_SAYS_CAPABILITY, type MachineMay } from '@shared/machine/says';
import type { UpkeepRun, UpkeepStatus } from '@shared/machine/update';
import { genesis, memberId, newDevice, successor } from '../../../test/endpoint/org-fixtures';
import { createStepUp } from '../device/step-up';
import { boundAt, boundTo } from '../keep/binding';
import type { CallResult } from '../machines/remote/link';
import { heldOrgSession, type SignedIn } from '../org/session';
import type { SshAsk, SshSession } from '../ssh';
import { openLinks } from '../ssh-add/links';
import type { PackSource } from '../ssh-add/packs';
import { machineFailure } from '../ssh-add/types';
import type { AppBuild } from './offers';
import { createUpkeepRuns, type UpkeepDeps, type UpkeepRuns } from './run';
import { fakeService, OLD, OLD_SHA, REF, type FakeService } from './service.fake';

export const M = REF as MachineRef;
export const APP: AppBuild = { version: '0.26.0', sha: 'a'.repeat(40), order: 200, builtAt: '2026-12-30T00:00:00.000Z' };
export const NEW = '0.26.0-aaaaaaaaaaaa-content';
const CAN = [MACHINE_SAYS_CAPABILITY, MACHINE_RESTART_CAPABILITY];
export const MANAGES: MachineMay = { chat: true, terminal: true, folder: true, manage: true };

/** The pack: a real archive, whose node plays the installer. `$S/answer`: what it answers in place of installing. */
function packOf(host: FakeService): { archive: string; bytes: number } {
  const state = join(host.root, 'state');
  const root = join(host.root, 'src', NEW);
  mkdirSync(join(root, 'runtime', 'bin'), { recursive: true });
  mkdirSync(join(root, 'out', 'main'), { recursive: true });
  writeFileSync(join(root, 'out', 'main', 'mawsd.js'), '');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'maws-mawsd', mawsd: { release: NEW, sha: APP.sha, order: APP.order } }));
  const releases = join(host.mawsd, 'releases');
  const answer = (unit: string) => JSON.stringify({ ok: true, change: 'replaced', release: { release: NEW }, wrapper: join(host.profile, 'mawsd', 'bin', 'mawsd'), unit: { change: unit } });
  writeFileSync(join(root, 'runtime', 'bin', 'node'), `#!/bin/sh
S='${state}'
[ "$1" != -e ] || exec '${process.execPath}' "$@"
echo "$*" >>"$S/installs"
[ ! -e "$S/dies" ] || kill -9 $$
if [ -e "$S/answer" ]; then cat "$S/answer"; exit 1; fi
[ -e '${releases}/${NEW}' ] || cp -R "$(dirname "$0")/../.." '${releases}/${NEW}'
rm -f '${host.mawsd}/current'; ln -s 'releases/${NEW}' '${host.mawsd}/current'
rm -f "$S/exe"; ln -s '${releases}/${NEW}/runtime/bin/node' "$S/exe"
systemctl --user restart mawsd.service
echo '${answer('updated')}'
`);
  chmodSync(join(root, 'runtime', 'bin', 'node'), 0o755);
  const archive = join(host.root, 'pack.tar.gz');
  if (spawnSync('tar', ['-czf', archive, '-C', join(host.root, 'src'), NEW]).status !== 0) throw new Error('tar');
  return { archive, bytes: statSync(archive).size };
}

export async function world({ os = 'Linux' as 'Linux' | 'Darwin', state = {} as Partial<MachineState>, owners = true } = {}) {
  const host = fakeService({ os });
  const [device, me, other] = [await newDevice('mac1'), memberId(), memberId()];
  const first = await genesis('org-u', me, device, await generateSigningKey());
  const theirs = await newDevice('mac2');
  const machineKey = await generateSigningKey();
  const chain: SignedOrgState[] = [first, await successor(first, [device], (s) => {
    s.members.push({ id: other, email: 'other@example.com', role: 'member', devices: [theirs.device] });
    s.machines.push({ name: 'mini', ref: M, pub: machineKey.pub, owners: [owners ? me : other] });
    s.machineNames.push({ name: 'mini', ref: M });
  })];
  host.key(await keyId(machineKey.pub));

  const w = {
    host,
    prompts: [] as string[],
    /** What happens while the person confirms, and whether they do. */
    confirming: (async () => true) as () => Promise<boolean>,
    opens: 0,
    opening: (async () => undefined) as (ask: SshAsk, signal: AbortSignal) => Promise<unknown>,
    over: ((session: SshSession) => session) as (session: SshSession) => SshSession,
    states: [] as MachineState[],
    start: null as { start: string; live: boolean } | null,
    stops: null as CallResult | null,
    stopping: () => {}, // as the machine is asked what stops
    called: [] as unknown[],
    statuses: [] as UpkeepStatus[],
    changes: 0,
    withdrawn: [] as string[],
    logs: [] as string[],
    now: () => Date.now(),
    fetching: (async () => undefined) as () => Promise<unknown>,
    session: heldOrgSession(),
    links: openLinks({ file: join(host.root, 'ssh-machines.json'), log: () => {} }),
    file: join(host.root, 'machine-upkeep.json'),
    runs: null as unknown as UpkeepRuns,
    says(next: Partial<MachineState>): void {
      w.states = [{ ...w.states[0]!, ...next }];
      for (const listener of [...onStates]) listener();
    },
    /** The org's state is another: the machine enrolled anew, its owners others, say. */
    async org(edit: Parameters<typeof successor>[2]): Promise<void> {
      chain.push(await successor(chain.at(-1)!, [device], edit));
      signIn();
    },
    signOut: () => (w.session.set(null), onBound.forEach((listener) => listener())),
    app(over: Partial<UpkeepDeps> = {}): UpkeepRuns {
      const binding = { session: w.session, account: () => (w.session.current() === null ? 'out' : 'in') as 'in' | 'out', certified: { of: () => null, read: async () => null } };
      return (w.runs = createUpkeepRuns({
        file: w.file, app: APP, states: () => w.states,
        onStates: (listener) => (onStates.add(listener), () => void onStates.delete(listener)),
        session: w.session, bound: (machine) => boundTo(binding, machine), boundAt: (machine) => boundAt(w.session, binding.certified, machine),
        onBound: (listener) => (onBound.add(listener), () => void onBound.delete(listener)),
        start: () => w.start,
        remote: () => ({ peerCapabilities: () => w.states[0]!.capabilities ?? null, call: async (_name, input) => (w.called.push(input), w.stopping(), w.stops ?? { ok: false, error: { code: 'offline', message: '' } }) }),
        links: w.links, packs,
        async open(_target, ask, signal) {
          w.opens += 1;
          await w.opening(ask, signal);
          return w.over(host.session());
        },
        changed: () => void (w.changes += 1), told: (status) => void w.statuses.push(status), withdrawn: (question) => void w.withdrawn.push(question),
        now: () => w.now(), log: (line) => void w.logs.push(line), ...over,
      }));
    },
    run: () => w.runs.status().runs[0],
    async ended(): Promise<NonNullable<UpkeepRun['end']>> {
      for (;;) {
        const end = w.run()?.end;
        if (end != null) return end;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    async until(is: (run: UpkeepRun) => boolean): Promise<void> {
      while (w.run() === undefined || !is(w.run()!)) await new Promise((resolve) => setTimeout(resolve, 5));
    },
    /** An update, asked for and confirmed. */
    async update(): Promise<Awaited<ReturnType<UpkeepRuns['begin']>>> {
      const asked = await w.runs.ask(M);
      if (!asked.answered || asked.question === null) throw new Error(JSON.stringify(asked));
      return w.runs.begin(M, asked.question);
    },
    installs: () => (existsSync(join(host.root, 'state', 'installs')) ? readFileSync(join(host.root, 'state', 'installs'), 'utf8').trim().split('\n') : []),
    asked: () => JSON.parse(readFileSync(w.file, 'utf8')).asked as Record<string, unknown>[],
    dies: (dies: boolean) => (dies ? host.set('dies', '') : rmSync(join(host.root, 'state', 'dies'), { force: true })),
    async close(): Promise<void> {
      await w.runs?.close();
      host.clean();
    },
  };
  const onStates = new Set<() => void>();
  const onBound = new Set<() => void>();
  function signIn(member = me, by = device): void {
    const identity: SignedIn['identity'] = { org: 'org-u', member, device: by.device.id, clientClass: 'native-mac', channelKey: by.channel, build: 't', capabilities: [] };
    const view = memoryOrgView({ chain });
    const stepUp = createStepUp({ device: { org: 'org-u', device: by.device.id }, key: by.stepUp, org: () => view, confirm: async ({ text, summary }) => (w.prompts.push(`${summary}\n${text}`), (await w.confirming()) ? { ok: true } : { ok: false, reason: 'cancelled' }) });
    w.session.set({ identity, view, stepUp, hub: null });
    onBound.forEach((listener) => listener());
  }
  const packs: PackSource = {
    async manifest() {
      return { version: 1, commit: APP.sha!, committedAt: '', order: APP.order, packs: { 'linux-x64': pack, 'linux-arm64': pack } };
    },
    async fetch(_arch, _progress, options) {
      await w.fetching();
      if (options?.signal?.aborted) throw machineFailure('download', {}, 'the download was stopped');
      return { archive, pack };
    },
  };
  const { archive, bytes } = os === 'Linux' ? packOf(host) : { archive: '', bytes: 1 };
  const pack = { file: 'x', sha256: '0'.repeat(64), bytes, unpackedBytes: 10_000, release: NEW, glibc: '2.28' };
  signIn();
  w.states = [{
    ref: M, name: 'mini', local: false, state: 'up', since: new Date().toISOString(), generation: 1, capabilities: CAN, rights: ['spawn', 'shell', 'machine-admin'], owner: owners, build: `0.25.0+${OLD_SHA.slice(0, 12)}`,
    said: { heard: { at: '', live: true, may: MANAGES, facts: { platform: os === 'Linux' ? 'linux' : 'darwin', parts: { maws: { is: 'ok', version: '0.25.0', built: '2026-12-01T00:00:00.000Z' } }, needs: {} } } }, ...state,
  }];
  w.links.record({ ref: M, host: { alias: 'mini' }, platform: os === 'Linux' ? 'linux' : 'darwin', arch: 'x64', mawsd: null });
  if (os === 'Linux') host.runs(41, OLD);
  return Object.assign(w, { me, other, signIn, theirs });
}
export type World = Awaited<ReturnType<typeof world>>;
