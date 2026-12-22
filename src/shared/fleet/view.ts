// The fleet as Fleet View draws it (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G1 and
// G10; the composite's D2, D3 and D12): every part's `session` and `channel` records read through FV2's schemas, merged by
// `mergeFleet` (membership is each thread's own machine's word), and laid out as channels of threads, the sessions in no
// channel by project, and each channel's machines. Pure: what the parts hold in, one reading out.
//
// A session that has ended (retired, gone) shows nowhere. A session a record does not carry (a private one, one whose
// owners the reader is not among) is nowhere either: the page shows a thread only through a record the reader may read.
import type { MachineRef } from '@shared/machine/ref';
import { peerStateOf, type PeerState } from '@shared/peers/model';
import { copyBehind, type PartCopy, type StoreMachine } from '@shared/store-host/host';
import { mergeFleet, type FleetChannel, type FleetCopy } from './merge';
import type { FleetPart } from './parts';
import { ChannelBodySchema, SessionBodySchema, type ChannelBody, type SessionBody } from './records';

/** One session as a row draws it. `thread`: its thread's id, null for a session that is no thread. `ageAt`: the moment
 * its ages count back from (`read_at`). */
export type FleetSession = {
  part: FleetPart;
  machine: StoreMachine;
  /** sminos's own name for the session's machine, as its row gives it: a pin's line names a machine so. */
  sminosMachine: string;
  session: string;
  thread: string | null;
  lane: 'A' | 'B';
  alias: string;
  project: string | null;
  state: PeerState;
  released: boolean;
  /** Seconds the state is old at `readAt`; null where sminos has none. */
  stateAge: number | null;
  charge: string | null;
  summary: ReadonlyArray<readonly [string, string]>;
  summaryAge: number | null;
  channels: readonly string[];
  readAt: string;
  body: SessionBody;
};

/** A machine of a channel, as its foot line names it. */
export type ChannelMachine = {
  name: string;
  /** The part it is, where one of the parts is that machine; null for a machine only named (a pin, a host). */
  part: FleetPart | null;
  /** Its copy's time where the copy is behind (H7's rule), else null. */
  behind: string | null;
  /** Whether a member's thread runs on it. */
  member: boolean;
  /** Pinned by hand (R8). */
  pinned: boolean;
  host: ChannelBody['hosts'][number] | null;
};

export type FleetChannelView = {
  id: string;
  name: string;
  threads: FleetSession[];
  lead: FleetChannel['lead'];
  requests: FleetChannel['requests'];
  machines: ChannelMachine[];
  /** The parts that hold a record of the channel: each carries its log. */
  carriers: FleetPart[];
};

export type FleetView = {
  sessions: FleetSession[];
  channels: FleetChannelView[];
  /** The sessions in no channel, by project, a lane B session among them (D2). */
  unchanneled: Array<{ project: string | null; sessions: FleetSession[] }>;
  /** Each store part's private sessions, as its `session` copy counts them for the member. */
  privates: Array<{ machine: StoreMachine; count: number }>;
};

const parsed = <T>(read: { body: unknown }, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): T | null => {
  const out = schema.safeParse(read.body);
  return out.success ? out.data : null;
};

const ordered = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A summary's lines in the order sminos gave them, each a non-empty line. */
const summaryLines = (summary: SessionBody['row']['summary']): Array<readonly [string, string]> =>
  summary === null || summary === undefined ? [] : Object.entries(summary).filter(([, text]) => text.trim() !== '');

export function sessionOf(part: FleetPart, body: SessionBody): FleetSession {
  const { row } = body;
  return {
    part,
    machine: part.machine,
    sminosMachine: row.machine,
    session: row.session,
    thread: row.thread ?? null,
    lane: body.lane,
    alias: row.alias ?? row.short ?? row.session.slice(0, 8),
    project: row.project ?? null,
    state: peerStateOf(row.state),
    released: row.released === true,
    stateAge: row.state_age ?? null,
    charge: row.charge ?? null,
    summary: summaryLines(row.summary),
    summaryAge: row.summary_age ?? null,
    channels: row.channels ?? [],
    readAt: body.read_at,
    body,
  };
}

