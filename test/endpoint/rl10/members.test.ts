// The machine's sessions as sminos reports them on RL10 (src/endpoint/rl10/members.ts), as a thread's lifecycle moves
// them (docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md). A lane change (Interfaces §E): a `member` frame whose
// lane is not the held one is the session leaving and arriving, so the listing under its old lane is withdrawn, once,
// and what notify keeps of it forgotten, by `gone`'s own path. A member whose project is a declared channel's id
// (Interfaces §D): not held, by the same path.
import { describe, expect, it, vi } from 'vitest';
import type { SessionReport } from '../../../src/endpoint/listings';
import { Members } from '../../../src/endpoint/rl10/members';

const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const S1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const S2 = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
/** A declared channel's id (version 8). */
const C = '5c2a9e10-7b3d-8f41-9a6c-2d4e6f8a0b1c';

/** A `member` frame of `session` under `lane`, as sminos sends one. */
const memberFrame = (session: string, lane: 'A' | 'B', fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  t: 'member',
  session,
  alias: 'main',
  project: P,
  lane,
  state: 'idle',
  title: 'the main session',
  cwd: '/work/checkout',
  owners: ['@machine'],
  ownersProof: [],
  origin: { kind: 'terminal' },
  ...fields,
});

/**
 * Members over a machine whose engine host names `live` (engine session → app session) and whose spine holds no record;
 * the listings it keeps (`listed`, seeded with `before`, the ids listed at the hub before this `Members` started), every
 * report, every withdrawal and every session notify forgets, in order. A withdrawal is counted as `Listings` makes one:
 * of a session that is listed (a second of one already withdrawn signs and sends nothing), and a private report
 * withdraws, since a private session is never listed. `withdrawing`: each withdrawal waits for it.
 */
function machine(live: Record<string, string> = {}, { before = [], withdrawing }: { before?: string[]; withdrawing?: Promise<void> } = {}) {
  const listed = new Map<string, SessionReport>(before.map((session) => [session, { session, project: P, lane: 'A', state: 'idle', title: '', owners: ['@machine'] }]));
  const reports: SessionReport[] = [];
  const withdrawn: string[] = [];
  const forgotten: string[] = [];
  const lines: string[] = [];
  const withdraw = (session: string) => {
    if (listed.delete(session)) withdrawn.push(session);
  };
  const members = new Members({
    dispatch: async (_owner, name) =>
      name === 'engine.sessions'
        ? { t: 'res', id: '0', ok: true, value: Object.entries(live).map(([engineSessionId, appSessionId]) => ({ engineSessionId, appSessionId })) }
        : { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } },
    listings: {
      report: async (report) => {
        reports.push(report);
        if (report.access === 'private') withdraw(report.session);
        else listed.set(report.session, report);
      },
      gone: async (session) => {
        await withdrawing;
        withdraw(session);
      },
    },
    listed: () => [...listed.keys()],
    forget: (session) => void forgotten.push(session),
    log: (line) => void lines.push(line),
    now: Date.now,
  });
  return { members, listed, reports, withdrawn, forgotten, lines };
}

