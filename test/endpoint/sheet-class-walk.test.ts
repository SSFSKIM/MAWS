// The walk (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4; B4, B17): nothing a
// `web-cards` caller can observe depends on a sheet of a session its member does not own. Two worlds that differ only in
// such a sheet (none against one with open questions; one that stands against the same one changing as the walk goes)
// are walked by the same phone, with the same requests in the same order, and the whole of what the phone and the
// machine saw is compared, from the phone's admission to its channel's close (sheet-walk.ts): every message the phone
// received, every request the machine's services were asked, every read of the index's bindings and of sminos's
// records, and each read of the machine's owners. A path's time is what it asks and reads, so it is compared as that
// sequence; no clock is asserted.
//
// The requests are built from the tables, not from a list, each with an input its row's step 2 takes: every key of the
// offer table as a call and as an act (sealed with the phone's real assertion), the five sheet names no row offers by
// name, a query on every executor of an operation nobody sent, another member's put on the session, the phone's own put
// on it from when it owned it, and its put on a session it owns; every feed of the table as a `sub`, both views on both
// lanes, and a schema-valid `streamOpen` of every stream kind. Each request's route through authorization's first
// steps is asserted from the tables: a row outside the class's set is `class` at step 3 (or a step-1 or step-2 word its
// row gives every caller), one in it is decided past that step. The callers: a member who holds nothing on the
// session, one for whom it is listed, one who views it, one who converses, one who holds the most a share gives
// (`approve`: `manage` comes by ownership alone), and the same requests naming an id no record names and an id that is
// no session id.
//
// Every request is walked with the bindings ready. Under each fault (the bindings not ready, `sheet.session` or
// `sheet.cards` rejecting, `sheet.cardsBody` unable to verify the record, the session's binding read throwing after the
// readiness held, the machine answering `timeout`) the walk takes the requests that read anything of the machine, the
// bindings or the records in the first walk, after the phone's own sheet is read under it, so a fault only an owner's
// read meets fires too; each fault is shown to have fired in each world. A request that differs fails the test with its
// name; the lines walked are printed only then.
//
// Beside the differential, V1's rule as a word: on a sheet's name, and on the query of a sheet's put, a caller short of
// ownership hears `class` or a word from its input alone, or the machine's `unavailable`; never `grade`, never the
// policy's or the assertion's words. Ownership lost while a request waits on the machine (held there, its read made to
// fail or not) is `class` at the hand-over, the same with the sheet and without. The door the phone's own cards state
// is the same whether another member's sheet was read before them on a machine that never located it. And the other
// direction: an owner's whole transcript on its own session is the same whether another member's session beside it has
// a sheet that appears, changes and goes, or none.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ChannelMessage } from 'org-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetService } from '../../src/services/sheet/service';
import { asked, closedAnswered, rewriteState, seedRecord } from '../support/sheet-records';
import { sheetOrg, stopSheetWorlds, type Held } from './sheet-world';
import {
  admitted,
  answer,
  AT,
  blind,
  bound,
  CAPABLE,
  CARDS,
  cardsUntilEnded,
  compare,
  CONDITIONS,
  doorLocated,
  HIDDEN_SETTLE_MS,
  kindOf,
  KINDS,
  MINE,
  openWalk,
  printOnFailure,
  README,
  routesAsDecided,
  S,
  session,
  sleep,
  traceOwners,
  tracedWorld,
  untraced,
  Walk,
  walkCallers,
  walkCapable,
  walkOwn,
  within,
  wordsShortOfOwnership,
} from './sheet-walk';

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSheetWorlds();
});

/** Per kind, the requests the first walk found reading anything of the machine, the bindings or the records. */
const reaching = new Map<string, Set<string>>();

