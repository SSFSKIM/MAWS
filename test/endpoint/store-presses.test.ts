// A press's road on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; acceptance 6 to 10):
// the engine as the endpoint builds it, its press check over StoreSigner's org with the real authorizer and the sheet's
// own standing step, against the hub's double held to H0, with the kind made for the test, whose door applies a line once
// by its key. "What became of a press" is read from the double (`PressFate`); what the kind was asked, from its calls.
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { PressAnswer, PressFate } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { sleep, until } from './store-rig';
import { answered, CLAIMED, DAY_MS, KEPT, nextKey, pressWorld, STORAGE, without } from './store-press-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const task = { title: 'Review the change', state: 'open', revision: 1 };
/** A world whose kind holds record `t1` at revision 1 (and, aimed at a sheet, the sheet stored under STORAGE). */
async function world(options: Parameters<typeof pressWorld>[1] = {}) {
  const w = await pressWorld(cleanups, options);
  w.kind.write(options.kind?.aim === 'sheet' ? STORAGE : 't1', task);
  return w;
}

/** A refusal's name and detail, as the hub holds it. */
const refusal = (fate: PressFate | undefined) => (fate !== undefined && 'refusal' in fate ? { refusal: fate.refusal, ...(fate.detail === undefined ? {} : { detail: fate.detail }) } : fate);
const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);
/** Each answers call's parts, by press key and part. */
const parts = (calls: Array<{ body: unknown }>) => calls.map((c) => ((c.body as { answers?: PressAnswer[] } | null)?.answers ?? []).map((a) => `${a.part}${a.part === 'verdict' ? `:${a.line}` : ''}`));
const answersNaming = (w: Awaited<ReturnType<typeof world>>, key: string) => w.hub.calls('answers').filter((c) => ((c.body as { answers?: PressAnswer[] } | null)?.answers ?? []).some((a) => a.key === key));
const neverPastTheCheck = (w: Awaited<ReturnType<typeof world>>) => {
  expect(w.kind.count('door')).toBe(0);
  expect(w.kind.count('stage')).toBe(0);
};

describe('refused before the door (acceptance 6; each reason is press-check.test.ts’s)', () => {
  it('a signature over other bytes: not-proven (bad-signature), with no stage and no door', async () => {
    const w = await world();
    const press = await w.sign();
    w.put({ ...press, lines: [{ ...press.lines[0], text: 'other words' }] });
    w.start().connect();
    await until(() => answered(w.fate(press.key)), 'the press answered');
    expect(refusal(w.fate(press.key))).toEqual({ refusal: 'not-proven', detail: 'bad-signature' });
    neverPastTheCheck(w);
  });
});

describe('nothing before the org’s state is read afresh on the present link (acceptance 7)', () => {
  it('asks for no press while the read fails or stops short, and applies the waiting press once a read caught up', async () => {
    const w = await world();
    const { key } = await w.press();
    let reads = 0;
    let caughtUp = false;
    const d = w.start({
      readOrg: async () => {
        reads += 1;
        if (reads === 1) throw new Error('the hub did not answer');
        return caughtUp;
      },
    });
    d.connect();
    await until(() => reads >= 4, 'the org’s state read again');
    expect(w.hub.calls('presses')).toEqual([]);
    expect(w.fate(key)).toEqual({ key, state: 'waiting' });
    caughtUp = true;
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ verdict: 'applied', revision: 2 });
  });

  it('after a reconnect, asks for no press until the state is read afresh on the new link', async () => {
    const w = await world();
    const first = await w.press();
    let caughtUp = true;
    let reads = 0;
    const d = w.start({
      readOrg: async () => {
        reads += 1;
        return caughtUp;
      },
    });
    d.connect();
    await until(() => answered(w.fate(first.key)), 'the first press answered');
    await d.idle();
    d.drop();
    caughtUp = false;
    const second = await w.press({ record: 't1' }, { revision: 2 });
    const asked = w.hub.calls('presses').length;
    const before = reads;
    d.connect();
    await until(() => reads >= before + 3, 'the org’s state read on the new link');
    expect(w.hub.calls('presses')).toHaveLength(asked);
    caughtUp = true;
    await until(() => answered(w.fate(second.key)), 'the second press answered');
    expect(receipt(w.fate(second.key))).toEqual({ verdict: 'applied', revision: 3 });
  });

  // What the check says of each other change is press-check.test.ts's: this holds the engine to asking it again
  for (const moment of ['its file is fetched', '`stage` runs'] as const) {
    it(`a state adopted that removes the device, while ${moment}: kept from the door, not-proven`, async () => {
      const w = await world();
      const sha = w.hub.upload('a picture');
      const { key } = await w.press({ bytes: [sha] });
      const removed = () => void (w.m.head = without(w.m.head, 'dev-mac'));
      const d = w.start();
      if (moment === 'its file is fetched') {
        const held = w.hub.hold('bytes-get');
        d.connect();
        await held.reached;
        removed();
        held.release();
      } else {
        w.kind.onStage = async () => removed();
        d.connect();
        await until(() => w.kind.count('stage') === 1, 'the files staged');
      }
      await until(() => answered(w.fate(key)), 'the press answered');
      expect(refusal(w.fate(key))).toEqual({ refusal: 'not-proven', detail: 'not-listed' });
      expect(w.kind.count('door')).toBe(0);
      expect(w.kind.count('stage')).toBe(moment === '`stage` runs' ? 1 : 0);
    });
  }
});

