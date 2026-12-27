// The derivation of who spawned whom (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §1, §4, §6's order;
// M1's "the derivation"). Rows of one machine are recorded from a real sminos with S1 (./fixtures/). A row of another
// machine, a `by_machine`, one id on two machines, a hand-off's `former` and a seat's own time are shapes one
// scratch machine's sminos cannot be made to print without a real engine, so those rows are written here by hand
// (`row`), under "hand-written rows".
import { describe, expect, it } from 'vitest';
import { deriveEdges } from './derive';
import { cutRow, type SminosRow } from './model';
import { RECORDED } from './fixtures';

const MAC = 'mac-a';
const VM = 'vm-b';
const OTHER = 'mac-c';
const HERE = { local: true } as const; // this machine's rows, whatever its name
let n = 0;
/** A hand-written row (a shape one machine's sminos cannot print): a session of `machine`, live, no spawner. */
function row(fields: Partial<SminosRow> & { session?: string }): SminosRow {
  n += 1;
  return { session: fields.session ?? `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, alias: `s${n}`, former: [], kind: 'seat', opened: 'spawned', thread: null, origin: { kind: 'terminal' }, state: 'idle', machine: MAC, local: true, charge: '', seat: null, ...fields };
}
const spawnedBy = (id: string | null, extra: Partial<SminosRow> = {}): Partial<SminosRow> => ({ origin: { kind: 'sminos-spawn', spawnerSession: id }, ...extra });
const aliases = (rows: readonly SminosRow[]) => rows.map((r) => r.alias);

describe('the edge, over rows a real sminos printed', () => {
  const rows = RECORDED.live.map(cutRow).filter((r): r is SminosRow => r !== null);
  const named = (alias: string) => rows.find((r) => r.alias === alias)!;

  it('draws a spawn through origin.spawnerSession: the spawner lists its seats, oldest first, and each seat names it', () => {
    const lead = named('lead');
    const edges = deriveEdges(rows, { machine: HERE, sessions: [lead.session] });
    expect(edges.self).toBe(lead);
    expect(aliases(edges.spawned)).toEqual(['helper', 'sibling', 'elsewhere']);
    expect(deriveEdges(rows, { machine: HERE, sessions: [named('helper').session] }).spawner).toBe(lead);
  });
});

describe('the edge, over hand-written rows', () => {
  it('is drawn only through origin.spawnerSession, never through `by`', () => {
    const spawner = row({ alias: 'lead', origin: { kind: 'human' } });
    const byName = { ...row({ origin: { kind: 'sminos-spawn' } }), by: 'lead' } as SminosRow; // a terminal's spawn: no session
    const byId = row(spawnedBy(spawner.session));
    const rows = [spawner, byName, byId];
    expect(deriveEdges(rows, { machine: HERE, sessions: [spawner.session] }).spawned).toEqual([byId]);
    expect(deriveEdges(rows, { machine: HERE, sessions: [byName.session] }).spawner).toBeNull();
  });

  it('reads a published null as withheld, and an id with no row on its machine as withheld', () => {
    const nulled = row(spawnedBy(null));
    const dangling = row(spawnedBy('00000000-0000-4000-8000-0000000000ff'));
    const rows = [nulled, dangling];
    expect(deriveEdges(rows, { machine: HERE, sessions: [nulled.session] }).spawner).toBe('withheld');
    expect(deriveEdges(rows, { machine: HERE, sessions: [dangling.session] }).spawner).toBe('withheld');
  });

  it('finds a spawner on the one machine that shows it, whatever machine `by_machine` names or none (hand-written: another machine’s rows)', () => {
    const spawner = row({ alias: 'mac-lead', machine: MAC, local: true });
    const seat = row(spawnedBy(spawner.session, { alias: 'far', machine: VM, local: false, by_machine: MAC }));
    const rows = [spawner, seat];
    expect(deriveEdges(rows, { machine: HERE, sessions: [spawner.session] }).spawned).toEqual([seat]);
    expect(deriveEdges(rows, { machine: { name: VM }, sessions: [seat.session] }).spawner).toBe(spawner);
    // the machine it was on when it spawned, before it moved
    const left = row(spawnedBy(spawner.session, { alias: 'left', machine: VM, local: false, by_machine: OTHER }));
    expect(deriveEdges([spawner, left], { machine: { name: VM }, sessions: [left.session] }).spawner).toBe(spawner);
    expect(deriveEdges([spawner, left], { machine: HERE, sessions: [spawner.session] }).spawned).toEqual([left]);
  });

  it('keeps a moved session under its spawner and over what it spawned, on whichever machine each is (hand-written)', () => {
    const lead = row({ alias: 'lead', machine: MAC, local: true });
    const moved = row(spawnedBy(lead.session, { alias: 'moved', machine: VM, local: false })); // spawned beside `lead`, so with no `by_machine`
    const child = row(spawnedBy(moved.session, { alias: 'child', machine: MAC, local: true })); // spawned beside `moved`, before it left
    const rows = [lead, moved, child];
    const edges = deriveEdges(rows, { machine: { name: VM }, sessions: [moved.session] });
    expect(edges.spawner).toBe(lead);
    expect(edges.spawned).toEqual([child]);
    expect(deriveEdges(rows, { machine: HERE, sessions: [child.session] }).spawner).toBe(moved);
    expect(deriveEdges(rows, { machine: HERE, sessions: [lead.session] }).spawned).toEqual([moved]);
  });

  it('matches a machine name without regard to case (hand-written)', () => {
    const spawner = row({ machine: 'Mac-A', local: true });
    const seat = row(spawnedBy(spawner.session, { machine: VM, local: false, by_machine: 'mac-a' }));
    expect(deriveEdges([spawner, seat], { machine: { name: VM }, sessions: [seat.session] }).spawner).toBe(spawner);
  });

  it('gives no edge where the spawner’s id is on two machines: the seat is under neither (hand-written)', () => {
    const macLead = row({ alias: 'mac-lead', machine: MAC, local: true });
    const vmTwin = row({ alias: 'vm-twin', session: macLead.session, machine: VM, local: false }); // a conversation moved there keeps its id
    const seat = row(spawnedBy(macLead.session, { alias: 'far', machine: VM, local: false, by_machine: MAC }));
    const rows = [macLead, vmTwin, seat];
    expect(deriveEdges(rows, { machine: { name: VM }, sessions: [seat.session] }).spawner).toBe('withheld');
    expect(deriveEdges(rows, { machine: HERE, sessions: [macLead.session] }).spawned).toEqual([]);
    expect(deriveEdges(rows, { machine: { name: VM }, sessions: [vmTwin.session] }).spawned).toEqual([]);
  });

  it('gives no edge where the spawner’s id is another machine’s `former` (hand-written)', () => {
    const macLead = row({ machine: MAC, local: true });
    const moved = row({ machine: VM, local: false, former: [macLead.session] });
    const seat = row(spawnedBy(macLead.session));
    expect(deriveEdges([macLead, moved, seat], { machine: HERE, sessions: [seat.session] }).spawner).toBe('withheld');
  });

  it('gives no edge where the seat’s own id is on two machines (hand-written)', () => {
    const lead = row({ machine: MAC, local: true });
    const seat = row(spawnedBy(lead.session));
    const twin = row({ session: seat.session, machine: OTHER, local: false });
    const rows = [lead, seat, twin];
    expect(deriveEdges(rows, { machine: HERE, sessions: [lead.session] }).spawned).toEqual([]);
    expect(deriveEdges(rows, { machine: HERE, sessions: [seat.session] }).spawner).toBe('withheld');
  });

  it('finds a spawner that changed its id by a hand-off through `former`, and the conversation’s ids hold it', () => {
    const before = '00000000-0000-4000-8000-00000000aaaa';
    const lead = row({ alias: 'lead', former: [before] }); // took `before` over by a hand-off; `before` has no row of its own
    const seat = row(spawnedBy(before));
    const rows = [lead, seat];
    expect(deriveEdges(rows, { machine: HERE, sessions: [seat.session] }).spawner).toBe(lead);
    expect(deriveEdges(rows, { machine: HERE, sessions: [lead.session] }).spawned).toEqual([seat]);
  });

  it('orders by first_joined, then seat.created, then alias', () => {
    const lead = row({ alias: 'lead' });
    const kid = (alias: string, extra: Partial<SminosRow>) => row(spawnedBy(lead.session, { alias, ...extra }));
    const rows = [
      lead,
      kid('zz-none', {}),
      kid('late', { first_joined: '2026-12-04T10:00:03.000Z', seat: { created: '2026-12-04T09:00:00Z' } }),
      kid('aa-none', {}),
      kid('created-only', { seat: { created: '2026-12-04T10:00:02Z' } }),
      kid('early', { first_joined: '2026-12-04T10:00:01.000Z' }),
    ];
    expect(aliases(deriveEdges(rows, { machine: HERE, sessions: [lead.session] }).spawned)).toEqual(['early', 'created-only', 'late', 'aa-none', 'zz-none']);
  });

  it('reads a machine enrolled under the name `local` as that machine, never as this one (hand-written)', () => {
    const mine = row({ alias: 'mine', machine: MAC, local: true });
    const theirs = row({ alias: 'theirs', session: mine.session, machine: 'local', local: false });
    const seat = row(spawnedBy(theirs.session, { alias: 'seat', machine: 'local', local: false }));
    const rows = [mine, theirs, seat];
    expect(deriveEdges(rows, { machine: { name: 'local' }, sessions: [mine.session] }).self).toBe(theirs);
    expect(deriveEdges(rows, { machine: HERE, sessions: [mine.session] }).self).toBe(mine);
    expect(deriveEdges([theirs], { machine: HERE, sessions: [theirs.session] }).self).toBeNull();
  });
});