describe.each(KINDS)('a $kind session’s sheet the phone’s member does not own (B4, B17)', (kind) => {
  it('every request of the tables reads alike with no sheet and with one, for every caller short of ownership, each on its route', { timeout: 300_000 }, async () => {
    traceOwners();
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    const inboxes: string[][] = [];
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden);
      walks.push(k);
      await walkCallers(k, kind, null, null);
      inboxes.push(k.w.inbox(S).map((line) => line.key));
      await k.close(); // one world at a time: nothing of one is said in the other's trace
    }
    const [x, y] = walks as [Walk, Walk];
    compare(x, y, 'no sheet against a sheet with open questions');
    const found = new Set<string>();
    for (const k of walks) for (const segment of k.segments) if (segment.trace.length > 0) found.add(segment.label.slice(segment.label.indexOf(': ') + 2));
    reaching.set(kind.kind, found);
    // the walk reached past the class's own step: the sheet's rows, its query and the cards
    for (const label of ['call sheet.body', 'act sheet.put', 'query machine: another member’s put on the session', 'sub cards lane A']) expect(found, label).toContain(label);
    for (const k of walks) {
      wordsShortOfOwnership(k);
      routesAsDecided(k);
      expect(k.segments.at(-1)?.label).toBe('teardown');
      expect(k.segments.at(-1)?.word, 'the channel closed as the world stopped').not.toBe('not closed');
    }
    // no line reached the hidden session's inbox from the phone: its owner's alone, where it has a sheet
    expect(inboxes).toEqual([[], ['desk-0000a001']]);
  });

  // the first walk is the bindings ready over no sheet against a sheet; the rest walk the requests it found reaching
  const pairs: Array<[string, (typeof CONDITIONS)[number] | null, boolean]> = [['the bindings ready', null, true], ...CONDITIONS.flatMap((c): Array<[string, (typeof CONDITIONS)[number], boolean]> => [[c.what, c, false], [c.what, c, true]])];
  for (const [what, condition, changing] of pairs) {
    const pair = changing ? 'a sheet against the same sheet changing' : 'no sheet against a sheet';
    it(`reads alike under ${what}: ${pair}`, { timeout: 180_000 }, async () => {
      const which = reaching.get(kind.kind);
      if (which === undefined) throw new Error('the first walk of this kind did not run');
      traceOwners();
      const walks: Walk[] = [];
      printOnFailure(() => walks);
      for (const hidden of [false, true]) {
        const k = await openWalk(kind, changing || hidden);
        walks.push(k);
        condition?.apply(k);
        if (condition !== null) await walkOwn(k);
        await walkCallers(k, kind, which, changing ? hidden : null);
        await k.close();
      }
      compare(walks[0]!, walks[1]!, `${pair}, ${what}`);
      for (const k of walks) wordsShortOfOwnership(k);
      // each fault fired, in each world
      if (condition !== null) for (const [i, k] of walks.entries()) for (const fault of condition.fires) expect(k.fired.get(fault) ?? 0, `world ${i}: ${fault}`).toBeGreaterThan(0);
    });
  }

  it('is `class` at the hand-over to a member who lost the session while its request waited on the machine, its read failing or not, alike with no sheet and with one (V2)', { timeout: 180_000 }, async () => {
    traceOwners();
    type Fail = 'none' | 'rejects' | 'not fresh' | 'binding throws';
    type Scene = { what: string; hold: [string, number]; fail: Fail[]; word: string; run(k: Walk, tag: string): Promise<string> };
    const SCENES: Scene[] = [
      { what: 'a body on its way', hold: ['sheet.cardsBody', 1], fail: ['none', 'rejects', 'not fresh', 'binding throws'], word: 'class', run: (k) => k.call('sheet.body', { session: S, of: { ref: README } }) },
      { what: 'a put at its admission', hold: ['sheet.session', 2], fail: ['none', 'binding throws'], word: 'class', run: (k) => k.act('sheet.put', { session: S, lines: [answer('desk-0000h001')], bound: blind('desk-0000h001') }) },
      { what: 'a put whose door was asked', hold: ['machine.op', 1], fail: ['none', 'rejects', 'binding throws'], word: 'accepted unknown class', run: (k) => k.act('sheet.put', { session: S, lines: [answer('desk-0000h002')], bound: blind('desk-0000h002') }) },
      { what: 'the query of its put', hold: ['sheet.session', 2], fail: ['none', 'binding throws'], word: 'refused class', run: (k) => k.query('machine', k.ops.formerly) },
      // the cards' removal is judged from the record alone (`recheck`), so no binding read is there to throw
      { what: 'its cards and their sheet part', hold: ['sheet.cards', 1], fail: ['none', 'rejects'], word: 'removed', run: (k, tag) => cardsUntilEnded(k, kind.sub(S), tag) },
    ];
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden);
      walks.push(k);
      const { A, B } = k.org;
      const verified = k.w.service.readVerified;
      const verifiedBody = k.w.service.verifiedBody; // C8 (M4's fix round): a phone's body comes of its own verified read
      for (const [n, scene] of SCENES.entries()) {
        for (const fail of scene.fail) {
          kind.place(k.w, S, { owners: [B] });
          await k.quiet(50);
          const [name, nth] = scene.hold;
          const held: Held = k.w.hold(name, nth);
          let fired = false;
          if (fail === 'rejects') k.w.rejects.add(name);
          if (fail === 'not fresh') {
            (k.w.service as { readVerified: SheetService['readVerified'] }).readVerified = async () => {
              fired = true;
              return { fresh: false };
            };
            (k.w.service as { verifiedBody: SheetService['verifiedBody'] }).verifiedBody = async () => {
              fired = true;
              return { fresh: false };
            };
          }
          const throwsBefore = k.fired.get('binding throws') ?? 0;
          await k.step(`${scene.what}, ${fail}`, async () => {
            const word = scene.run(k, `held-${n}-${fail.replace(' ', '-')}`);
            await within(held.reached, `${name} reached the machine`);
            kind.place(k.w, S, { owners: [A] });
            if (fail === 'binding throws') k.w.index.endpointFails = true;
            held.release();
            try {
              return await word;
            } finally {
              k.w.index.endpointFails = false;
              // the rejection, asked once, was taken by the held request
              if (fail === 'rejects') fired = !k.w.rejects.has(name);
              k.w.rejects.delete(name);
            }
          });
          if (fail === 'not fresh') Object.assign(k.w.service, { readVerified: verified, verifiedBody });
          if (fail === 'binding throws') fired = (k.fired.get('binding throws') ?? 0) > throwsBefore;
          expect(k.segments.at(-1)!.word, `${scene.what}, ${fail}`).toBe(scene.word);
          if (fail !== 'none') expect(fired, `${scene.what}: the fault ${fail} fired`).toBe(true);
        }
      }
      // nothing of the hidden sheet reached the phone in any of it: no part, no body
      for (const segment of k.segments) for (const m of segment.messages) expect(m.t === 'snap' && String((m as { body?: unknown }).body).includes('"sheet"'), segment.label).toBe(false);
      await k.close();
    }
    compare(walks[0]!, walks[1]!, 'ownership lost while held', true);
  });

  it('states the same door on its own cards whether another member’s sheet was read first, on a machine whose door was never located (N23)', { timeout: 120_000 }, async () => {
    traceOwners();
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden, { cold: true });
      walks.push(k);
      expect(k.w.service.door(), 'the door before the walk').toEqual({ known: false });
      // another member reads its own session's sheet, which exists in one world alone, and the door it locates there
      await k.step('another member reads its own sheet', async () => {
        await k.a.whole(S);
        if (hidden) await doorLocated(k.w);
        await sleep(HIDDEN_SETTLE_MS);
        await k.quiet(100);
        return 'read';
      });
      await k.step('its own cards opened', () => k.cards({ lane: 'A', id: MINE }, 'own-cards'));
      expect(k.phone.part('own-cards').whole, 'the door its own cards state').toMatchObject({ session: MINE, door: { known: true, available: true } });
      await k.step('its own cards closed', () => k.unsub('own-cards'));
      await k.close();
    }
    compare(walks[0]!, walks[1]!, 'the door first located by another member’s read, or by its own');
  });

  it('is `class` at the class’s step for the requests a phone without their capabilities cannot send, from one that lists them, alike with no sheet and with one', { timeout: 120_000 }, async () => {
    traceOwners();
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden, { capabilities: CAPABLE });
      walks.push(k);
      await walkCapable(k, kind);
      await k.close();
    }
    compare(walks[0]!, walks[1]!, 'the capable phone’s requests, no sheet against a sheet');
  });
});

