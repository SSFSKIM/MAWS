// A press's road on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; acceptance 6 to 10):
// the engine as the endpoint builds it, its press check over StoreSigner's org with the real authorizer and the sheet's
// own standing step, against the hub's double held to H0, with the kind made for the test, whose door applies a line once
// by its key. "What became of a press" is read from the double (`PressFate`); what the kind was asked, from its calls.
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { PressAnswer, PressFate } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoreKind } from '../../src/endpoint/store/kind';
import { daemon, sleep, until } from './store-rig';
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

describe('refused before the door, each with its reason (acceptance 6)', () => {
  const cases: Array<[string, (w: Awaited<ReturnType<typeof world>>) => Promise<string>, { refusal: string; detail?: string }]> = [
    [
      'a signature over other bytes',
      async (w) => {
        const press = await w.sign();
        w.put({ ...press, lines: [{ ...press.lines[0], text: 'other words' }] });
        return press.key;
      },
      { refusal: 'not-proven', detail: 'bad-signature' },
    ],
    [
      'a device the head no longer lists',
      async (w) => {
        w.m.head = without(w.m.head, 'dev-mac');
        return (await w.press()).key;
      },
      { refusal: 'not-proven', detail: 'not-listed' },
    ],
    ['a listed member who owns neither the machine nor the session', async (w) => (await w.byOther()).key, { refusal: 'not-theirs', detail: 'machine' }],
    [
      'a read-only machine',
      async (w) => {
        w.m.readOnly = true;
        return (await w.press()).key;
      },
      { refusal: 'read-only' },
    ],
    [
      'signed 31 days ago',
      async (w) => {
        w.m.offset = 31 * DAY_MS;
        return (await w.press()).key;
      },
      { refusal: 'too-old' },
    ],
    ['another machine’s ref', async (w) => (await w.press({ machine: 'mref-store-0000002' })).key, { refusal: 'not-here' }],
    ['a kind the machine was not given', async (w) => (await w.press({ kind: 'reply' })).key, { refusal: 'switched-off', detail: 'not-given' }],
    [
      'a kind that says it is off',
      async (w) => {
        w.kind.switch(false);
        return (await w.press()).key;
      },
      { refusal: 'switched-off' },
    ],
    ['a kind whose door is older than the press needs', async (w) => (await w.press({}, { set: 2 })).key, { refusal: 'old-door', detail: 'set-2' }],
    [
      'a press out of shape',
      async (w) => {
        const key = nextKey('press-key');
        w.put({ key });
        return key;
      },
      { refusal: 'malformed' },
    ],
  ];
  for (const [name, make, expected] of cases) {
    it(`${name}: ${expected.refusal}${expected.detail === undefined ? '' : ` (${expected.detail})`}, with no stage and no door`, async () => {
      const w = await world();
      const key = await make(w);
      const d = w.start();
      d.connect();
      await until(() => answered(w.fate(key)), 'the press answered');
      expect(refusal(w.fate(key))).toEqual(expected);
      neverPastTheCheck(w);
    });
  }

  it('a listed member who does not own the sheet’s keeper: not-theirs (sheet), with no stage and no door', async () => {
    const w = await world({ kind: { aim: 'sheet' } });
    const { key } = await w.byOther({ record: STORAGE });
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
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

  it('a read that caught up to a head which removes the device refuses the press that waited for it', async () => {
    const w = await world();
    const { key } = await w.press();
    let reads = 0;
    const d = w.start({
      readOrg: async () => {
        reads += 1;
        if (reads < 3) return false; // the removal on a page not yet read
        w.m.head = without(w.m.head, 'dev-mac');
        return true;
      },
    });
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-proven', detail: 'not-listed' });
    neverPastTheCheck(w);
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

  it('holds every press back while the head was issued over 30 days ago', async () => {
    const w = await world();
    const { key } = await w.press();
    w.m.tooOld = true;
    const d = w.start();
    d.connect();
    await sleep(300);
    expect(w.hub.calls('presses')).toEqual([]);
    w.m.tooOld = false;
    await until(() => answered(w.fate(key)), 'the press answered once a newer head is held');
    expect(receipt(w.fate(key))).toEqual({ verdict: 'applied', revision: 2 });
    expect(d.lines.join('\n')).not.toMatch(/refused/);
  });

  // Each change, made while the press's file is fetched and again while `stage` runs: the press never reaches the door
  const changes: Array<[string, (w: Awaited<ReturnType<typeof world>>, d: ReturnType<Awaited<ReturnType<typeof world>>['start']>) => void, { refusal: string; detail?: string } | 'handed']> = [
    ['a state adopted that removes the device', (w) => void (w.m.head = without(w.m.head, 'dev-mac')), { refusal: 'not-proven', detail: 'not-listed' }],
    ['the read-only setting turned on', (w) => void (w.m.readOnly = true), { refusal: 'read-only' }],
    ['the kind switched off', (w) => w.kind.switch(false), { refusal: 'switched-off' }],
    ['the link ended', (_w, d) => d.drop(), 'handed'],
    ['the press passing 30 days', (w) => void (w.m.offset += 31 * DAY_MS), { refusal: 'too-old' }],
  ];
  for (const moment of ['its file is fetched', '`stage` runs'] as const) {
    for (const [name, change, expected] of changes) {
      it(`${name}, while ${moment}: kept from the door${expected === 'handed' ? '' : `, ${expected.refusal}`}`, async () => {
        const w = await world();
        const sha = w.hub.upload('a picture');
        const { key } = await w.press({ bytes: [sha] });
        const d = w.start();
        if (moment === 'its file is fetched') {
          const held = w.hub.hold('bytes-get');
          d.connect();
          await held.reached;
          change(w, d);
          held.release();
        } else {
          w.kind.onStage = async () => change(w, d);
          d.connect();
          await until(() => w.kind.count('stage') === 1, 'the files staged');
        }
        if (expected === 'handed') {
          await d.idle();
          expect(w.fate(key)).toEqual({ key, state: 'handed' });
        } else {
          await until(() => answered(w.fate(key)), 'the press answered');
          expect(refusal(w.fate(key))).toEqual(expected);
        }
        expect(w.kind.count('door')).toBe(0);
        expect(w.kind.count('stage')).toBe(moment === '`stage` runs' ? 1 : 0);
      });
    }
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

  for (const how of ['with the record of answers kept', 'with the record of answers deleted, by the door’s own memory', 'across a restart of the engine'] as const) {
    it(`answers a press handed again after its own act moved the record as it first was, not stale: ${how}`, async () => {
      const w = await world();
      const press = await w.press();
      let d = w.start();
      d.connect();
      await until(() => answered(w.fate(press.key)), 'the press answered');
      await d.idle();
      expect(w.kind.held('t1')?.revision).toBe(2); // its own act moved the revision the press was bound to
      if (how !== 'with the record of answers kept') {
        d.drop();
        await d.stop();
        if (how !== 'across a restart of the engine') fs.rmSync(join(w.stateDir, 'store-answered.json'));
        d = w.start();
      }
      w.hub.breakIntake({ press, recorded: w.at() });
      if (how === 'with the record of answers kept') d.engine.asked(w.hub.ask({ presses: true }));
      else d.connect();
      await until(() => answered(w.fate(press.key)), 'the press answered again');
      expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2 });
      expect(w.kind.count('door')).toBe(1);
      expect(w.kind.count('known')).toBe(how === 'with the record of answers deleted, by the door’s own memory' ? 2 : 1);
    });
  }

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

  it('neither applies nor answers a second press under an answered key with another fingerprint', async () => {
    const w = await world();
    const press = await w.press();
    const d = w.start();
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered');
    await d.idle();
    const other = await w.sign({ key: press.key, record: 't1' }, { revision: 2 });
    w.hub.breakIntake({ press: other, recorded: w.at() });
    const sent = w.hub.calls('answers').length;
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => w.fate(press.key)?.state === 'handed', 'the other press handed');
    await d.idle();
    expect(w.hub.calls('answers')).toHaveLength(sent);
    expect(w.kind.count('door')).toBe(1);
    expect(w.kind.held('t1')?.revision).toBe(2);
    expect(d.lines.filter((l) => l.includes('another press under the answered key'))).toHaveLength(1);
  });
});

describe('the answer (acceptance 9)', () => {
  it('stores a receipt once, as the kind returned it, sends it unchanged until confirmed, and keeps it a week more', async () => {
    const w = await world();
    const press = await w.press();
    // the hub takes the receipt twice and its confirmation is lost each time: it is sent three times
    w.hub.fault('answers', 'lose');
    w.hub.fault('answers', 'lose');
    const d = w.start();
    d.connect();
    await until(() => answersNaming(w, press.key).length === 3, 'the receipt sent three times');
    await d.idle();
    const bodies = answersNaming(w, press.key).map((c) => (c.body as { answers: PressAnswer[] }).answers.find((a) => a.key === press.key));
    expect(bodies).toHaveLength(3);
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0]).toMatchObject({ part: 'receipt', receipt: { verdict: 'applied', revision: 2 } });
    const file = () => JSON.parse(fs.readFileSync(join(w.stateDir, 'store-answered.json'), 'utf8')) as { presses: Record<string, { first: { answer: PressAnswer; confirmed: number | null } }> };
    expect(file().presses[press.key].first).toMatchObject({ answer: bodies[0], confirmed: expect.any(Number) });
    // six days on, still kept; eight days on, let go at the next round of answers
    w.m.offset = 6 * DAY_MS;
    d.engine.asked(w.hub.ask({ presses: true }));
    await d.idle();
    expect(Object.keys(file().presses)).toEqual([press.key]);
    w.m.offset = 8 * DAY_MS;
    d.engine.asked(w.hub.ask({ presses: true }));
    await d.idle();
    expect(file().presses).toEqual({});
  });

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

  it('forgets a part the hub names gone, and never sends a verdict whose receipt is gone; sends again one it names in neither', async () => {
    const w = await world({ kind: { verdictsLater: true } });
    const kept = await w.press();
    w.hub.rewrite('answers', (a) => ({ ...(a as object), confirmed: [], gone: [] })); // named in neither: sent again
    const d = w.start();
    d.connect();
    await until(() => answered(w.fate(kept.key)) && answersNaming(w, kept.key).length >= 2, 'sent again');
    await d.idle();
    const gone = await w.press({ record: 't1' }, { revision: 2 });
    w.hub.rewrite('answers', () => ({ v: 1, confirmed: [], gone: [{ key: gone.key, part: 'receipt' }] }));
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(gone.key)), 'the second answered');
    await d.idle();
    const file = () => JSON.parse(fs.readFileSync(join(w.stateDir, 'store-answered.json'), 'utf8')) as { presses: Record<string, unknown> };
    expect(Object.keys(file().presses)).not.toContain(gone.key);
    const sent = answersNaming(w, gone.key).length;
    w.kind.settle(gone.lines[0].key, { verdict: 'accepted' });
    w.kind.changed();
    await sleep(200);
    await d.idle();
    expect(answersNaming(w, gone.key)).toHaveLength(sent);
  });

  it('forgets nothing on an answer that confirms a part it was not sent', async () => {
    const w = await world();
    const press = await w.press();
    w.hub.rewrite('answers', () => ({ v: 1, confirmed: [{ key: 'press-key-elsewhere', part: 'receipt' }], gone: [{ key: press.key, part: 'receipt' }] }));
    const d = w.start();
    d.connect();
    await until(() => answersNaming(w, press.key).length >= 2, 'the answer sent again');
    await d.idle();
    const file = JSON.parse(fs.readFileSync(join(w.stateDir, 'store-answered.json'), 'utf8')) as { presses: Record<string, { first: { confirmed: number | null } }> };
    expect(file.presses[press.key].first.confirmed).toEqual(expect.any(Number));
    expect(d.lines.some((l) => l.includes('answers were not answered (an answer out of shape or out of its call)'))).toBe(true);
  });

  for (const [name, setUp, release] of [
    ['a press signed ahead of the machine’s clock', (w: Awaited<ReturnType<typeof world>>) => void (w.m.offset = -10 * 60_000), (w: Awaited<ReturnType<typeof world>>) => void (w.m.offset = 0)],
    ['a door that says wait', (w: Awaited<ReturnType<typeof world>>) => void (w.kind.doorWait = true), (w: Awaited<ReturnType<typeof world>>) => void (w.kind.doorWait = false)],
    ['a sheet whose standing is unavailable', (w: Awaited<ReturnType<typeof world>>) => void (w.m.bindingsReady = false), (w: Awaited<ReturnType<typeof world>>) => void (w.m.bindingsReady = true)],
  ] as const) {
    it(`${name} leaves the press handed with nothing sent, and it is tried again`, async () => {
      const w = await world(name.includes('sheet') ? { kind: { aim: 'sheet' } } : {});
      setUp(w);
      const { key } = await w.press(name.includes('sheet') ? { record: STORAGE } : {});
      const d = w.start();
      d.connect();
      await until(() => w.hub.calls('presses').length >= 3, 'the press tried again');
      expect(w.fate(key)).toEqual({ key, state: 'handed' });
      expect(w.hub.calls('answers')).toEqual([]);
      release(w);
      await until(() => answered(w.fate(key)), 'the press answered');
      expect(receipt(w.fate(key))).toMatchObject({ verdict: 'applied' });
    });
  }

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

  it('sends nothing of an earlier enrollment’s after the machine is enrolled anew under another org', async () => {
    const w = await world();
    const press = await w.press();
    w.hub.fault('answers', 'drop');
    const d = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 }, pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.kind.count('door') === 1, 'the door run');
    await d.idle();
    expect(w.fate(press.key)).toEqual({ key: press.key, state: 'handed' });
    const reads = w.kind.reads;
    // `enroll --replace` under another org: its files moved aside, the engine told
    const state = d.state.current;
    state.claimRecords({ org: 'org-next', hub: 'https://hub.test', recoveryPub: 'recovery-two' }, Date.now());
    state.setEnrollment({ ...state.enrollment!, org: 'org-next' });
    state.setOrg({ ...state.org!, org: 'org-next', pinned: { roots: ['root'], recoveryPub: 'recovery-two' } });
    d.engine.enrollmentChanged();
    w.hub.forgetPresses(); // the new org's hub holds none of the old one's presses
    const before = w.hub.calls('answers').length;
    d.connect();
    await until(() => w.hub.calls('presses').length >= 2 && w.kind.reads > reads, 'the new link swept and read');
    await d.idle();
    expect(w.hub.calls('answers').slice(before)).toEqual([]);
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

  for (const [name, setUp] of [
    ['a file the hub does not have', () => 'd'.repeat(64)],
    [
      'a file whose bytes are not its name’s',
      (w: Awaited<ReturnType<typeof world>>) => {
        const sha = 'e'.repeat(64);
        w.hub.serveWrong(sha, 'not these bytes');
        return sha;
      },
    ],
  ] as const) {
    it(`${name} ends the press file-missing, with no door`, async () => {
      const w = await world();
      const { key } = await w.press({ bytes: [setUp(w)] });
      w.start().connect();
      await until(() => answered(w.fate(key)), 'the press answered');
      expect(refusal(w.fate(key))).toMatchObject({ refusal: 'file-missing' });
      neverPastTheCheck(w);
    });
  }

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

  it('hands nothing over from a sweep whose link ended while its judgment was suspended, though a new link is fresh', async () => {
    const w = await world();
    const { key } = await w.press();
    const d = w.start();
    // the second admission is the door's judgment: the link ends and a new one is fresh before it answers
    w.kind.onAdmit = async (n) => {
      if (n !== 2) return;
      d.drop();
      d.connect();
      await until(() => d.engine.link()?.fresh === true, 'the new link fresh');
    };
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    // the door ran in the new link's sweep, after that sweep's own lookup, not in the old sweep's judgment again
    expect(w.kind.calls.slice(0, w.kind.calls.indexOf('door')).filter((c) => c === 'known')).toHaveLength(2);
    expect(w.kind.count('door')).toBe(1);
  });

  it('asks for no later page once the head has grown too old, and sweeps again from the first page once it is not', async () => {
    const w = await world();
    const first: Array<{ key: string }> = [];
    for (let i = 0; i < 64; i += 1) first.push(await w.press());
    const last = await w.press();
    w.kind.doorWait = (press) => {
      if (press.key === first[0].key) w.m.tooOld = true; // the head ages while the first page is taken
      return true;
    };
    const d = w.start();
    d.connect();
    await until(() => w.kind.count('door') >= 1 && first.every((p) => w.fate(p.key)?.state === 'handed'), 'the first page handed', 15_000);
    await sleep(300);
    expect(w.hub.calls('presses')).toHaveLength(1);
    expect(w.fate(last.key)).toEqual({ key: last.key, state: 'waiting' });
    w.kind.doorWait = false;
    w.m.tooOld = false;
    await until(() => answered(w.fate(last.key)), 'the later press answered', 15_000);
    expect((w.hub.calls('presses')[1].body as { after: unknown }).after).toBeNull();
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

  it('sends the receipt as it was taken, though the kind changes the object it returned', async () => {
    const w = await world();
    w.kind.tamper = true;
    const press = await w.press();
    w.hub.fault('answers', 'lose'); // taken by the hub, its confirmation lost: sent again after the kind changed its object
    const d = w.start();
    d.connect();
    await until(() => answersNaming(w, press.key).length >= 2, 'the receipt sent again');
    await d.idle();
    const bodies = answersNaming(w, press.key).map((c) => (c.body as { answers: PressAnswer[] }).answers.find((a) => a.key === press.key));
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2 });
  });
});

