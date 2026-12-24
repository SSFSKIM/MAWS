// `deployment counts` (deploy/counts.ts) and its machine half (deploy/machine-counts.py): the per-writer comparison
// of Parent-Level Acceptance 10. The two halves count alike, and the comparison names what the audit explains.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { compare, countWriters, type Snapshot } from '../../deploy/counts.ts';

const MACHINE_COUNTS = join(import.meta.dirname, '../../deploy/machine-counts.py');

const ev = (writer: string, seq: number, kind = 'say', ts = `2026-10-16T00:00:0${seq % 10}.000Z`) => ({ writer, seq, kind, ts });
const snap = (side: string, events: ReturnType<typeof ev>[], extra: Partial<Snapshot> = {}): Snapshot => ({
  v: 2,
  side,
  project: 'p',
  at: '',
  writers: countWriters(events),
  ...extra,
});

describe('counting and comparing', () => {
  it('agrees when every writer matches, and names each kind of difference', () => {
    const hubEvents = [ev('sk/s1', 1), ev('sk/s1', 2), ev('hub/m', 1, 'human'), ev('hub/m', 2, 'human'), ev('mini/s2', 1)];
    const audit = [{ kind: 'rejected' as const, entry: { machine: 'mini', event: { writer: 'hub/m', seq: 1 }, reason: 'bad-code' } }];
    const atHub = snap('hub', hubEvents, { audit });
    const sk = snap('sk', hubEvents, { machine: 'sk' });
    // mini refused hub/m:1 (the audit says so), lost sk/s1:2, and keeps a former name's writer the hub never takes.
    const mini = snap('mini', [ev('sk/s1', 1), ev('hub/m', 2, 'human'), ev('mini/s2', 1), ev('Mac-mini.local/s0', 1)], { machine: 'mini', former: ['Mac-mini.local'] });
    const findings = compare(atHub, [sk, mini]);
    expect(findings.filter((f) => f.machine === 'sk').every((f) => f.verdict === 'agrees')).toBe(true);
    const of = (writer: string) => findings.find((f) => f.machine === 'mini' && f.writer === writer)!;
    expect(of('hub/m')).toMatchObject({ verdict: 'explained' });
    expect(of('hub/m').detail).toMatch(/bad-code.*1/);
    expect(of('sk/s1')).toMatchObject({ verdict: 'differs', detail: 'at the hub, not there: 2' });
    expect(of('mini/s2')).toMatchObject({ verdict: 'agrees' });
    expect(of('Mac-mini.local/s0')).toMatchObject({ verdict: 'explained' });
    // Past the audit's window, the machine's own spent list explains a hole too.
    const spentThere = compare(snap('hub', hubEvents), [{ ...mini, spent: { 'hub/m': [1] } }]).find((f) => f.writer === 'hub/m')!;
    expect(spentThere).toMatchObject({ verdict: 'explained', detail: 'refused there (spent there): 1' });
  });

  it('calls a duplicate, an extra event, and a changed event a difference', () => {
    const atHub = snap('hub', [ev('sk/s', 1), ev('sk/s', 2)]);
    const twice = compare(atHub, [snap('m', [ev('sk/s', 1), ev('sk/s', 2), ev('sk/s', 2)], { machine: 'm' })])[0];
    expect(twice).toMatchObject({ verdict: 'differs', detail: 'held twice there: 2' });
    const extra = compare(atHub, [snap('m', [ev('sk/s', 1), ev('sk/s', 2), ev('sk/s', 3)], { machine: 'm' })])[0];
    expect(extra).toMatchObject({ verdict: 'differs', detail: 'there, not at the hub: 3' });
    const changed = compare(atHub, [snap('m', [ev('sk/s', 1), ev('sk/s', 2, 'message')], { machine: 'm' })])[0];
    expect(changed.verdict).toBe('differs');
    const own = compare(snap('hub', []), [snap('m', [ev('m/s', 1)], { machine: 'm' })])[0];
    expect(own).toMatchObject({ verdict: 'differs', detail: 'held there, not at the hub' });
  });

  it('compares every position both sides hold, even where a refusal explains a missing one', () => {
    const atHub = snap('hub', [ev('hub/m', 1, 'human'), ev('hub/m', 2, 'human'), ev('hub/m', 3, 'human')], {
      audit: [{ kind: 'rejected', entry: { machine: 'mini', event: { writer: 'hub/m', seq: 1 }, reason: 'bad-code' } }],
    });
    const refusedOnly = snap('mini', [ev('hub/m', 2, 'human'), ev('hub/m', 3, 'human')], { machine: 'mini' });
    expect(compare(atHub, [refusedOnly])[0]).toMatchObject({ verdict: 'explained', detail: 'refused there (bad-code): 1' });
    // 1 refused, and 3 another event there: the refusal no longer hides the change.
    const changed = snap('mini', [ev('hub/m', 2, 'human'), ev('hub/m', 3, 'human', '2026-10-16T09:00:00.000Z')], { machine: 'mini' });
    expect(compare(atHub, [changed])[0]).toMatchObject({ verdict: 'differs', detail: 'another event there (kind or ts): 3 (and refused there: 1)' });
    // A machine's spent list explains a missing position, not an extra one.
    const extra = snap('mini', [ev('hub/m', 2, 'human'), ev('hub/m', 3, 'human'), ev('hub/m', 4, 'human')], { machine: 'mini', spent: { 'hub/m': [1, 4] } });
    expect(compare(atHub, [extra])[0]).toMatchObject({ verdict: 'differs', detail: 'there, not at the hub: 4 (and refused there: 1)' });
  });
});