/** Each part's sessions as records carry them, ended ones left out. */
export function fleetSessions(parts: readonly FleetPart[]): FleetSession[] {
  return parts.flatMap((part) =>
    part.sessions.flatMap((read) => {
      const body = parsed(read, SessionBodySchema);
      if (body === null) return [];
      const session = sessionOf(part, body);
      return session.state === 'ended' ? [] : [session];
    }),
  );
}

/** The copy's time of a store part's `session` copy where it is drawn as behind at `now`; null otherwise. */
export function behindOf(part: FleetPart, now: number): string | null {
  if (part.sort !== 'store') return null;
  const copy: PartCopy = part.copy.session;
  return copyBehind(copy, now) ? (copy.heard ?? copy.listed ?? '') : null;
}

export function readFleet(parts: readonly FleetPart[], now: number): FleetView {
  const sessions = fleetSessions(parts);
  const bySession = new Map(sessions.map((s) => [`${s.machine.ref}\0${s.session}`, s]));
  const copies: FleetCopy[] = parts.map((part) => ({
    machine: part.machine.ref as MachineRef,
    sessions: sessions.filter((s) => s.part === part).map((s) => s.body),
    channels: part.channels.flatMap((read) => parsed(read, ChannelBodySchema) ?? []),
  }));
  const merged = mergeFleet(copies);
  const carriersOf = (id: string) => parts.filter((part, at) => copies[at]!.channels.some((c) => c.id === id));

  const channels = merged.channels.flatMap((channel): FleetChannelView[] => {
    const threads = channel.members.flatMap((m) => bySession.get(`${m.machine}\0${m.session}`) ?? []);
    // A channel no readable session is in is not the member's to see: its records name no thread they may read
    if (threads.length === 0) return [];
    threads.sort((a, b) => ordered(a.alias, b.alias));
    return [{ id: channel.id, name: channel.name ?? `Channel ${channel.id.slice(0, 8)}`, threads, lead: channel.lead, requests: channel.requests, machines: machinesOf(channel, threads, parts, now), carriers: carriersOf(channel.id) }];
  });
  channels.sort((a, b) => ordered(a.name.toLowerCase(), b.name.toLowerCase()) || ordered(a.id, b.id));

  const projects = new Map<string | null, FleetSession[]>();
  for (const session of sessions) {
    if (session.channels.some((id) => channels.some((c) => c.id === id))) continue;
    const list = projects.get(session.project) ?? [];
    list.push(session);
    projects.set(session.project, list);
  }
  const unchanneled = [...projects.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : ordered(a.toLowerCase(), b.toLowerCase())))
    .map(([project, list]) => ({ project, sessions: list.sort((a, b) => ordered(a.alias, b.alias)) }));

  const privates = parts.flatMap((part) => (part.sort === 'store' && part.copy.session.private > 0 ? [{ machine: part.machine, count: part.copy.session.private }] : []));
  return { sessions, channels, unchanneled, privates };
}

/** A channel's machines: the ones its threads run on, the ones pinned, and its devcloud hosts, each once by name. */
function machinesOf(channel: FleetChannel, threads: readonly FleetSession[], parts: readonly FleetPart[], now: number): ChannelMachine[] {
  const byName = new Map<string, ChannelMachine>();
  const partNamed = (name: string) => parts.find((p) => p.machine.name.toLowerCase() === name.toLowerCase() || p.sessions.some((r) => (r.body as { row?: { machine?: unknown } }).row?.machine === name)) ?? null;
  const entry = (name: string, part: FleetPart | null) => {
    const key = name.toLowerCase();
    let held = byName.get(key);
    if (held === undefined) byName.set(key, (held = { name, part, behind: part === null ? null : behindOf(part, now), member: false, pinned: false, host: null }));
    return held;
  };
  for (const thread of threads) entry(thread.machine.name, thread.part).member = true;
  for (const name of channel.pinned) entry(name, partNamed(name)).pinned = true;
  for (const host of channel.hosts) entry(host.machine, partNamed(host.machine)).host = host;
  return [...byName.values()].sort((a, b) => Number(b.member) - Number(a.member) || ordered(a.name.toLowerCase(), b.name.toLowerCase()));
}

/** The sminos name a pin's line gives a part's machine: its sessions' own word for it, else the part's name. */
export function sminosNameOf(part: FleetPart): string {
  for (const read of part.sessions) {
    const name = (read.body as { row?: { machine?: unknown } }).row?.machine;
    if (typeof name === 'string' && name !== '') return name;
  }
  return part.machine.name;
}
