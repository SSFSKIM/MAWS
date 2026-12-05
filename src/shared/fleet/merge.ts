// One fleet from several machines' copies (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F6;
// Interfaces, "The merge"), which FV4 consumes. Pure: what one reader read of each machine in, one view out.
//
// Membership is the thread's own machine's word (D12, binding): a session is in a channel when its own record's row lists
// the channel, and a `channel` record never adds one, so a stale copy from another machine cannot bring a dropped thread
// back. Of the rest, each machine's record of a channel says what that machine's copy of its log says, and the newest
// event wins: for the lead, and for each machine's pin. Where copies differ in what has no event (a channel's name, a
// host's details, a settled request), the lowest machine ref's wins, so the answer does not depend on the copies' order.
import type { MachineRef } from '@shared/machine/ref';
import type { ChannelBody, SessionBody } from './records';

export type FleetCopy = { machine: MachineRef; sessions: SessionBody[]; channels: ChannelBody[] }; // what one reader may read of one machine
export type FleetChannel = {
  id: string;
  name: string | null;
  members: Array<{ machine: MachineRef; session: string }>;
  lead: { thread: string | null; cut: boolean } | null;
  pinned: string[]; // machines whose newest pin event is an add
  requests: ChannelBody['requests'];
  hosts: ChannelBody['hosts'];
};

type Event = { ts: string; seq: number };

/** An event's order: by `ts` as a time where both read as one, else as text; then by `seq`. */
function newer(a: Event, b: Event): number {
  const at = Date.parse(a.ts);
  const bt = Date.parse(b.ts);
  const byTime = Number.isNaN(at) || Number.isNaN(bt) ? (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0) : at - bt;
  return byTime !== 0 ? Math.sign(byTime) : Math.sign(a.seq - b.seq);
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function mergeFleet(copies: readonly FleetCopy[]): { sessions: Array<{ machine: MachineRef; body: SessionBody }>; channels: FleetChannel[] } {
  const ordered = [...copies].sort((a, b) => byText(a.machine, b.machine)); // the lowest machine ref first

  const sessions: Array<{ machine: MachineRef; body: SessionBody }> = [];
  const seen = new Set<string>();
  const members = new Map<string, FleetChannel['members']>();
  for (const { machine, sessions: bodies } of ordered) {
    for (const body of bodies) {
      const key = `${machine}\0${body.row.session}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sessions.push({ machine, body });
      for (const id of new Set(body.row.channels ?? [])) {
        let list = members.get(id);
        if (list === undefined) members.set(id, (list = []));
        list.push({ machine, session: body.row.session });
      }
    }
  }

  const records = new Map<string, ChannelBody[]>(); // by channel id, the lowest machine's first
  for (const { channels } of ordered) {
    for (const body of channels) {
      let list = records.get(body.id);
      if (list === undefined) records.set(body.id, (list = []));
      list.push(body);
    }
  }

  const ids = [...new Set([...members.keys(), ...records.keys()])].sort(byText);
  const channels = ids.map((id): FleetChannel => {
    const held = records.get(id) ?? [];

    let lead: NonNullable<ChannelBody['lead']> | null = null;
    for (const body of held) {
      if (body.lead === null) continue;
      const order = lead === null ? 1 : newer(body.lead, lead);
      if (order > 0 || (order === 0 && lead !== null && lead.cut && !body.lead.cut)) lead = body.lead;
    }

    const pins = new Map<string, ChannelBody['pins'][number]>(); // by the machine's name, lower-cased
    for (const body of held) {
      for (const pin of body.pins) {
        const key = pin.machine.toLowerCase();
        const was = pins.get(key);
        if (was === undefined || newer(pin, was) > 0) pins.set(key, pin);
      }
    }

    const requests = new Map<string, ChannelBody['requests'][number]>();
    for (const body of held) {
      for (const request of body.requests) {
        const was = requests.get(request.id);
        if (was === undefined) requests.set(request.id, request);
        else {
          const chosen = was.state === 'pending' && request.state !== 'pending' ? request : was;
          requests.set(request.id, { ...chosen, thread: chosen.thread ?? (chosen === was ? request.thread : was.thread) });
        }
      }
    }

    const hosts = new Map<string, ChannelBody['hosts'][number]>(); // by the machine's name, lower-cased
    for (const body of held) for (const host of body.hosts) if (!hosts.has(host.machine.toLowerCase())) hosts.set(host.machine.toLowerCase(), host);

    return {
      id,
      name: held[0]?.name ?? null,
      members: members.get(id) ?? [],
      lead: lead === null || (lead.thread === null && !lead.cut) ? null : { thread: lead.thread, cut: lead.cut },
      pinned: [...pins.entries()].filter(([, pin]) => pin.op === 'add').sort(([a], [b]) => byText(a, b)).map(([, pin]) => pin.machine),
      requests: [...requests.values()],
      hosts: [...hosts.entries()].sort(([a], [b]) => byText(a, b)).map(([, host]) => host),
    };
  });

  return { sessions, channels };
}
