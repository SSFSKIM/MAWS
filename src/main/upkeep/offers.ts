// What may be pressed for another machine's MAWS from here (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md, "Update", "Where there is no link over SSH"): whether it is older than this app, and which way its
// update can go. A build is told by the commit its handshake names; one from before a machine speaks of itself names none
// there, and is older by that alone.
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import type { Build, UpkeepOffer, Way } from '@shared/machine/update';
import { buildCommit, hostText, recordedStanding, type LinkRecord } from '../ssh-add/links';
import { sameCommit } from './kept';
import { barredBy } from './right';

/** This app's own build. `sha` null: a tree without git, which has no release to give. */
export interface AppBuild { version: string; sha: string | null; order: number | null; builtAt: string }

/**
 * The build the machine names itself, as far as it does; null: it says neither. Both are of one handshake: what it said of
 * itself may be of the build before. Only where the handshake names none is it its own word on this channel, a version alone.
 */
export function buildNamed({ build, capabilities, said }: MachineState): Build | null {
  const heard = said?.heard;
  const commit = capabilities?.includes(MACHINE_SAYS_CAPABILITY) === true ? buildCommit(build) : null; // before that, what stands there is no commit
  const version = build !== undefined ? (/^([0-9][0-9A-Za-z.-]{0,63})\+/.exec(build)?.[1] ?? null) : heard?.live === true ? (heard.facts?.parts.maws?.version ?? null) : null;
  return version === null && commit === null ? null : { version, commit };
}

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

/** `line`: the Linux install line of a build, for a machine's own terminal or to copy (H2's); null: there is none yet. */
export function wayOf(machine: MachineState, link: LinkRecord | null, line: string | null): Way {
  const platform = machine.said?.heard?.facts?.platform ?? link?.platform;
  if (platform === 'darwin') return { by: 'there' };
  if (link !== null) return { by: 'ssh', host: hostText(link.host) };
  if (platform !== 'linux') return { by: 'unsaid' };
  const { capabilities = [], rights = [], said } = machine;
  const may = said?.heard?.live === true && said.heard.may !== undefined ? said.heard.may.terminal : rights.includes('shell');
  return { by: 'line', line, terminal: machine.state === 'up' && may && capabilities.includes('rl2.executor.pty-host') && capabilities.includes('rl2.streams') };
}

/** `certified`: a certificate speaks for it, so whoever runs it for the org updates it. */
export function offerOf(machine: MachineState, { link, app, line, certified }: { link: LinkRecord | null; app: AppBuild; line: string | null; certified: boolean }): UpkeepOffer | null {
  if (machine.local || machine.refusal !== undefined) return null;
  const update = !certified && isOlder(machine, link, app) && barredBy(machine) === null ? { from: buildNamed(machine), to: { version: app.version, commit: app.sha }, way: wayOf(machine, link, line) } : null;
  const look = machine.state === 'down' && link !== null ? { host: hostText(link.host) } : null;
  return update === null && look === null ? null : { machine: machine.ref, update, look };
}
