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
// A request that differs fails the test with its name; the lines walked are printed only then.
//
// Beside the differential, V1's rule as a word: on a sheet's name, and on the query of a sheet's put, a caller short of
// ownership hears `class` or a word from its input alone, or the machine's `unavailable`; never `grade`, never the
// policy's or the assertion's words. What the class hears where a binding cannot be read, or once ownership is lost while
// a request waits on the machine, is sheet-class.test.ts'.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopSheetWorlds } from './sheet-world';
import { compare, KINDS, openWalk, printOnFailure, routesAsDecided, S, traceOwners, type Walk, walkCallers, wordsShortOfOwnership } from './sheet-walk';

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

  // the requests the first walk found reaching anything, walked again
  it('reads alike with a sheet and with the same sheet changing', { timeout: 180_000 }, async () => {
    const which = reaching.get(kind.kind);
    if (which === undefined) throw new Error('the first walk of this kind did not run');
    traceOwners();
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const changing of [false, true]) {
      const k = await openWalk(kind, true);
      walks.push(k);
      await walkCallers(k, kind, which, changing);
      await k.close();
    }
    compare(walks[0]!, walks[1]!, 'a sheet against the same sheet changing');
    for (const k of walks) wordsShortOfOwnership(k);
  });
});
