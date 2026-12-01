// A request below the floor writes nothing (the question sheet's C6.3, the branch review; docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// V1 and the composite's §2): for an indexed, stopped MAWS-run session whose restated member is not joined, the record a
// decision reads is `Members.peek`, which writes no hand-off mark. Before, `Members.record` made the mark durable
// (`handed-off.json`) before ownership was refused, so a phone below the floor caused a persistent write, with a time
// only the real session had. The owner still reads the session's sheet: the mark its decision rests on is the one the
// member's sight already wrote. Real `Members` over RL10 (a fake sminos), the real resolver, the endpoint's own state.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as grants from '../../src/endpoint/grants';
import { Members } from '../../src/endpoint/rl10/members';
import type { SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import type { SheetLine } from '@shared/sheet/model';
import { seedRecord } from '../support/sheet-records';
import { sheetOrg, sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';
import { CHECKOUT, PROJECT, sleep, until } from './sub-harness';

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSheetWorlds();
});

const E = '5eed0000-0000-4000-8000-00000000f100';
const APP = 'a5100000-0000-4000-8000-00000000f100';
const ABSENT = '5eed0000-0000-4000-8000-00000000f1ab';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const answer = (key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], by: 'cli' });

/** A world whose authorization reads the endpoint's own `Members`, with E a stopped MAWS-run session owned by `owner`, held unjoined. */
async function stoppedUnjoined(owner: 'A' | 'B'): Promise<SheetWorld> {
  const org = await sheetOrg();
  const w = await sheetWorld({ members: true });
  seedRecord(w.home, 'references', 'before', E);
  w.index.bind(E, APP); // the engine host runs nothing of it: stopped, no live row
  await w.sminos([{ session: E, alias: 'main', project: PROJECT, lane: 'B', state: 'stopped', title: 'a MAWS-run session', cwd: CHECKOUT, owners: [org[owner]], ownersProof: [], origin: { kind: 'maws' } }]);
  await until(() => w.endpoint.rl10.members.get(E) !== null, 'the member held');
  expect(w.endpoint.rl10.members.appSessionId(E)).toBeNull(); // not joined
  await sleep(200); // its sight's mark written, and anything its arrival started done
  return w;
}

describe('a request below the floor on a stopped, unjoined MAWS-run session', () => {
  it('writes nothing to the endpoint’s state: a body, a put and a cards subscription, each `class`', async () => {
    const w = await stoppedUnjoined('A');
    const { B, bw } = w.org;
    const writes = vi.spyOn(EndpointState.prototype, 'setHandedOff');
    const phone = await w.open(bw, B);
    expect(await phone.body(E, { ref: README })).toEqual({ ok: false, code: 'class' });
    const put = await phone.put(E, [answer('desk-0000f101')], []);
    expect(put.ack).toEqual({ state: 'refused', reason: 'class' });
    expect(await phone.cards('c1', { lane: 'B', id: APP })).toMatchObject({ t: 'ended', reason: 'class' });
    expect(writes).not.toHaveBeenCalled();
    expect(w.inbox(E)).toEqual([]);
  });

  it('asks the machine the same requests and reads the same records, in the same order, as for an id placed nowhere', async () => {
    const w = await stoppedUnjoined('A');
    const { B, bw } = w.org;
    const ownersOf = grants.machineOwnerMembers;
    vi.spyOn(grants, 'machineOwnerMembers').mockImplementation((...args) => {
      w.trace.push('owners');
      return ownersOf(...args);
    });
    // a record's read is one lookup of sminos's records, whichever of the two a decision makes
    const record = Members.prototype.record;
    vi.spyOn(Members.prototype, 'record').mockImplementation(function (this: Members, target: SessionTarget) {
      w.trace.push('record');
      return record.call(this, target);
    });
    const peek = Members.prototype.peek;
    vi.spyOn(Members.prototype, 'peek').mockImplementation(function (this: Members, target: SessionTarget) {
      w.trace.push('record');
      return peek.call(this, target);
    });
    const phone = await w.open(bw, B);
    const traced = async (run: () => Promise<unknown>): Promise<{ word: unknown; trace: string[] }> => {
      const from = w.trace.length;
      const word = await run();
      return { word, trace: w.trace.slice(from) };
    };
    for (const [path, run] of [
      ['body', (id: string) => phone.body(id, { ref: README })],
      ['put', async (id: string) => (await phone.put(id, [answer(`desk-0000f1${id.slice(-2)}`)], [])).ack],
    ] as const) {
      const theirs = await traced(() => run(E));
      const nowhere = await traced(() => run(ABSENT));
      expect(theirs.word, path).toEqual(nowhere.word);
      expect(theirs.trace, path).toContain('owners');
      expect(theirs.trace, path).toEqual(nowhere.trace);
    }
  });
});

describe('the owner of a stopped, unjoined MAWS-run session', () => {
  it('reads its sheet’s body by the mark its member’s sight wrote, and the read writes nothing', async () => {
    const w = await stoppedUnjoined('B');
    const { B, bw } = w.org;
    const writes = vi.spyOn(EndpointState.prototype, 'setHandedOff');
    const phone = await w.open(bw, B);
    expect(await phone.body(E, { ref: README })).toMatchObject({ ok: true });
    expect(writes).not.toHaveBeenCalled();
  });
});