describe('a lane change', () => {
  it('from lane A to lane B withdraws the listing under the session id once, and lists the session under its app session once joined', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'A'));
    expect([...m.listed.keys()]).toEqual([S1]);
    await m.members.member(memberFrame(S1, 'B'));
    expect(m.withdrawn).toEqual([S1]);
    expect(m.forgotten).toEqual([S1]);
    expect(m.reports.map((r) => [r.session, r.lane])).toEqual([
      [S1, 'A'],
      [APP, 'B'],
    ]);
    expect([...m.listed.keys()]).toEqual([APP]);
    expect(m.members.listingId(S1)).toBe(APP);
  });

  it('from lane B to lane A withdraws the listing under the app session id, and lists the session under its own', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'B'));
    expect([...m.listed.keys()]).toEqual([APP]);
    await m.members.member(memberFrame(S1, 'A'));
    expect(m.withdrawn).toEqual([APP]);
    expect(m.forgotten).toEqual([APP]);
    expect([...m.listed.keys()]).toEqual([S1]);
    expect(m.members.appSessionId(S1)).toBeNull();
    expect(m.members.recordOf(S1)).toMatchObject({ session: S1, lane: 'A' });
  });

  it('from lane B to lane A withdraws nothing while another held member still reports under the app session', async () => {
    // a `/clear` left two engine sessions joined to one app session; one of them is now a lane A session of its own
    const m = machine({ [S1]: APP, [S2]: APP });
    await m.members.member(memberFrame(S1, 'B'));
    await m.members.member(memberFrame(S2, 'B'));
    await m.members.member(memberFrame(S1, 'A'));
    expect(m.withdrawn).toEqual([]);
    expect(m.forgotten).toEqual([]);
    expect([...m.listed.keys()].sort()).toEqual([APP, S1].sort());
    expect(m.members.listingId(S2)).toBe(APP);
  });

  it('withdraws nothing for a frame that keeps the lane', async () => {
    const m = machine({ [S2]: APP });
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member(memberFrame(S1, 'A', { title: 'renamed', state: 'busy' }));
    await m.members.member(memberFrame(S2, 'B'));
    await m.members.member(memberFrame(S2, 'B', { state: 'busy' }));
    expect(m.withdrawn).toEqual([]);
    expect(m.forgotten).toEqual([]);
    expect([...m.listed.keys()].sort()).toEqual([APP, S1].sort());
  });

  it('withdraws once for a gone followed by the other lane’s frame, as a sminos that sends its own gone does', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member({ t: 'member', session: S1, gone: true });
    await m.members.member(memberFrame(S1, 'B'));
    expect(m.withdrawn).toEqual([S1]);
    expect([...m.listed.keys()]).toEqual([APP]);
  });

  it('withdraws the old listing once inside a restatement, and the restatement withdraws nothing more', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'A'));
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'B'));
    await m.members.restated();
    expect(m.withdrawn).toEqual([S1]);
    expect([...m.listed.keys()]).toEqual([APP]);
    const back = machine({ [S1]: APP });
    await back.members.member(memberFrame(S1, 'B'));
    back.members.welcome();
    await back.members.member(memberFrame(S1, 'A'));
    await back.members.restated();
    expect(back.withdrawn).toEqual([APP]);
    expect([...back.listed.keys()]).toEqual([S1]);
  });
});

// A restatement after a restart: the endpoint holds no member, only the listings at the hub. A frame confirms the listing
// it reports (lane A its session id, lane B its app session id once joined), so one listed under the other lane before
// the restart is withdrawn at `restated`, as the restart had not happened.
describe('a lane change across an endpoint restart', () => {
  it('withdraws a lane A listing from before the restart when its session is restated in lane B', async () => {
    const m = machine({ [S1]: APP }, { before: [S1] });
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'B'));
    await m.members.restated();
    expect(m.withdrawn).toEqual([S1]);
    expect([...m.listed.keys()]).toEqual([APP]);
  });

  it('withdraws a lane B listing from before the restart when its session is restated in lane A', async () => {
    const m = machine({ [S1]: APP }, { before: [APP] });
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.restated();
    expect(m.withdrawn).toEqual([APP]);
    expect([...m.listed.keys()]).toEqual([S1]);
  });

  it('keeps that lane B listing while another restated member reports under the app session', async () => {
    const m = machine({ [S2]: APP }, { before: [APP] });
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member(memberFrame(S2, 'B'));
    await m.members.restated();
    expect(m.withdrawn).toEqual([]);
    expect([...m.listed.keys()].sort()).toEqual([APP, S1].sort());
  });

  it('withdraws, as before, a held member and a listing the restatement left out', async () => {
    const m = machine({}, { before: [S2] });
    await m.members.member(memberFrame(S1, 'A'));
    m.members.welcome();
    await m.members.restated();
    expect(m.withdrawn.sort()).toEqual([S1, S2].sort());
    expect(m.members.sessions()).toEqual([]);
  });
});

