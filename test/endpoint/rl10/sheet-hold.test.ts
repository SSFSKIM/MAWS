// The question sheet's C6.3, V21 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, "The join and the
// hold"): a stopped MAWS-run session whose sheet still waits keeps its listing across the endpoint's restart, on the real
// `Members`, without a read of the machine, a signature or a notify; and it is joined to the app session the resolver
// names once the sheet source places it.
import { describe, expect, it } from 'vitest';
import type { SessionReport } from '../../../src/endpoint/listings';
import { Members } from '../../../src/endpoint/rl10/members';
import { counting } from '../sheet-notifier';

const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const S1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const S2 = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
const P2 = '8e3c0d51-2a4f-4b7c-9d6e-0f1a2b3c4d5e';

/** A lane B `member` frame of `session`, as sminos restates a stopped MAWS-run session's record. */
const memberFrame = (session: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  t: 'member',
  session,
  alias: 'main',
  project: P,
  lane: 'B',
  state: 'stopped',
  title: 'a MAWS-run session',
  cwd: '/work/checkout',
  owners: ['m-owner'],
  ownersProof: [],
  origin: { kind: 'maws' },
  ...fields,
});

/**
 * Members over a machine whose engine host holds no row (a stopped session), the listings at the hub before this start
 * (`before`, each `listings.json`'s entry as `Listings` holds it), and `kept`: the listing id `sheet-counted.json` keeps
 * for an engine session with a number above zero. Every request asked of the services, every report and withdrawal.
 */
function machine({
  before = {},
  kept = {},
  live = {},
  keptListing,
  owning,
}: {
  before?: Record<string, { project: string; owners: string[] }>;
  kept?: Record<string, string>;
  live?: Record<string, string>;
  /** In place of `kept`: the notifier's answer. */
  keptListing?: (session: string) => string | null;
  /** Awaited inside `Listings.holds`, the owners check, before it answers. */
  owning?: () => Promise<void>;
} = {}) {
  const listed = new Map(Object.entries(before));
  const asked: string[] = [];
  const reports: SessionReport[] = [];
  const withdrawn: string[] = [];
  const members = new Members({
    dispatch: async (owner, name) => {
      asked.push(`${owner} ${name}`);
      if (name === 'engine.sessions') return { t: 'res', id: '0', ok: true, value: Object.entries(live).map(([engineSessionId, appSessionId]) => ({ engineSessionId, appSessionId })) };
      return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    },
    listings: {
      report: async (report) => {
        reports.push(report);
        if (report.access !== 'private') return void listed.set(report.session, { project: report.project, owners: [...report.owners] });
        if (listed.delete(report.session)) withdrawn.push(report.session); // a private session is never listed
      },
      gone: async (session) => {
        if (listed.delete(session)) withdrawn.push(session);
      },
      holds: async (listing, report) => {
        await owning?.();
        const held = listed.get(listing);
        return held !== undefined && report.access !== 'private' && held.project === report.project && JSON.stringify(held.owners) === JSON.stringify(report.owners);
      },
    },
    listed: () => [...listed.keys()],
    forget: () => {},
    keptListing: keptListing ?? ((session) => kept[session] ?? null),
    log: () => {},
    now: Date.now,
  });
  return { members, listed, asked, reports, withdrawn };
}

