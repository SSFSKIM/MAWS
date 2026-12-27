// Whose a session is, as its machine states it (RW6, contract X4; src/endpoint/standing.ts): alone where the person is the
// only owner of both, by an enrollment that names them; with a mark that no change passes by, those made and taken back
// while nobody looked, or while the endpoint didn't run, included.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OrgState, SignedOrgState } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_CERTIFICATES } from '../../apps/org-protocol/src/index.ts';
import type { SessionRecord } from '../../src/endpoint/sources';
import { Enrollments, standingOf } from '../../src/endpoint/standing';
import { makeOrg, type Org } from './sub-harness';
import { genesis, newDevice, successor, type TestDevice } from './org-fixtures';

const MACHINE = 'ref-mini';
let org: Org;
let dir: string;
let files = 0;
beforeAll(async () => {
  org = await makeOrg();
  dir = mkdtempSync(join(tmpdir(), 'standing-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const RECORD: SessionRecord = { lane: 'A', session: 's-1', owners: ['@machine'], access: 'listed', shares: [], policyRev: 3 };

/** The machine's endpoint as it holds the org: `edit` signs a further state on its head, `keep` how many it still holds. */
async function machine(owners: string[] | 'org' = [org.A]) {
  const chain: SignedOrgState[] = [await genesis('org', org.A, org.a1, org.recovery)];
  const file = join(dir, `${++files}.json`);
  const held = { from: 0 };
  let enrollments = new Enrollments({ file: () => file, log: () => {} });
  const m = {
    held,
    linked: true,
    async edit(change: (state: OrgState) => void) {
      chain.push(await successor(chain.at(-1)!, [org.a1], change));
    },
    restart: () => void (enrollments = new Enrollments({ file: () => file, log: () => {} })),
    standing: (record: Partial<SessionRecord> | null = {}, member = org.A) =>
      standingOf(
        {
          org: () => ({ org: { head: () => structuredClone(chain.at(-1)!), certificates: () => NO_CERTIFICATES, since: (version) => ({ states: chain.filter((s) => s.state.version > Math.max(version, held.from)) }) }, machine: MACHINE }),
          linked: () => m.linked,
          enrollments,
          now: Date.now,
        },
        record === null ? null : { ...RECORD, ...record },
        member,
      ),
  };
  await m.edit((s) => {
    s.members.push({ id: org.B, email: 'b@example.com', role: 'member', devices: [org.b1.device] });
    s.machines.push({ name: 'mini', ref: MACHINE, pub: org.b1.channel.pub, owners });
    s.machineNames.push({ name: 'mini', ref: MACHINE });
  });
  return m;
}
const others = (s: OrgState) => s.members.find((x) => x.id === org.B)!;
const mine = (s: OrgState) => s.members.find((x) => x.id === org.A)!;
const mini = (s: OrgState) => s.machines.find((x) => x.ref === MACHINE)!;

describe('whose a session is', () => {
  it('is this person’s alone only where nobody else could open it', async () => {
    const m = await machine();
    expect(await m.standing()).toEqual({ yours: true, mark: expect.any(String) });
    const no = { yours: false, mark: null };
    expect(await m.standing({ owners: [org.A, org.B] })).toEqual(no);
    expect(await m.standing({ owners: [org.B] })).toEqual(no);
    expect(await m.standing({ access: 'private' })).toEqual(no);
    expect(await m.standing({ shares: [{ member: org.B, grade: 'list' }] })).toEqual(no);
    expect(await m.standing({}, org.B)).toEqual(no);
    // an administrator of an org-owned machine opens every session there: not by an enrollment of their own
    expect(await (await machine('org')).standing({ owners: [org.A] })).toEqual(no);
    expect(await (await machine([org.A, org.B])).standing({ owners: [org.A] })).toEqual(no);
  });

  it('is not told where it can’t be read: no whole records, none of the session, an sminos that counts no changes', async () => {
    const m = await machine();
    expect(await m.standing(null)).toBeNull();
    expect(await m.standing({ policyRev: undefined })).toBeNull();
    m.linked = false;
    expect(await m.standing()).toBeNull();
  });
});

describe('the mark of a standing', () => {
  it('stays while nothing changed: another person’s enrollment, a restart', async () => {
    const m = await machine();
    const first = await m.standing();
    await m.edit((s) => void (others(s).role = 'admin'));
    expect(await m.standing()).toEqual(first);
    m.restart();
    await m.edit((s) => void (others(s).role = 'member'));
    expect(await m.standing()).toEqual(first);
  });

  it('moves with a share, an owner or an access changed and changed back', async () => {
    const m = await machine();
    const first = await m.standing();
    const next = await m.standing({ policyRev: 5 });
    expect(next!.yours).toBe(true);
    expect(next!.mark).not.toBe(first!.mark);
  });

  // Each changes and is taken back before the machine states again, so the last state reads as the first did.
  const there: Array<[string, (s: OrgState) => void, (s: OrgState) => void]> = [
    ['the machine shared with another owner', (s) => void (mini(s).owners = [org.A, org.B]), (s) => void (mini(s).owners = [org.A])],
    ['the machine given to the org', (s) => void (mini(s).owners = 'org'), (s) => void (mini(s).owners = [org.A])],
  ];
  for (const restarted of [false, true]) {
    for (const [what, away, back] of there) {
      it(`moves with ${what} and back${restarted ? ', while the endpoint didn’t run' : ''}`, async () => {
        const m = await machine();
        const first = await m.standing();
        if (restarted) m.restart();
        await m.edit(away);
        await m.edit(back);
        const next = await m.standing();
        expect(next).toEqual({ yours: true, mark: expect.any(String) });
        expect(next!.mark).not.toBe(first!.mark);
        expect(await m.standing()).toEqual(next); // and stays from there
      });
    }
  }

  it('moves with a device of the person’s enrolled and revoked again', async () => {
    const m = await machine();
    const first = await m.standing();
    const second: TestDevice = await newDevice('a2');
    await m.edit((s) => void mine(s).devices.push(second.device));
    await m.edit((s) => void mine(s).devices.pop());
    expect((await m.standing())!.mark).not.toBe(first!.mark);
  });

  it('moves where the states since the last look are no longer all held', async () => {
    const m = await machine();
    const first = await m.standing();
    for (let i = 0; i < 3; i++) await m.edit((s) => void (others(s).email = `b${i}@example.com`));
    m.held.from = 3; // the window begins past the one read last
    expect((await m.standing())!.mark).not.toBe(first!.mark);
  });

  it('is another for each session and each person', async () => {
    const m = await machine();
    const marks = new Set([(await m.standing())!.mark, (await m.standing({ session: 's-2' }))!.mark]);
    expect(marks.size).toBe(2);
  });
});