// Two engine sessions joined to one app session through the engine host (one before a `/clear`, one after), neither
// superseded: what one's departure sends is master's (Constraint 4). The listing they share stays as it was reported
// while the other holds it, and goes once both have left.
describe('a listing two members share, when one leaves', () => {
  it('sends nothing at a plain gone of the second while the first still holds the listing', async () => {
    const m = machine({ [S1]: APP, [S2]: APP });
    await m.members.member(memberFrame(S1, 'B', { access: 'private', title: 'the first' }));
    await m.members.member(memberFrame(S2, 'B', { access: 'listed', title: 'the second' }));
    const reported = m.reports.length;
    await m.members.member({ t: 'member', session: S2, gone: true });
    expect(m.reports.slice(reported)).toEqual([]);
    expect(m.withdrawn).toEqual([]);
    expect(m.forgotten).toEqual([]);
    expect(m.listed.get(APP)).toMatchObject({ title: 'the second', access: 'listed' });
  });

  it('withdraws the listing once at a restatement that leaves both out, and lists it again from neither', async () => {
    const m = machine({ [S1]: APP, [S2]: APP });
    await m.members.member(memberFrame(S1, 'B', { title: 'the first' }));
    await m.members.member(memberFrame(S2, 'B', { title: 'the second' }));
    const reported = m.reports.length;
    m.members.welcome();
    await m.members.restated();
    expect(m.reports.slice(reported)).toEqual([]);
    expect(m.withdrawn).toEqual([APP]);
    expect(m.listed.size).toBe(0);
  });
});

// A channel is no project (Interfaces §D): an older sminos's `join` can put a session in a declared channel's log as its
// project, and the endpoint holds no such member.
describe('a member whose project is a declared channel’s id', () => {
  it('leaves a session not held before not held, with no listing, and says so', async () => {
    const m = machine();
    await m.members.member(memberFrame(S1, 'A', { project: C }));
    expect(m.members.get(S1)).toBeNull();
    expect(m.members.sessions()).toEqual([]);
    expect(m.reports).toEqual([]);
    expect(m.listed.size).toBe(0);
    expect(m.lines).toEqual([`endpoint: session ${S1.slice(0, 8)} names a sminos channel as its project; a channel is no project, and the session is not held`]);
  });

  it('withdraws a session held under a project as gone withdraws it, in either lane', async () => {
    const m = machine({ [S2]: APP });
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member(memberFrame(S2, 'B'));
    expect([...m.listed.keys()].sort()).toEqual([APP, S1].sort());
    const reported = m.reports.length;
    await m.members.member(memberFrame(S1, 'A', { project: C }));
    await m.members.member(memberFrame(S2, 'B', { project: C }));
    expect(m.withdrawn).toEqual([S1, APP]);
    expect(m.forgotten).toEqual([S1, APP]);
    expect(m.reports.slice(reported)).toEqual([]);
    expect(m.members.sessions()).toEqual([]);
    expect(m.members.recordOf(S1)).toBeNull();
  });

  it('is still a lane B record seen: a spawned session not handed off is handed off, and authorization told, nothing held', async () => {
    const m = machine({ [S1]: APP });
    const target = { lane: 'B' as const, session: S1, appSessionId: APP };
    const told: unknown[] = [];
    m.members.onChange((changed) => void told.push(changed));
    expect(m.members.handedOff(target)).toBe(false);
    await m.members.member(memberFrame(S1, 'B', { project: C }));
    expect(m.members.handedOff(target)).toBe(true);
    // the app session placed as the join places it, so its next engine session is handed off too
    expect(m.members.handedOff({ lane: 'B', session: S2, appSessionId: APP })).toBe(true);
    // ticket 851 (the prestart panel, scalpel-4#6, and its Decision Log 21): held early while the host is asked, nothing
    // any reading rests on moving at its sight, then as before
    expect(told).toEqual([
      { lane: 'B', session: S1, appSessionId: '' },
      { lane: 'B', session: S1, appSessionId: APP },
    ]);
    expect(m.members.record(target)).toBeNull();
    expect(m.members.appSessionId(S1)).toBeNull();
    expect(m.members.sessions()).toEqual([]);
    expect(m.reports).toEqual([]);
  });

  it('drops a held record and tells its readers before the app session’s lookup is awaited', async () => {
    for (const lane of ['A', 'B'] as const) {
      const m = machine(); // no live row and no spawn: a lane B member stays unjoined
      await m.members.member(memberFrame(S1, lane));
      const told: unknown[] = [];
      m.members.onChange((changed) => void told.push(changed));
      const refused = m.members.member(memberFrame(S1, 'B', { project: C }));
      expect(m.members.get(S1)).toBeNull();
      expect(m.members.record({ lane, session: S1, appSessionId: '' })).toBeNull();
      expect(told).toContainEqual(lane === 'A' ? { lane: 'A', session: S1 } : { lane: 'B', session: S1, appSessionId: '' });
      await refused;
      expect(m.members.sessions()).toEqual([]);
    }
  });

  // ticket 851's panel (Decision Log 21): a first lane B record is held early while the engine host is asked whether it is
  // a hidden prestart's, its spawner's bridge standing; the refusal hands it off once that hold settles
  it('hands a first lane B record off and tells authorization once its early hold settles, before anything the refusal awaits', async () => {
    let open!: () => void;
    const withdrawing = new Promise<void>((resolve) => (open = resolve));
    const m = machine({ [S1]: APP }, { before: [S1], withdrawing });
    const told: unknown[] = [];
    m.members.onChange((changed) => void told.push(changed));
    const refused = m.members.member(memberFrame(S1, 'B', { project: C }));
    expect(told).toEqual([]);
    expect(m.members.handedOff({ lane: 'B', session: S1, appSessionId: APP })).toBe(false);
    await vi.waitFor(() => expect(told).toContainEqual({ lane: 'B', session: S1, appSessionId: '' }));
    expect(m.members.handedOff({ lane: 'B', session: S1, appSessionId: APP })).toBe(true);
    expect(m.withdrawn).toEqual([]);
    open();
    await refused;
    expect(m.withdrawn).toEqual([S1]);
  });

  it('keeps the app session’s mark for a held member already joined to it, and writes no engine mark back', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'B'));
    expect(m.members.handedOff({ lane: 'B', session: S1, appSessionId: '' })).toBe(false); // the join placed it under APP
    await m.members.member(memberFrame(S1, 'B', { project: C }));
    expect(m.members.handedOff({ lane: 'B', session: S1, appSessionId: '' })).toBe(false);
    expect(m.members.handedOff({ lane: 'B', session: S2, appSessionId: APP })).toBe(true);
    expect(m.members.sessions()).toEqual([]);
    expect(m.withdrawn).toEqual([APP]);
  });

  it('restates nothing: inside a restatement the session is left out, and a listing it had from before is withdrawn', async () => {
    const m = machine({}, { before: [S1] });
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'A', { project: C }));
    await m.members.member(memberFrame(S2, 'A'));
    await m.members.restated();
    expect(m.withdrawn).toEqual([S1]);
    expect(m.members.sessions()).toEqual([S2]);
    expect([...m.listed.keys()]).toEqual([S2]);
  });
});