describe('the machine half', () => {
  // A home whose path holds glob metacharacters, as a real SMINOS_HOME may: its log files are found all the same.
  const machineHome = (identity: object) => {
    const home = mkdtempSync(join(tmpdir(), 'counts-[x]*-'));
    const pid = randomUUID();
    const log = join(home, 'projects', pid, 'log');
    mkdirSync(log, { recursive: true });
    mkdirSync(join(home, 'daemon'));
    writeFileSync(join(home, 'daemon', 'identity.json'), JSON.stringify(identity));
    return { home, pid, log };
  };

  it('counts a log directory as the hub half counts the same events, and reads only the enrolled and former names', () => {
    const { home, pid, log } = machineHome({ name: 'sk', former: { 'SK.local': ['not-printed-session'] }, org: 'not printed', hub: 'not printed', ref: 'not printed' });
    try {
      const events = [ev('sk/s1', 1, 'joined'), ev('sk/s1', 2, 'message'), ev('hub/m', 1, 'human'), ev('hub/m', 3, 'human')];
      writeFileSync(join(log, 'sk.s1.jsonl'), events.slice(0, 2).map((e) => JSON.stringify({ ...e, text: 'é' })).join('\n') + '\n');
      writeFileSync(join(log, 'hub.m.jsonl'), events.slice(2).map((e) => JSON.stringify(e)).join('\n') + '\n');
      writeFileSync(join(home, 'projects', pid, 'uplink.json'), JSON.stringify({ spent: { 'hub/m': [2] }, unreported: [{ not: 'read' }] }));
      const out = execFileSync('python3', [MACHINE_COUNTS, '--project', pid, '--home', home], { encoding: 'utf8' });
      expect(out).not.toMatch(/not printed|not-printed/);
      const snapshot = JSON.parse(out) as Snapshot;
      expect(snapshot).toMatchObject({ v: 2, side: 'sk', machine: 'sk', former: ['SK.local'], project: pid });
      expect(snapshot.writers).toEqual(countWriters(events));
      expect(snapshot.writers['hub/m'].holes).toEqual([2]);
      expect(snapshot.spent).toEqual({ 'hub/m': [2] });
      expect(snapshot.unreadable).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