describe('once (acceptance 8)', () => {
  it('applies a press handed twice once, and answers it as it first was, also when its answer was confirmed before', async () => {
    const w = await world();
    const press = await w.press();
    // the answer does not reach the hub, and the link drops before it is sent again: the next link hands the press again
    w.hub.fault('answers', 'drop');
    const d = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.kind.count('door') === 1 && w.hub.calls('answers').length === 1, 'the door run and its answer lost');
    await d.idle();
    expect(w.fate(press.key)).toEqual({ key: press.key, state: 'handed' });
    d.drop();
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered on the next link');
    const first = receipt(w.fate(press.key));
    expect(first).toEqual({ verdict: 'applied', revision: 2 });
    expect(w.hub.calls('presses').length).toBeGreaterThanOrEqual(2);
    await d.idle();
    // the hub hands it once more, though it had confirmed the answer (a hub that lost it)
    const sent = answersNaming(w, press.key).length;
    w.hub.breakIntake({ press, recorded: w.at() });
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(press.key)) && answersNaming(w, press.key).length > sent, 'the press answered again');
    expect(receipt(w.fate(press.key))).toEqual(first);
    expect(w.kind.count('door')).toBe(1);
    expect(w.kind.held('t1')?.revision).toBe(2);
  });

  it('answers a press handed again after its own act moved the record as it first was, not stale, with the record of answers deleted: by the door’s own memory', async () => {
    const w = await world();
    const press = await w.press();
    let d = w.start();
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered');
    await d.idle();
    expect(w.kind.held('t1')?.revision).toBe(2); // its own act moved the revision the press was bound to
    d.drop();
    await d.stop();
    fs.rmSync(join(w.stateDir, 'store-answered.json'));
    d = w.start();
    w.hub.breakIntake({ press, recorded: w.at() });
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered again');
    expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2 });
    expect(w.kind.count('door')).toBe(1);
    expect(w.kind.count('known')).toBe(2);
  });

  it('answers a press its door applied and the engine did not record, handed again with its file gone, with the door’s first receipt cut for its member', async () => {
    const w = await world({ kind: { aim: 'sheet' } });
    w.kind.receiptExtra = { keeper: KEPT, movedTo: CLAIMED, also: CLAIMED };
    const sha = w.hub.upload('a picture');
    const press = await w.press({ record: STORAGE, bytes: [sha] });
    const d = w.start({ answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.kind.count('door') === 1, 'the door run');
    await d.idle();
    expect(w.fate(press.key)).toEqual({ key: press.key, state: 'handed' }); // not recorded, so not sent
    w.hub.forget(sha);
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(press.key)), 'the press answered');
    // the door's first receipt, the other member's session cut from it: not file-missing, nothing staged again
    expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2, keeper: KEPT, moved: true });
    expect(w.kind.count('stage')).toBe(1);
    expect(w.kind.count('door')).toBe(1);
  });
});