// A sminos thread outlives its process (Interfaces §G): a lane A session whose process ended is still restated, as an
// ordinary member frame whose state word is `stopped`, or `gone` when it has no transcript to reopen. `gone` in a
// listing is RL6's withdrawal, so that member is held with its listing withdrawn; `stopped` is a state like any other.
describe('a lane A member whose process ended', () => {
  it('is held with its listing withdrawn while its state word is gone, and listed again at its next state', async () => {
    const m = machine();
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member(memberFrame(S1, 'A', { state: 'gone' }));
    expect(m.members.sessions()).toEqual([S1]);
    expect(m.withdrawn).toEqual([S1]);
    expect(m.forgotten).toEqual([]);
    expect(m.reports.map((report) => report.state)).toEqual(['idle']);
    await m.members.member(memberFrame(S1, 'A', { state: 'gone' }));
    expect(m.withdrawn).toEqual([S1]);
    await m.members.member(memberFrame(S1, 'A', { state: 'idle' }));
    expect([...m.listed.keys()]).toEqual([S1]);
  });

  it('restated with the state word gone after a restart, is held, and its listing from before is withdrawn once', async () => {
    const m = machine({}, { before: [S1, S2] });
    m.members.welcome();
    await m.members.member(memberFrame(S1, 'A', { state: 'gone' }));
    await m.members.member(memberFrame(S2, 'A', { state: 'stopped' }));
    await m.members.restated();
    expect(m.members.sessions().sort()).toEqual([S1, S2].sort());
    expect(m.withdrawn).toEqual([S1]);
    expect([...m.listed.keys()]).toEqual([S2]);
    expect(m.listed.get(S2)?.state).toBe('stopped');
  });

  it('keeps a lane B member’s listing whatever its state word, as before', async () => {
    const m = machine({ [S1]: APP });
    await m.members.member(memberFrame(S1, 'B'));
    await m.members.member(memberFrame(S1, 'B', { state: 'gone' }));
    expect(m.withdrawn).toEqual([]);
    expect(m.listed.get(APP)?.state).toBe('gone');
  });
});

