// Fixtures of Fleet View's parts (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, acceptance
// 8): store parts and a local part holding `session`, `channel` and `message` records as a host gives them, for the
// readings' suites and the package's.
import type { StoreRead } from 'org-protocol';
import type { PartCopy, PressStanding } from '@shared/store-host/host';
import type { FleetLocalPart, FleetPress, FleetStorePart, FleetStream, LocalAnswer } from '../parts';
import type { ChannelBody, FleetRow, SessionBody } from '../records';

export const NOW = Date.parse('2026-12-06T12:00:00.000Z');
export const iso = (ms: number) => new Date(ms).toISOString();
export const uuid = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A channel id as sminos makes one (the set's `channel` pattern). */
export const channelId = (n: number) => `c0ffee00-0000-8000-8${String(n).padStart(3, '0')}-000000000000`;

let digests = 0;
const read = (envelope: Partial<StoreRead['envelope']> & { kind: string; id: string }, body: Record<string, unknown>): StoreRead =>
  ({ envelope: { v: 1, whose: { of: 'machine' }, lapses: null, bytes: [], ...envelope }, body, digest: `${(digests += 1).toString(16).padStart(64, '0')}` }) as StoreRead;

export function sessionRecord(row: Partial<FleetRow> & { session: string }, more: Partial<Omit<SessionBody, 'row'>> = {}): StoreRead {
  const body: SessionBody = { v: 1, read_at: iso(NOW - 60_000), lane: 'A', appSessionId: null, row: { machine: 'studio', state: 'idle', ...row }, ...more };
  return read({ kind: 'session', id: row.session, whose: { of: 'session', session: row.session, project: null, owners: ['m-1'] } }, body);
}

export function channelRecord(body: Partial<ChannelBody> & { id: string }): StoreRead {
  return read({ kind: 'channel', id: body.id }, { v: 1, name: 'work', lead: null, pins: [], requests: [], hosts: [], ...body });
}

export function messageRecord(at: { project: string; writer: string; seq: number; session: string; text: string; from?: string; time?: number }): StoreRead {
  return read(
    { kind: 'message', id: `${at.project}/${at.writer}/${at.seq}`, stream: { project: at.project, writer: at.writer, seq: at.seq }, whose: { of: 'session', session: at.session, project: at.project, owners: ['m-1'] } },
    { v: 1, project: at.project, session: at.session, from: at.from ?? 'ux-wave', text: at.text, at: iso(at.time ?? NOW - 3_600_000), src: null },
  );
}

export function stubRecord(at: { project: string; writer: string; seq: number; session: string; title: string; notice?: boolean; time?: number }): StoreRead {
  return read(
    {
      kind: 'message',
      id: `${at.project}/${at.writer}/${at.seq}`,
      stream: { project: at.project, writer: at.writer, seq: at.seq },
      whose: { of: 'session', session: at.session, project: at.project, owners: ['m-1'] },
      lapses: iso((at.time ?? NOW - 3_600_000) + 30 * 86_400_000),
      ...(at.notice === true ? { notice: { id: 'bold-italic', line: at.title } } : {}),
    },
    { stub: 'too-large', title: at.title, state: 'message' },
  );
}

export function replyRecord(at: { project: string; writer: string; seq: number; session: string; key: string; text: string; time?: number }): StoreRead {
  return read(
    { kind: 'message', id: `${at.project}/${at.writer}/${at.seq}`, stream: { project: at.project, writer: at.writer, seq: at.seq }, whose: { of: 'session', session: at.session, project: at.project, owners: ['m-1'] } },
    { v: 1, project: at.project, session: at.session, reply: { key: at.key, at: iso(at.time ?? NOW - 1_800_000), text: at.text } },
  );
}

export const partCopy = (more: Partial<PartCopy> = {}): PartCopy => ({ listed: iso(NOW - 60_000), heard: iso(NOW - 60_000), gone: false, on: true, readOnly: false, set: 3, private: 0, ...more });

export function storePart(ref: string, name: string, records: { sessions?: StoreRead[]; channels?: StoreRead[]; messages?: StoreRead[]; streams?: FleetStream[] }, copy: Partial<PartCopy> = {}): FleetStorePart {
  const each = partCopy(copy);
  return {
    sort: 'store',
    machine: { ref, name },
    copy: { session: each, channel: each, message: each },
    sessions: records.sessions ?? [],
    channels: records.channels ?? [],
    messages: records.messages ?? [],
    streams: records.streams ?? [],
  };
}

export function localPart(ref: string, name: string, records: { sessions?: StoreRead[]; channels?: StoreRead[]; messages?: StoreRead[]; streams?: FleetStream[] }, door: FleetLocalPart['door'] = async (): Promise<LocalAnswer> => ({ refused: 'no door here' })): FleetLocalPart {
  return { sort: 'local', machine: { ref, name }, channelSet: 3, door, sessions: records.sessions ?? [], channels: records.channels ?? [], messages: records.messages ?? [], streams: records.streams ?? [] };
}

export function press(machine: string, kind: 'channel' | 'message', line: Record<string, unknown>, standing: PressStanding, more: Partial<FleetPress> = {}): FleetPress {
  return { machine, kind, key: String(line.key), record: null, recorded: iso(NOW - 120_000), lines: [line], standing, ...more };
}

export const answered = (key: string, receipt: Record<string, unknown>, at = iso(NOW - 60_000)): PressStanding => ({ key, state: 'answered', at, receipt, verdicts: {} });