describe('the answer (acceptance 9)', () => {
  it('sends a line’s verdict only after its press’s receipt was confirmed', async () => {
    const w = await world({ kind: { verdictsLater: true } });
    const press = await w.press();
    w.kind.settle(press.lines[0].key, { verdict: 'accepted' });
    w.hub.fault('answers', 'lose'); // the hub takes the receipt; its confirmation is lost on the way
    const d = w.start();
    d.connect();
    await until(() => (w.fate(press.key) as { verdicts?: object } | undefined)?.verdicts !== undefined && Object.keys((w.fate(press.key) as { verdicts: object }).verdicts).length === 1, 'the verdict held');
    const seen = parts(w.hub.calls('answers'));
    const firstVerdict = seen.findIndex((p) => p.some((x) => x.startsWith('verdict')));
    expect(seen[0]).toEqual(['receipt']);
    expect(seen.slice(0, firstVerdict).filter((p) => p.includes('receipt')).length).toBeGreaterThanOrEqual(2);
    expect(w.fate(press.key)).toMatchObject({ verdicts: { [press.lines[0].key]: { verdict: 'accepted' } } });
  });

  it('reads a verdict that comes later after a pass that found the stamp moved, and ends the wait for one that will not come', async () => {
    const w = await world({ kind: { verdictsLater: true } });
    const one = await w.press();
    const two = await w.press({ record: 't1' }, { revision: 2 });
    const d = w.start();
    d.connect();
    await until(() => answered(w.fate(one.key)) && answered(w.fate(two.key)), 'both answered');
    await d.idle();
    w.kind.settle(one.lines[0].key, { verdict: 'accepted' });
    w.kind.settle(two.lines[0].key, 'never');
    w.kind.changed();
    await until(() => Object.keys((w.fate(one.key) as { verdicts: object }).verdicts).length === 1, 'the verdict sent');
    await d.idle();
    const file = JSON.parse(fs.readFileSync(join(w.stateDir, 'store-answered.json'), 'utf8')) as { presses: Record<string, { lines: object }> };
    expect(file.presses[two.key].lines).toEqual({});
    expect((w.fate(two.key) as { verdicts: object }).verdicts).toEqual({});
  });

  it('a door that says wait leaves the press handed with nothing sent, and it is tried again', async () => {
    const w = await world();
    w.kind.doorWait = true;
    const { key } = await w.press();
    const d = w.start();
    d.connect();
    await until(() => w.hub.calls('presses').length >= 3, 'the press tried again');
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.hub.calls('answers')).toEqual([]);
    w.kind.doorWait = false;
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ verdict: 'applied' });
  });

  it('takes a kind’s wait on `admit` as its own, whatever word it gives, `moved` among them: judged once a sweep, and applied once it admits', async () => {
    const w = await world();
    const { key } = await w.press();
    w.kind.admitWait = 'moved';
    // the sweep's own retry far off, so the one judgment seen is the sweep's and not the retry's
    const d = w.start({ timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.kind.count('admit') >= 1, 'the press judged');
    await d.idle();
    expect(w.kind.count('admit')).toBe(1); // not the check's own `moved`, which is judged again at once
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.kind.admitWait = null;
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ verdict: 'applied', revision: 2 });
  });

  it('refuses a handed press that holds only a key by itself, keeps its refusal across a restart, and applies the press beside it', async () => {
    const w = await world();
    const shapeless = nextKey('press-key');
    w.put({ key: shapeless });
    const beside = await w.press();
    w.hub.fault('answers', 'lose');
    const first = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 } } });
    first.connect();
    await until(() => answered(w.fate(shapeless)) && answered(w.fate(beside.key)), 'both answered');
    await first.idle();
    expect(refusal(w.fate(shapeless))).toEqual({ refusal: 'malformed' });
    expect(receipt(w.fate(beside.key))).toEqual({ verdict: 'applied', revision: 2 });
    first.drop();
    await first.stop();
    const sent = answersNaming(w, shapeless).length;
    const second = w.start();
    second.connect();
    await until(() => answersNaming(w, shapeless).length > sent, 'the refusal sent again after the restart');
    const again = answersNaming(w, shapeless).at(-1)!;
    expect((again.body as { answers: PressAnswer[] }).answers.find((a) => a.key === shapeless)).toMatchObject({ part: 'refusal', refusal: 'malformed' });
  });
});