describe.each([kindOf('A', false), kindOf('B', false)])('an owner’s own $kind session beside another member’s sheet (the other direction)', (kind) => {
  it('reads its own sheet, cards, body, put and query alike whether the other session has a sheet that appears, changes and goes, or none', { timeout: 120_000 }, async () => {
    traceOwners();
    const OWN = session(0x9b1);
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      untraced();
      const org = await sheetOrg();
      const w = await tracedWorld();
      seedRecord(w.home, 'references', 'before', OWN);
      kind.place(w, OWN, { owners: [org.B] });
      kind.place(w, S, { owners: [org.A], access: 'private' });
      const phone = await w.open(org.bw, org.B, CARDS);
      const admission = await admitted(phone);
      const [mac, a] = [await w.open(org.b1, org.B), await w.open(org.a1, org.A)];
      expect(await mac.whole(OWN)).toMatchObject({ ok: true });
      await doorLocated(w);
      const none = () => phone.device.action({ machine: w.ref, action: 'sheet.put', args: {} });
      const k = new Walk(w, phone, org, { unknown: none(), others: none(), formerly: none(), own: none() }, a);
      k.segments.push(admission);
      walks.push(k);
      await k.quiet(300);
      // the other session's sheet changes in one world alone; what its owner does is done in both
      const other = (what: string, change: () => void | Promise<void>, both = false) =>
        k.step(`the other session: ${what}`, async () => {
          if (hidden || both) await change();
          await sleep(HIDDEN_SETTLE_MS);
          return 'waited';
        });
      await other('its sheet appears', () => void seedRecord(w.home, 'references', 'before', S));
      const lines = [answer('desk-0000o001')];
      const put = await phone.seal(phone.putAction(OWN, lines, {}, await bound(w, OWN, lines)));
      await k.step('a put on its own sheet', async () => {
        const from = phone.inbox.length;
        await phone.channel.send({ t: 'act', action: put } as ChannelMessage);
        const done = await k.answer<{ outcome: { state: string } }>(from, (x) => x.t === 'done' && x.opId === put.opId);
        await k.quiet(300);
        return `done ${done.outcome.state}`;
      });
      await other('a question is added', () => rewriteState(w.home, S, asked('Another question beside?', AT, 'toolu_01Beside01')));
      await k.step('the query of its put', () => k.query('machine', put));
      const cards = 'own-cards';
      await k.step('its cards opened', () => k.cards(kind.sub(OWN), cards));
      await other('its owner answers from a Mac', async () => void (await a.put(S, [answer('desk-0000a101')])), true);
      await k.step('a body of its own sheet', () => k.call('sheet.body', { session: OWN, of: { ref: README } }));
      await k.step('its own sheet gains a question', async () => {
        rewriteState(w.home, OWN, asked('A question of its own?', AT, 'toolu_01Own00001'));
        await k.quiet(300);
        return 'changed';
      });
      await other('a question is answered', () => rewriteState(w.home, S, closedAnswered('q2', ['No'], 'desk-0000a102', AT)));
      await k.step('a lookup the class may not name', () => k.call('sheet.lookup', { session: OWN, keys: ['desk-0000o001'], ids: [] }));
      await other('its sheet goes', () => rmSync(join(w.home, 'sheet', S), { recursive: true, force: true }));
      await k.step('its cards, still open', async () => {
        await k.quiet(300);
        return phone.ended(cards) ?? 'open';
      });
      expect(phone.part(cards).whole).toMatchObject({ session: OWN, exists: true });
      expect(JSON.stringify(phone.part(cards).whole)).toContain('A question of its own?');
      expect(phone.ended(cards)).toBeNull();
      await k.close();
    }
    compare(walks[0]!, walks[1]!, 'another member’s sheet beside');
  });
});