// Fleet View FV2 (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M2's `watch`): `onSeen` tells of every
// change of what sminos reported, beside `onChange`, which tells only of what authorization reads. "Done" is told at the
// end of `restated`, once the last member it left out is withdrawn, and only for a restatement of the link still held.
describe('onSeen', () => {
  const seen = (m: ReturnType<typeof machine>) => {
    const told: string[] = [];
    m.members.onSeen((what) => void told.push(what));
    return told;
  };

  it('tells of a frame that moves only a session’s channels or state, which onChange does not', async () => {
    const m = machine();
    const changes: string[] = [];
    m.members.onChange((target) => void changes.push(target.session));
    await m.members.member(memberFrame(S1, 'A'));
    const told = seen(m);
    changes.length = 0;
    await m.members.member(memberFrame(S1, 'A', { channels: [C] }));
    await m.members.member(memberFrame(S1, 'A', { channels: [C], state: 'working' }));
    expect(told).toEqual(['frame', 'frame']);
    expect(changes).toEqual([]);
  });

  it('tells nothing for a frame equal to the one held', async () => {
    const m = machine();
    await m.members.member(memberFrame(S1, 'A'));
    const told = seen(m);
    await m.members.member(memberFrame(S1, 'A'));
    expect(told).toEqual([]);
  });

  it('tells of a session gone and of a lane B session joined', async () => {
    const m = machine({ [S2]: APP });
    const told = seen(m);
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.gone(S1);
    await m.members.member(memberFrame(S2, 'B'));
    expect(told).toEqual(['frame', 'gone', 'frame', 'joined']);
  });

  it('tells a link’s end and a restatement’s opening, and done only after the last member it left out is withdrawn', async () => {
    let release!: () => void;
    const withdrawing = new Promise<void>((resolve) => (release = resolve));
    const m = machine({}, { withdrawing });
    await m.members.member(memberFrame(S1, 'A'));
    await m.members.member(memberFrame(S2, 'A'));
    const told = seen(m);
    m.members.welcome();
    const restated = m.members.restated();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(m.members.restating).toBe(false); // the flag is down while the withdrawals are still held
    expect(told).toEqual(['opened', 'gone']);
    release();
    await restated;
    expect(told).toEqual(['opened', 'gone', 'gone', 'done']);
    m.members.stop();
    expect(told.at(-1)).toBe('ended');
  });

  it('tells no done for a restatement whose link ended while it withdrew, nor for a restated outside one', async () => {
    let release!: () => void;
    const withdrawing = new Promise<void>((resolve) => (release = resolve));
    const m = machine({}, { withdrawing });
    await m.members.member(memberFrame(S1, 'A'));
    const told = seen(m);
    m.members.welcome();
    const restated = m.members.restated();
    m.members.stop();
    release();
    await restated;
    await m.members.restated();
    expect(told).toEqual(['opened', 'gone', 'ended']);
  });
});

// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS9): `linked()`, true from the
// end of a restatement opened on the link still held, false from a link's end or a restatement's opening: the moments
// `onSeen` tells, read with no await.
describe('linked', () => {
  it('is false until a restatement is done, false again from the next opening and from a link’s end', async () => {
    let release!: () => void;
    const withdrawing = new Promise<void>((resolve) => (release = resolve));
    const m = machine({}, { withdrawing });
    expect(m.members.linked()).toBe(false);
    await m.members.member(memberFrame(S1, 'A'));
    m.members.welcome();
    const restated = m.members.restated();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(m.members.linked()).toBe(false); // the flag is down, the last withdrawal still held
    release();
    await restated;
    expect(m.members.linked()).toBe(true);
    m.members.welcome();
    expect(m.members.linked()).toBe(false);
    await m.members.restated();
    expect(m.members.linked()).toBe(true);
    m.members.stop();
    expect(m.members.linked()).toBe(false);
  });

  it('stays false for a restatement whose link ended while it withdrew, and for a restated outside one', async () => {
    let release!: () => void;
    const withdrawing = new Promise<void>((resolve) => (release = resolve));
    const m = machine({}, { withdrawing });
    await m.members.member(memberFrame(S1, 'A'));
    m.members.welcome();
    const restated = m.members.restated();
    m.members.stop();
    release();
    await restated;
    await m.members.restated();
    expect(m.members.linked()).toBe(false);
  });
});
