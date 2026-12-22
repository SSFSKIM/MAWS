// Fleet View's two kinds of the hosted store (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F1, F2,
// M2): `session`, one record for each session of this machine sent, whose it is that session's owners'; and `channel`,
// one record for each channel an open session lists, whose it is the machine's owners'. Both ask the one reader
// (reader.ts) for their records, and each list is whole on its own. Presses belong to `channel`, whose `admit` and door
// are press.ts' (M3); `session`'s `admit` refuses every press `malformed`.
//
// A kind that is off (F2's `0`) answers a constant stamp and a read of no records whose status says off, so the engine
// sends an empty list that says so and the hub drops what it held; it asks the source for nothing and starts no timer.
import { CHANNEL_KIND, SESSION_KIND } from '@shared/fleet/records';
import type { StoreKind } from '../store/kind';
import { channelPresses } from './press';
import type { FleetReader } from './reader';

const OFF_READ = { form: 'whole' as const, status: { on: false, set: null, private: [] }, records: [] };

const clip = (text: unknown, max: number, fallback: string): string => (typeof text === 'string' && text !== '' ? text.slice(0, max) : fallback);
const bodyOf = (record: { body: unknown }): Record<string, unknown> => (typeof record.body === 'object' && record.body !== null ? (record.body as Record<string, unknown>) : {});

function kind(name: typeof SESSION_KIND | typeof CHANNEL_KIND, reader: FleetReader | null, stub: StoreKind['stub']): StoreKind {
  const of = name === SESSION_KIND ? 'session' : 'channel';
  const presses = of === 'channel' && reader !== null ? channelPresses(reader.channelDoor) : null;
  return {
    name,
    form: 'whole',
    stamp: async () => (reader === null ? 'off' : of === 'session' ? reader.sessionStamp() : reader.channelStamp()),
    watch: (changed) => (reader === null ? () => {} : reader.watch(of, changed)),
    read: async () => (reader === null ? OFF_READ : of === 'session' ? reader.readSessions() : reader.readChannels()),
    stub,
    open: async () => null,
    admit: async (press) => (reader === null ? { ok: false, refusal: 'switched-off' } : presses === null ? { ok: false, refusal: 'malformed' } : presses.admit(press)),
    door: async (press, ctx) => (presses === null ? { is: 'refusal', refusal: 'malformed' } : presses.run(press, ctx)),
  };
}

/** The two kinds over `reader`; with none (F2's `0`), both built and off. */
export function fleetKinds(reader: FleetReader | null): StoreKind[] {
  return [
    kind(SESSION_KIND, reader, (record) => {
      const body = bodyOf(record);
      const row = typeof body.row === 'object' && body.row !== null ? (body.row as Record<string, unknown>) : {};
      return { title: clip(row.alias, 240, record.envelope.id.slice(0, 240)), state: clip(row.state, 64, 'unknown') };
    }),
    kind(CHANNEL_KIND, reader, (record) => ({ title: clip(bodyOf(record).name, 240, record.envelope.id.slice(0, 240)), state: 'channel' })),
  ];
}