describe('a press’s bytes (acceptance 10)', () => {
  it('fetches each file a press names, checks its hash and size, and stages it before the door runs', async () => {
    const w = await world();
    const sha = w.hub.upload('a picture');
    const { key } = await w.press({ bytes: [sha] });
    const d = w.start();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.kind.calls.filter((c) => c === 'stage' || c === 'door')).toEqual(['stage', 'door']);
    expect(fs.readFileSync(join(w.kind.dir, 'staged', sha), 'utf8')).toBe('a picture');
    expect(w.hub.calls('bytes-get').map((c) => c.body)).toEqual([sha]);
    await d.idle();
    // the attempt's files are removed when it ends
    expect(fs.readdirSync(join(w.stateDir, 'store-presses'))).toEqual([]);
  });

  it('a file the hub does not have ends the press file-missing, with no door', async () => {
    const w = await world();
    const { key } = await w.press({ bytes: ['d'.repeat(64)] });
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toMatchObject({ refusal: 'file-missing' });
    neverPastTheCheck(w);
  });

  it('a fetch that fails for the network sends nothing, and the press is tried again', async () => {
    const w = await world();
    const sha = w.hub.upload('a picture');
    const { key } = await w.press({ bytes: [sha] });
    w.hub.fault('bytes-get', 'drop');
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ verdict: 'applied', revision: 2 });
    expect(w.hub.calls('bytes-get')).toHaveLength(2);
  });
});

describe('the review’s findings (M3)', () => {
  /** `enroll --replace` under another org, as the engine is told of it (store-sync.test.ts does the same). */
  const enrollAnew = (d: ReturnType<Awaited<ReturnType<typeof world>>['start']>) => {
    const state = d.state.current;
    state.claimRecords({ org: 'org-next', hub: 'https://hub.test', recoveryPub: 'recovery-two' }, Date.now());
    state.setEnrollment({ ...state.enrollment!, org: 'org-next' });
    state.setOrg({ ...state.org!, org: 'org-next', pinned: { roots: ['root'], recoveryPub: 'recovery-two' } });
    d.engine.enrollmentChanged();
  };

  it('drops a door’s answer that comes back after the enrollment changed, and sends nothing of it under the new one', async () => {
    const w = await world();
    const press = await w.press();
    const d = w.start();
    let changed = false;
    w.kind.onDoor = async () => {
      enrollAnew(d);
      w.hub.forgetPresses(); // the new org's hub holds none of the old one's presses
      d.connect();
      await until(() => d.engine.link()?.fresh === true, 'the new enrollment’s link fresh');
      changed = true;
    };
    d.connect();
    await until(() => changed, 'the enrollment changed while the door ran');
    await d.idle();
    expect(w.kind.count('door')).toBe(1);
    expect(answersNaming(w, press.key)).toEqual([]);
    const path = join(w.stateDir, 'store-answered.json');
    expect(fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as { presses: object }).presses : {}).toEqual({});
  });

  it('keeps a door’s answer that comes back after a reconnect of the same enrollment, and sends it on the new link', async () => {
    const w = await world();
    const press = await w.press();
    const d = w.start();
    let reconnected = false;
    w.kind.onDoor = async () => {
      if (reconnected) return;
      d.drop();
      d.connect();
      await until(() => d.engine.link()?.fresh === true, 'the new link fresh');
      reconnected = true;
    };
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered on the new link');
    expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2 });
    expect(w.kind.count('door')).toBe(1);
  });

  it('reads a verdict once more when the stamp moved while the read before it was held open', async () => {
    const w = await world({ kind: { verdictsLater: true } });
    const press = await w.press();
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    let reached = false;
    w.kind.onVerdict = async (n) => {
      if (n !== 1) return;
      reached = true;
      await open;
    };
    const d = w.start();
    d.connect();
    await until(() => reached, 'the first verdict read held open');
    await sleep(200);
    w.kind.settle(press.lines[0].key, { verdict: 'accepted' });
    w.kind.changed();
    await sleep(200);
    release();
    await until(() => Object.keys((w.fate(press.key) as { verdicts?: object } | undefined)?.verdicts ?? {}).length === 1, 'the verdict sent');
    expect(w.fate(press.key)).toMatchObject({ verdicts: { [press.lines[0].key]: { verdict: 'accepted' } } });
  });
});