describe('the review’s findings, second round (M3)', () => {
  it('hands nothing over while a replaced enrollment is written and its key not yet taken', async () => {
    const w = await world();
    await w.press();
    const d = w.start();
    // `enroll --replace` in the same org: the enrollment is written, then the key is imported before the engine is told
    let importDone!: () => void;
    const importing = new Promise<void>((resolve) => (importDone = resolve));
    let written = false;
    w.kind.onAdmit = async (n) => {
      if (n !== 1) return;
      const state = d.state.current;
      state.setEnrollment({ ...state.enrollment!, credentials: { clientId: 'id-two', clientSecret: 'word-two' } });
      written = true;
      void importing.then(() => d.engine.enrollmentChanged());
    };
    d.connect();
    await until(() => written, 'the new enrollment written while the press is judged');
    await sleep(300);
    expect(w.kind.calls.filter((c) => c !== 'admit')).toEqual([]);
    importDone();
    await d.idle();
    expect(w.kind.calls.filter((c) => c !== 'admit')).toEqual([]);
    expect(w.hub.calls('answers')).toEqual([]);
  });

  it('takes a kind’s wait on `admit` as its own `kind-wait`, whatever word it gives, `moved` among them', async () => {
    const w = await world();
    const { key } = await w.press();
    w.kind.admitWait = 'moved';
    // the sweep's own retry far off, so the one judgment seen is the sweep's and not the retry's
    const d = w.start({ timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.kind.count('admit') >= 1, 'the press judged');
    await d.idle();
    // not the check's own `moved`: nothing is judged again at once
    expect(w.kind.count('admit')).toBe(1);
    w.kind.admitWait = 'lighthouse-keeper-rota'; // a plain word that is a record's content
    d.engine.asked(w.hub.ask({ presses: true })); // the relay asks again on the same link
    await until(() => w.kind.count('admit') >= 2, 'the press judged again');
    await d.idle();
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    const said = d.lines.join('\n');
    expect(said).toContain(`press ${key} waits (kind-wait)`);
    expect(said).not.toContain('lighthouse');
    expect(said).not.toContain('(moved)');
  });

  it('refuses a receipt that is not plain JSON rather than mending it', async () => {
    const w = await world();
    const { key } = await w.press();
    w.kind.receiptGiven = { verdict: 'applied', revision: Number.POSITIVE_INFINITY };
    const d = w.start();
    d.connect();
    await until(() => w.kind.count('door') === 1, 'the door ran');
    await d.idle();
    expect(answersNaming(w, key)).toEqual([]);
    expect(d.lines.some((l) => l.includes(`gave press ${key} a receipt the hub does not take`))).toBe(true);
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

  it('starts no sweep once another enrollment is written', async () => {
    const w = await world();
    await w.press();
    w.kind.doorWait = true; // the press waits on its door, so the sweep is tried again later
    const d = w.start({ timing: { pressRetry: LATER } });
    d.connect();
    await until(() => w.kind.count('door') === 1, 'the first sweep reached the door');
    await d.idle();
    written(d);
    const seen = w.hub.seen.length;
    await sleep(900); // the sweep's retry comes in the window
    expect(w.hub.seen.length).toBe(seen);
    expect(w.kind.count('door')).toBe(1);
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

  it('settles a lookup the link ended under, its error handled with nothing of it logged', async () => {
    const w = await world();
    await w.press();
    const d = w.start();
    let dropped = false;
    w.kind.onKnown = async () => {
      d.drop();
      dropped = true;
      await sleep(20);
    };
    w.kind.knownThrows = 'the lighthouse keeper rota';
    d.connect();
    await until(() => dropped, 'the link ended while the lookup ran');
    await d.idle();
    await sleep(100);
    expect(d.lines.join('\n')).not.toContain('lighthouse');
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

describe('the branch re-review (M3)', () => {
  it('holds back a colliding key the moment its page comes, though a press before it waits at its door', async () => {
    const w = await world();
    const first = await w.press();
    w.hub.fault('answers', 'fail'); // the receipt stays unconfirmed; its retry comes 250 ms on
    const d = w.start({ timing: { answerRetry: { firstMs: 250, capMs: 250 } } });
    d.connect();
    await until(() => w.hub.calls('answers').length === 1 && w.kind.count('door') === 1, 'the door ran and the answer failed');
    // a page whose first press waits at its door and whose second is another press under the answered key
    let open!: () => void;
    const shut = new Promise<void>((resolve) => (open = resolve));
    w.kind.onDoor = () => shut;
    w.hub.forgetPresses();
    await w.press();
    w.put(await w.sign({ key: first.key, record: 't2' }));
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => w.kind.count('door') === 2, 'the first press of the page at its door');
    await sleep(500); // the answers' retry comes while it waits
    expect(answersNaming(w, first.key)).toEqual([]);
    open();
    await d.idle();
    expect(answersNaming(w, first.key)).toEqual([]);
  });

  it('releases no key held back when the sweep’s link ended before its end', async () => {
    const w = await world();
    const first = await w.press();
    w.hub.fault('answers', 'fail');
    const d = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.hub.calls('answers').length === 1 && w.kind.count('door') === 1, 'the door ran and the answer failed');
    await d.idle();
    // a sweep sees another press under the key: held back
    w.hub.forgetPresses();
    w.put(await w.sign({ key: first.key, record: 't2' }));
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => d.lines.some((l) => l.includes(`another press under the answered key ${first.key}`)), 'the other press seen');
    await d.idle();
    const heldBack = () => (JSON.parse(fs.readFileSync(join(w.stateDir, 'store-answered.json'), 'utf8')) as { presses: Record<string, { heldBack?: true }> }).presses[first.key]?.heldBack;
    expect(heldBack()).toBe(true);
    // the next sweep would release it, but its link ends while it sends its page's answers
    w.hub.forgetPresses();
    await w.press();
    const held = w.hub.hold('answers');
    d.engine.asked(w.hub.ask({ presses: true }));
    await held.reached;
    d.drop();
    held.release();
    await d.idle();
    await sleep(100);
    expect(heldBack()).toBe(true);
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

  it('refuses a kind that takes files and cannot say what its door first answered', async () => {
    const w = await world();
    const files: StoreKind = {
      name: 'files',
      form: 'whole',
      stamp: async () => null,
      watch: () => () => {},
      read: async () => null,
      stub: () => ({ title: '', state: '' }),
      open: async () => null,
      admit: async () => ({ ok: false, wait: 'never asked' }),
      stage: async () => ({ ok: true }),
      door: async () => ({ is: 'wait', why: 'never asked' }),
    };
    expect(() => daemon(w.stateDir, w.hub, [files])).toThrow(/takes files and cannot say what its door first answered/);
  });
});

describe('MAWS #1074: a kind’s launch look asks the engine’s judgment last (`DoorContext.holds()`)', () => {
  const moves: Array<[string, (w: Awaited<ReturnType<typeof world>>, d: ReturnType<Awaited<ReturnType<typeof world>>['start']>) => void, { refusal: string; detail?: string }]> = [
    [
      'the link’s `sites` drop the press’s site',
      (w, d) => {
        w.hub.sites = [];
        d.engine.asked(w.hub.ask());
      },
      { refusal: 'not-proven', detail: 'origin' },
    ],
    ['the press passes 30 days', (w) => void (w.m.offset = 31 * DAY_MS), { refusal: 'too-old' }],
  ];
  for (const [what, move, refused] of moves) {
    it(`a browser press is not launched where ${what} between its judgment and its launch: it waits, and judged again it is refused`, async () => {
      const w = await world();
      const press = await w.signer.certified({ key: nextKey('press-key'), kind: w.kind.name, record: 't1', bytes: [], lines: [{ key: nextKey('line-key'), act: 'done', revision: 1 }] });
      w.put(press);
      const d = w.start();
      w.kind.beforeLaunch = () => move(w, d); // during the door's own awaits, after the step that handed it over
      d.connect();
      await until(() => JSON.stringify(refusal(w.fate(press.key))) === JSON.stringify(refused), 'the press refused once judged again');
      expect(refusal(w.fate(press.key))).toEqual(refused);
      expect(w.kind.count('door')).toBe(1);
      expect(w.kind.applied).toEqual({});
      expect(w.kind.held('t1')?.revision).toBe(1);
    });
  }

  it('a browser press whose judgment still holds at its launch is launched', async () => {
    const w = await world();
    const press = await w.signer.certified({ key: nextKey('press-key'), kind: w.kind.name, record: 't1', bytes: [], lines: [{ key: nextKey('line-key'), act: 'done', revision: 1 }] });
    w.put(press);
    const d = w.start();
    w.kind.beforeLaunch = () => {};
    d.connect();
    await until(() => answered(w.fate(press.key)), 'the press answered');
    expect(receipt(w.fate(press.key))).toEqual({ verdict: 'applied', revision: 2 });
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
