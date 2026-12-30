// The look at a silent machine over SSH (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "A
// silent machine that is linked over SSH"): which row of its table the machine is in, and the one press that can help.
import type { Build, Found } from '@shared/machine/update';
import { UNTOLD } from '@shared/machine/update';
import { onlyUnread, unitProfileRefusal } from '@shared/daemon/unit-profile';
import type { SshSession } from '../ssh';
import { unquotable } from '../ssh-add/commands';
import { orderBuilds, targetOf } from '../ssh-add/probe';
import type { Identity } from '../ssh-add/types';
import { answers, buildOfRelease, readThere, releaseThere, type MachineThere } from './service';

export interface LookFor { ref: string; keys: readonly string[]; app: Identity | null }
/** `ran`: the release that is there; `process`: what a restart names. */
export interface Seen { found: Found; build: Build | null; press: 'start' | 'restart' | 'update' | null; ran: string | null; process: string | null; platform: 'linux' | 'darwin' | null }

const untold = (why: Extract<Found, { is: 'untold' }>['why'], values: Record<string, string> = {}): Found => ({ is: 'untold', why, values });

/** Why nothing more is asked of it: another machine, or one whose service can't be told. */
function barring({ facts, key, service }: MachineThere, { ref, keys }: LookFor): Found | null {
  const target = targetOf(facts);
  if (target === null) return untold('unsupported', { os: facts.os, arch: facts.arch });
  if (facts.unusualPath !== null || [facts.home, facts.profile, facts.wrapper ?? ''].some(unquotable)) return untold('unusual-home', { home: facts.home });
  if (facts.ref !== ref) return { is: 'another', what: 'ref' };
  if (key === null) return untold('no-key');
  if (!keys.includes(key)) return { is: 'another', what: 'key' };
  if (target.platform === 'linux' && facts.userManager !== true) return untold('no-user-manager');
  if (service.is === 'untold') return untold('unreadable');
  if (service.is === 'none' && (target.platform === 'darwin' || facts.unitUnreadable === null)) return untold(service.why);
  const unit = unitProfileRefusal(onlyUnread(facts) ? { ...facts, unitUnreadable: null } : facts, facts.profile);
  return unit === null ? null : untold('other-profile', unit.profile === null ? {} : { profile: unit.profile });
}

export async function lookAt(session: SshSession, asked: LookFor, clock: { now(): number; sleep(ms: number): Promise<void> }): Promise<Seen> {
  const there = await readThere(session);
  const nothing: Seen = { found: untold('no-answer'), build: null, press: null, ran: null, process: null, platform: null };
  if (there.failed !== null) return nothing;
  const bars = barring(there, asked);
  if (bars !== null) return { ...nothing, found: bars };
  const { service, facts } = there;
  const { platform } = targetOf(facts)!;
  const ran = releaseThere(there);
  const seen: Seen = { ...nothing, build: buildOfRelease(ran), ran, process: service.is === 'runs' ? service.process : null, platform };
  const older = platform === 'linux' && there.identity !== null && orderBuilds(asked.app, { state: 'identified', identity: there.identity }) === 'older';
  if (service.is !== 'runs') return { ...seen, found: { is: 'stopped', failing: service.is === 'stopped' && service.failing }, press: older ? 'update' : 'start' };
  if (facts.wrapper === null) return { ...seen, found: untold('unreadable') };
  const says = await answers(session, facts.wrapper, clock);
  if (says === 'untold') return { ...seen, found: untold('unreadable') };
  // an older one that answers is updated from here too: where the app can't reach it, nothing else could
  return { ...seen, found: { is: says === 'answers' ? 'runs' : 'no-answer' }, press: older ? 'update' : says === 'answers' ? null : 'restart' };
}

const SILENT = ['no-such-host', 'unreachable', 'refused-port', 'connection-lost'] as const;
/** What a failure of ssh itself says of the machine; null: nothing, the person stopped it. */
export function sshFound({ reason, values }: { reason: string; values: Record<string, string> }): Found | null {
  const silent = SILENT.find((each) => each === reason);
  if (silent !== undefined) return { is: 'ssh-silent', why: silent };
  const why = UNTOLD.find((each) => each === reason);
  return why === undefined ? null : untold(why, values);
}