describe('the review’s findings, third round (M3): a link carries the enrollment it was named under', () => {
  /**
   * What `writeEnrollment` writes of an `enroll --replace` to another hub, before it awaits the new key's import and
   * tells the engine: the records claimed (the store's files moved aside), the enrollment and the org file.
   */
  const written = (d: ReturnType<Awaited<ReturnType<typeof world>>['start']>) => {
    const state = d.state.current;
    state.claimRecords({ org: 'org-next', hub: 'https://hub-two.test', recoveryPub: 'recovery-two' }, Date.now());
    state.setEnrollment({ ...state.enrollment!, org: 'org-next', hub: 'https://hub-two.test', credentials: { clientId: 'id-two', clientSecret: 'word-two' } });
    state.setOrg({ ...state.org!, org: 'org-next', pinned: { roots: ['root'], recoveryPub: 'recovery-two' } });
  };
  const LATER = { firstMs: 300, capMs: 300 };

  it('sends an answer kept of the old enrollment to no hub once another is written, and not under the new one', async () => {
    const w = await world();
    const { key } = await w.press();
    w.hub.fault('answers', 'fail'); // the answer stays owed, its send tried again later
    const d = w.start({ timing: { answerRetry: LATER } });
    d.connect();
    await until(() => w.hub.calls('answers').length === 1, 'the answer sent once, and failed');
    // the new enrollment written; its key's import is still to come, and the engine is not told
    written(d);
    const seen = w.hub.seen.length;
    await sleep(900); // the answers retry comes in the window, on the link's epoch, still fresh
    expect(w.hub.seen.length).toBe(seen);
    expect(d.lines.some((l) => l.includes('named under an enrollment no longer written'))).toBe(true);
    // the import done: the engine told, and a link named under the new enrollment
    d.engine.enrollmentChanged();
    w.hub.forgetPresses();
    d.connect();
    await until(() => d.engine.link()?.fresh === true, 'the new link fresh');
    await d.idle();
    // the one call that went failed before the double read it (`fail` keeps no body): the answer never reached a hub
    expect(w.hub.calls('answers').map((c) => c.status)).toEqual([503]);
    expect(answersNaming(w, key)).toEqual([]);
  });
});

describe('the branch review (M3)', () => {
  it('sends nothing of an answered press while the hub hands another under its key, its receipt unconfirmed', async () => {
    const w = await world();
    const first = await w.press();
    w.hub.fault('answers', 'fail'); // the receipt is written and its send fails: it stays unconfirmed
    // the answers retry far off: what this case watches is the send at the end of each page
    const d = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.hub.calls('answers').length === 1 && w.kind.count('door') === 1, 'the door ran and the answer failed');
    await d.idle();
    // the hub breaks its rule: another press under the same key
    w.hub.forgetPresses();
    w.put(await w.sign({ key: first.key, record: 't2' }));
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => d.lines.some((l) => l.includes(`another press under the answered key ${first.key}`)), 'the other press seen');
    await d.idle();
    expect(answersNaming(w, first.key)).toEqual([]);
    expect(w.kind.count('door')).toBe(1);
    // the hub hands it no more: the next whole sweep releases the key, and the first press's receipt goes
    w.hub.forgetPresses();
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answersNaming(w, first.key).length === 1, 'the receipt sent once the key is the first press’s again');
  });

  it('settles a `stage` the link ended under, reading its files to the end, and logs nothing of an error', async () => {
    const w = await world();
    const sha = w.hub.upload('a picture');
    await w.press({ bytes: [sha] });
    const d = w.start();
    let dropped = false;
    w.kind.onStage = async () => {
      d.drop();
      dropped = true;
      await sleep(50);
    };
    d.connect();
    await until(() => dropped, 'the link ended while the files were staged');
    await d.idle();
    await sleep(100);
    // the scratch it read stood until it settled: the file it copied is whole
    expect(fs.readFileSync(join(w.kind.dir, 'staged', sha), 'utf8')).toBe('a picture');
    expect(w.kind.count('door')).toBe(0);
  });

  it('sends a press refused `too-old` once, though the record of answers would prune it by its age', async () => {
    const w = await world();
    w.m.offset = 38 * DAY_MS; // past the press's age and the week kept after it
    const { key } = await w.press();
    const d = w.start();
    d.connect();
    await until(() => answered(w.fate(key)), 'the refusal sent');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'too-old' });
  });
});