describe('a stopped MAWS-run session’s listing across a restart (V21)', () => {
  it('stands at `restated` where sheet-counted.json keeps its listing id, and the machine is asked nothing for it', async () => {
    const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
    m.members.welcome();
    await m.members.member(memberFrame(S1));
    await m.members.restated();
    expect(m.withdrawn).toEqual([]);
    expect([...m.listed.keys()]).toEqual([APP]);
    expect(m.reports).toEqual([]);
    expect(m.asked.filter((request) => request.startsWith('machine '))).toEqual([]);
  });

  it('is withdrawn as today where nothing is kept for it, and joined and listed when the sheet source first places its sheet', async () => {
    const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } } });
    m.members.welcome();
    await m.members.member(memberFrame(S1));
    await m.members.restated();
    expect(m.withdrawn).toEqual([APP]);
    expect(await m.members.joinPlaced(S1, APP)).toBe(true);
    expect(m.members.listingId(S1)).toBe(APP);
    expect(m.reports.map((report) => [report.session, report.lane, report.owners])).toEqual([[APP, 'B', ['m-owner']]]);
    expect([...m.listed.keys()]).toEqual([APP]);
    expect(await m.members.joinPlaced(S1, APP)).toBe(true); // already joined: nothing
    expect(m.reports).toHaveLength(1);
  });

  it('answers a join asked before any member of the engine session is held `false`, joining nothing, so the source asks again once one is', async () => {
    const m = machine();
    expect(await m.members.joinPlaced(S1, APP)).toBe(false);
    expect(m.reports).toEqual([]);
    await m.members.member(memberFrame(S1));
    expect(await m.members.joinPlaced(S1, APP)).toBe(true);
    expect(m.members.listingId(S1)).toBe(APP);
  });

  it('is withdrawn at `restated` where the restated member no longer says what the listing says: made private, another owner, another project', async () => {
    for (const fields of [{ access: 'private' }, { owners: ['m-other'] }, { project: P2 }]) {
      const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
      m.members.welcome();
      await m.members.member(memberFrame(S1, fields));
      await m.members.restated();
      expect(m.withdrawn, JSON.stringify(fields)).toEqual([APP]);
    }
  });

  it('held after a restart, is withdrawn when a later member frame makes the session private, moves its project or changes its owners, and is not sent again at a welcome', async () => {
    for (const fields of [{ access: 'private' }, { project: P2 }, { owners: ['m-other'] }]) {
      const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
      m.members.welcome();
      await m.members.member(memberFrame(S1));
      await m.members.restated();
      expect(m.withdrawn, JSON.stringify(fields)).toEqual([]); // held
      await m.members.member(memberFrame(S1, fields)); // sminos's live change, after the restatement
      expect(m.withdrawn, JSON.stringify(fields)).toEqual([APP]);
      expect([...m.listed.keys()], JSON.stringify(fields)).toEqual([]); // nothing left for `Listings.welcome()` to resend
      expect(m.reports, JSON.stringify(fields)).toEqual([]); // still unjoined: nothing signed for it
      // the member restated as it was at the next welcome: the listing is gone, so nothing is held again
      m.members.welcome();
      await m.members.member(memberFrame(S1));
      await m.members.restated();
      expect([...m.listed.keys()], JSON.stringify(fields)).toEqual([]);
    }
    // a frame that changes nothing the listing says keeps the hold
    const k = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
    k.members.welcome();
    await k.members.member(memberFrame(S1));
    await k.members.restated();
    await k.members.member(memberFrame(S1, { title: 'renamed' }));
    expect(k.withdrawn).toEqual([]);
    expect([...k.listed.keys()]).toEqual([APP]);
  });

  it('ends when the source finds the sheet gone or placed elsewhere (`releaseKept`), and when the member goes', async () => {
    const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
    m.members.welcome();
    await m.members.member(memberFrame(S1));
    await m.members.restated();
    expect(m.withdrawn).toEqual([]);
    await m.members.releaseKept(S1);
    expect(m.withdrawn).toEqual([APP]);
    const g = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, kept: { [S1]: APP } });
    g.members.welcome();
    await g.members.member(memberFrame(S1));
    await g.members.restated();
    await g.members.gone(S1);
    expect(g.withdrawn).toEqual([APP]);
  });

  it('after a /clear made while the endpoint was down, the old engine session’s kept id never lists the app session for the old owner, in either order', async () => {
    for (const order of [
      [S1, S2],
      [S2, S1],
    ]) {
      const m = machine({ before: { [APP]: { project: P, owners: ['m-old'] } }, kept: { [S1]: APP }, live: { [S2]: APP } });
      m.members.welcome();
      for (const session of order) await m.members.member(memberFrame(session, { owners: [session === S1 ? 'm-old' : 'm-new'] }));
      await m.members.restated();
      expect(m.reports.map((report) => [report.session, report.owners]), order.join()).toEqual([[APP, ['m-new']]]);
      expect(m.listed.get(APP)?.owners).toEqual(['m-new']);
      await m.members.releaseKept(S1); // the source placing the old sheet nowhere
      expect(m.withdrawn).toEqual([]);
    }
    // a private successor: nothing of the app session is listed, and the old id does not bring it back
    const p = machine({ before: { [APP]: { project: P, owners: ['m-old'] } }, kept: { [S1]: APP }, live: { [S2]: APP } });
    p.members.welcome();
    await p.members.member(memberFrame(S1, { owners: ['m-old'] }));
    await p.members.member(memberFrame(S2, { owners: ['m-new'], access: 'private' }));
    await p.members.restated();
    expect([...p.listed.keys()]).toEqual([]);
    expect(p.withdrawn).toEqual([APP]);
  });

  it('is not held when its sheet was found gone before `restated`, nor when it is found gone during the owners check (M3’s re-review, finding 4)', async () => {
    // the notifier as a new process restores it: S1's sheet confirmed under APP with one question; APP has no current
    // report, so the settlement of a sheet found gone cannot be sent yet
    const confirmed = () => {
      const w = counting();
      w.notifier.sheet(S1, APP, ['q1'], ['q1'], 's1');
      w.confirmAll();
      const again = w.restart();
      again.unlisted.add(APP);
      return again;
    };
    // its record deleted while the endpoint was down: the first complete inventory finds it gone before sminos restates
    const before = confirmed();
    before.notifier.sheetGone(S1);
    const m = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, keptListing: (session) => before.notifier.sheetListing(session) });
    m.members.welcome();
    await m.members.member(memberFrame(S1));
    await m.members.restated();
    expect(m.withdrawn).toEqual([APP]);
    // found gone while the restatement's owners check is out
    const during = confirmed();
    let check: () => void = () => {};
    const d = machine({ before: { [APP]: { project: P, owners: ['m-owner'] } }, keptListing: (session) => during.notifier.sheetListing(session), owning: () => new Promise<void>((resolve) => (check = resolve)) });
    d.members.welcome();
    await d.members.member(memberFrame(S1));
    const restating = d.members.restated();
    await new Promise((resolve) => setTimeout(resolve, 0));
    during.notifier.sheetGone(S1);
    check();
    await restating;
    expect(d.withdrawn).toEqual([APP]);
  });
});

