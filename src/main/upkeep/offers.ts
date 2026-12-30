// What may be pressed for another machine's MAWS from here (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md, "Update", "Where there is no link over SSH"): whether it is older than this app, and which way its
// update can go. A build is told by the commit its handshake names; one from before a machine speaks of itself names none
// there, and is older by that alone.
import type { MachineState } from '@shared/ipc/schema/machines';
import { buildNamed, sameCommit } from '@shared/machine/build';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import type { UpkeepOffer, Way } from '@shared/machine/update';
import { hostText, recordedStanding, type LinkRecord } from '../ssh-add/links';
import { barredBy } from './right';

/** This app's own build. `sha` null: a tree without git, which has no release to give. */
export interface AppBuild { version: string; sha: string | null; order: number | null; builtAt: string }

export function isOlder(machine: MachineState, link: LinkRecord | null, app: AppBuild): boolean {
  if (app.sha === null || machine.state !== 'up' || machine.capabilities === undefined) return false;
  if (!machine.capabilities.includes(MACHINE_SAYS_CAPABILITY)) return true;
  const commit = buildNamed(machine)?.commit ?? null;
  if (sameCommit(commit, app.sha)) return false;
  const stood = commit === null || link === null ? null : recordedStanding(link, commit, app.sha); // what a run found out goes before a time
  if (stood !== null) return stood === 'older';
  const built = Date.parse(machine.said?.heard?.facts?.parts.maws?.built ?? '');
  return Number.isFinite(built) && built < Date.parse(app.builtAt);
}

export function wayOf(machine: MachineState, link: LinkRecord | null): Way {
  const platform = machine.said?.heard?.facts?.platform ?? link?.platform;
  if (platform === 'darwin') return { by: 'there' };
  if (link !== null) return { by: 'ssh', host: hostText(link.host) };
  return { by: platform === 'linux' ? 'line' : 'unsaid' };
}

/** `certified`: a certificate speaks for it, so whoever runs it for the org updates it. */
export function offerOf(machine: MachineState, { link, app, certified }: { link: LinkRecord | null; app: AppBuild; certified: boolean }): UpkeepOffer | null {
  if (machine.local || machine.refusal !== undefined) return null;
  const update = !certified && isOlder(machine, link, app) && barredBy(machine) === null ? { from: buildNamed(machine), to: { version: app.version, commit: app.sha }, way: wayOf(machine, link) } : null;
  const look = machine.state === 'down' && link !== null ? { host: hostText(link.host) } : null;
  return update === null && look === null ? null : { machine: machine.ref, update, look };
}