describe('the sweep, beyond the acceptance', () => {
  it('reaches a later page though every press of the first page waits on its door', async () => {
    const w = await world();
    const first: Array<{ key: string }> = [];
    for (let i = 0; i < 64; i += 1) first.push(await w.press());
    const last = await w.press();
    const waiting = new Set(first.map((p) => p.key));
    w.kind.doorWait = (press) => waiting.has(press.key);
    const d = w.start({ timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => answered(w.fate(last.key)), 'the press on the second page answered', 15_000);
    expect(w.hub.calls('presses').map((c) => (c.body as { after: unknown }).after === null)).toEqual([true, false]);
    expect(first.every((p) => w.fate(p.key)?.state === 'handed')).toBe(true);
  });
});

describe('MAWS #1074: a kind’s launch look asks the engine’s judgment last (`DoorContext.holds()`)', () => {
  it('a browser press is not launched where the link’s `sites` drop the press’s site between its judgment and its launch: it waits, and judged again it is refused', async () => {
    const refused = { refusal: 'not-proven', detail: 'origin' };
    const w = await world();
    const press = await w.signer.certified({ key: nextKey('press-key'), kind: w.kind.name, record: 't1', bytes: [], lines: [{ key: nextKey('line-key'), act: 'done', revision: 1 }] });
    w.put(press);
    const d = w.start();
    // during the door's own awaits, after the step that handed it over
    w.kind.beforeLaunch = () => {
      w.hub.sites = [];
      d.engine.asked(w.hub.ask());
    };
    d.connect();
    await until(() => JSON.stringify(refusal(w.fate(press.key))) === JSON.stringify(refused), 'the press refused once judged again');
    expect(w.kind.count('door')).toBe(1);
    expect(w.kind.applied).toEqual({});
    expect(w.kind.held('t1')?.revision).toBe(1);
  });
});

describe('while sminos is not linked, and as it links again (H8, the rehearsal of 2026-12-23)', () => {
  const NEVER = { pressRetry: { firstMs: 60_000, capMs: 60_000 }, answerRetry: { firstMs: 60_000, capMs: 60_000 } };

  it('asks for no press, so its owner can still take it back, and applies it as soon as sminos links', async () => {
    const w = await world();
    let linked = false;
    const d = w.start({ linked: () => linked, timing: NEVER });
    const press = await w.press();
    d.connect();
    await until(() => w.hub.calls('list').length > 0, 'the kind’s list');
    await sleep(60);
    expect(w.hub.calls('presses')).toEqual([]);
    expect(w.fate(press.key)?.state).toBe('waiting');
    linked = true;
    d.engine.sminosLinked();
    await until(() => answered(w.fate(press.key)), 'the press answered without its backoff');
    expect(receipt(w.fate(press.key))).toBeDefined();
    expect(w.kind.count('door')).toBe(1);
  });

  it('sends an answer already owed while sminos is away', async () => {
    const w = await world();
    let linked = true;
    const first = w.start({ linked: () => linked, timing: NEVER });
    first.connect();
    w.hub.fault('answers', 'fail');
    const press = await w.press();
    first.engine.asked(w.hub.ask({ presses: true }));
    await until(() => w.kind.count('door') === 1 && w.hub.calls('answers').length === 1, 'the door run, its answer lost');
    await first.stop();
    linked = false;
    w.start({ linked: () => linked, timing: NEVER }).connect();
    await until(() => answered(w.fate(press.key)), 'the owed answer sent');
    expect(w.kind.count('door')).toBe(1);
  });

  it('asks again as soon as a kind that could not judge a press reads', async () => {
    const w = await world();
    w.kind.admitWait = 'board-unread';
    w.kind.failing.as = 'null';
    w.kind.failing.times = 1_000;
    const press = await w.press();
    w.start({ timing: NEVER }).connect();
    await until(() => w.kind.count('admit') > 0, 'the press judged');
    await sleep(40);
    expect(answered(w.fate(press.key))).toBe(false);
    w.kind.admitWait = null;
    w.kind.failing.times = 0; // its next pass reads
    await until(() => answered(w.fate(press.key)), 'the press answered without its backoff');
  });
});
