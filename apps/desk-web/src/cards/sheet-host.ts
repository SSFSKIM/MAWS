// The phone's SheetHost (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q6,
// V7, V8, V23; the composite's §6, "What it writes" and "The sheet on the cards screen"): what the app's components ask of
// a surface, answered over the machine's sealed channel, and only where the endpoint listed `rl2.sheet-cards` (an older
// one is asked nothing of the sheet). `by: 'desk'`; no paste (`saveImage`) and no file control (`openFile`): a reference's
// file lives on the Mac.
//
// A Send is one act, `sheet.put`, under one passkey assertion over the action's digest, which covers the lines and their
// bound: for each answer and each dismissal, the question's id, revision and digest as the person saw it when they
// pressed (`shown`, captured at the press: a question rewritten before the call is made does not move the bound); a Send
// held to be sent again keeps the bound it was first sent with. Its entry is in storage, with the act's operation,
// before the act's bytes leave (sheet-memory.ts, `markSend`), and only while the memory still holds it; nothing is
// written under a pairing forgotten while the act was in flight, in this tab or another (`scopeLive`), and such a
// pairing's sheet asks the channel nothing more. Its fate: the `ack` and the `done` (`ACK_MS`, `SHEET_DONE_MS`); a
// `done` that does not say, a missing word or a closed channel is asked by the act's query (`executor: 'machine'`)
// every two seconds for at most `SHEET_QUERY_MS`, which needs no assertion; only then is the Send held to be sent again.
// A reload's Send in the air is settled the same way (`settleStored`). What the door said of each key is stored
// (`storeVerdicts`): the phone has no lookup. Every message a result carries is the reason alone: the components draw
// their own "Not sent." above it.
//
// A body is the sealed call `sheet.body` of a captured reference (`{ref}`), parsed as a remote body; anything else (an
// upload's preview, a long answer's text file: the phone fetches neither) is drawn as gone, and nothing is asked.
import { base64urlEncode, type ChannelMessage, type DeviceIdentity } from 'org-protocol';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetBound } from '@shared/sheet/bound';
import { SheetPutResultSchema, type SheetLine, type SheetPutResult, type SheetQuestion } from '@shared/sheet/model';
import { RemoteSheetBodySchema, type RemoteSheetBody } from '@shared/sheet/view';
import type { SheetHost } from '../../../../src/renderer/src/sheet';
import { ACK_MS, seal, type Assert, type Operation } from './answers';
import type { MachineChannel } from './client';
import { markSend, readSend, scopeLive, storeVerdicts, type SheetScope } from './sheet-memory';
import { refusedReason, SHEET_CARDS_WORDS } from './sheet-words';

/** How long a Send waits for its `done` before it asks: the machine's own bound on a put (25 s) and a margin. */
export const SHEET_DONE_MS = 40_000;
/** How long a Send's fate is asked for, and how often. */
export const SHEET_QUERY_MS = 60_000;
export const SHEET_QUERY_EVERY_MS = 2_000;
/** How long a body's call waits for its result. */
export const SHEET_BODY_MS = 30_000;
/** The capability both sides list for the phone's sheet. */
export const SHEET_CARDS = 'rl2.sheet-cards';

export type DeskSheetDeps = {
  identity: DeviceIdentity;
  /** The machine's ref, which an act names. */
  machine: string;
  /** The channel the session's cards come over now; null while there is none. */
  channel(): MachineChannel | null;
  assert: Assert;
  /** Where a session's memory is kept. */
  scope(session: string): SheetScope;
  /**
   * The questions of `lines` as the person saw them when they pressed (by id; a question shown as a stub, or not shown,
   * absent); null when no press of these lines was seen.
   */
  shown(session: string, lines: readonly SheetLine[]): ReadonlyMap<string, SheetQuestion> | null;
  storage?: Storage | null;
  open?: (url: string, target: string, features: string) => unknown;
  now?: () => number;
  timing?: { ackMs?: number; doneMs?: number; queryMs?: number; queryEveryMs?: number; bodyMs?: number };
};

export type DeskSheetHost = SheetHost & {
  /** The Send stored for `session`, its fate asked by its act's query (a reload's Send in the air). */
  settleStored(session: string): Promise<SheetPutResult>;
};

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** 'desk-' and 26 characters of base32 from 16 random bytes. */
export function newDeskKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return `desk-${out}`;
}

/** Whether the endpoint on `channel` listed the phone's sheet. */
export const sheetCardsOn = (channel: MachineChannel | null): channel is MachineChannel => channel !== null && !channel.closed && channel.peer.capabilities.includes(SHEET_CARDS);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const sameKeys = (a: readonly SheetLine[], b: readonly SheetLine[]) => a.length === b.length && a.every((line, i) => line.key === b[i]!.key);

const failed = (message: string): SheetPutResult => ({ ok: false, why: 'failed', message });
const refused = (message: string): SheetPutResult => ({ ok: false, why: 'refused', message });

/** The first message `match` takes on `channel` within `ms`, or null (timed out, or the channel closed). */
function next(channel: MachineChannel, match: (message: ChannelMessage) => boolean, ms: number): Promise<ChannelMessage | null> {
  return new Promise((resolve) => {
    const finish = (message: ChannelMessage | null) => {
      clearTimeout(timer);
      off();
      offClose();
      resolve(message);
    };
    const off = channel.onMessage((message) => match(message) && finish(message));
    const offClose = channel.onClose(() => finish(null));
    const timer = setTimeout(() => finish(null), ms);
  });
}

export function deskSheetHost(deps: DeskSheetDeps): DeskSheetHost {
  const now = deps.now ?? Date.now;
  const storage = deps.storage;
  const timing = { ackMs: ACK_MS, doneMs: SHEET_DONE_MS, queryMs: SHEET_QUERY_MS, queryEveryMs: SHEET_QUERY_EVERY_MS, bodyMs: SHEET_BODY_MS, ...deps.timing };

  /** A ledger's outcome (`done`'s, or a query's `done`) as the door's result; null where it says nothing yet. */
  const resultOf = (scope: SheetScope, outcome: unknown): SheetPutResult | null => {
    if (!isObject(outcome)) return null;
    if (outcome.state === 'done') {
      const read = SheetPutResultSchema.safeParse(outcome.result);
      if (!read.success) return failed(SHEET_CARDS_WORDS.sent.noWord);
      if (read.data.ok) storeVerdicts(scope, read.data.results, { storage, now: now() });
      return read.data;
    }
    if (outcome.state === 'failed') return failed(SHEET_CARDS_WORDS.sent.noWord);
    if (outcome.state === 'refused') return typeof outcome.reason === 'string' && outcome.reason === 'unavailable' ? failed(refusedReason('unavailable')) : refused(refusedReason(typeof outcome.reason === 'string' ? outcome.reason : 'class'));
    return null; // `unknown`, `in-progress`: the query says
  };

  /** The act's fate asked by its query, every `queryEveryMs` for at most `queryMs`, on the channel as it is or as it opens again. */
  const query = async (scope: SheetScope, opId: string, opCreated: string): Promise<SheetPutResult> => {
    const until = now() + timing.queryMs;
    while (now() < until) {
      // Forgotten meanwhile (here or in another tab): its fate is asked no more
      if (!scopeLive(scope, storage)) return refused(SHEET_CARDS_WORDS.sent.notHeld);
      const asked = now();
      const channel = deps.channel();
      if (sheetCardsOn(channel)) {
        const answer = next(channel, (m) => m.t === 'queried' && m.opId === opId, timing.queryEveryMs);
        channel.send({ t: 'query', opId, opCreated, executor: 'machine' }).catch(() => {});
        const queried = (await answer) as (ChannelMessage & { state?: unknown; reason?: unknown; outcome?: unknown }) | null;
        if (queried !== null) {
          if (queried.state === 'done') {
            const result = resultOf(scope, queried.outcome);
            if (result !== null) return result;
          } else if (queried.state === 'refused') return refused(refusedReason(typeof queried.reason === 'string' ? queried.reason : 'class'));
          else if (queried.state === 'not-received') return failed(SHEET_CARDS_WORDS.sent.noWord);
          else if (queried.state === 'expired') return failed(SHEET_CARDS_WORDS.sent.expired);
          // `in-progress`, `unavailable`: asked again
        }
      }
      const wait = asked + timing.queryEveryMs - now();
      if (wait > 0) await sleep(wait);
    }
    return failed(SHEET_CARDS_WORDS.sent.noWord);
  };

  /** Sends the sealed act and reads its `ack` and `done`: the result, or null where the query must say. */
  const exchange = (channel: MachineChannel, scope: SheetScope, action: Awaited<ReturnType<typeof seal>>): Promise<SheetPutResult | null> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (result: SheetPutResult | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(ackTimer);
        clearTimeout(doneTimer);
        off();
        offClose();
        resolve(result);
      };
      const off = channel.onMessage((message) => {
        if (message.opId !== action.opId) return;
        if (message.t === 'ack') {
          if (message.state === 'refused') {
            const reason = typeof message.reason === 'string' ? message.reason : 'class';
            return finish(reason === 'unavailable' ? failed(refusedReason(reason)) : refused(refusedReason(reason)));
          }
          clearTimeout(ackTimer);
        } else if (message.t === 'done') finish(resultOf(scope, message.outcome));
      });
      const offClose = channel.onClose(() => finish(null));
      const ackTimer = setTimeout(() => finish(null), timing.ackMs);
      const doneTimer = setTimeout(() => finish(null), timing.doneMs);
      channel.send({ t: 'act', action }).catch(() => finish(null));
    });

  /** The bound of `lines` from the questions as the press saw them, or null where a line's question was not shown whole. */
  const boundOf = async (shown: ReadonlyMap<string, SheetQuestion> | null, lines: readonly SheetLine[]): Promise<SheetBound[] | null> => {
    const bound: SheetBound[] = [];
    for (const line of lines) {
      if (line.kind === 'retract') continue;
      const question = line.id === undefined ? undefined : shown?.get(line.id);
      if (question === undefined) return null;
      bound.push({ key: line.key, id: question.id, revision: question.revision, digest: await questionDigest(question) });
    }
    return bound;
  };

  return {
    by: 'desk',
    newKey: newDeskKey,
    async send(session, lines) {
      const scope = deps.scope(session);
      const shown = deps.shown(session, lines); // taken once, whichever bound the act carries
      const stored = readSend(scope, storage);
      const bound = stored !== null && stored.bound !== null && sameKeys(stored.lines, lines) ? stored.bound : await boundOf(shown, lines);
      if (bound === null) return refused(SHEET_CARDS_WORDS.sent.notShown);
      const at = now();
      const operation: Operation = {
        v: 1,
        org: deps.identity.org,
        machine: deps.machine,
        device: deps.identity.device,
        opId: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
        opCreated: new Date(at).toISOString(),
        action: 'sheet.put',
        args: { session, lines, ...(bound.length === 0 ? {} : { bound }) },
      };
      // The Send is kept, its act and bound with it, before anything leaves; a hold gone meanwhile is not made again
      const holding = readSend(scope, storage);
      if (!scopeLive(scope, storage) || holding === null || !sameKeys(holding.lines, lines)) return refused(SHEET_CARDS_WORDS.sent.notHeld);
      if (!markSend(scope, lines, { opId: operation.opId, opCreated: operation.opCreated, bound }, { storage, now: at })) return refused(SHEET_CARDS_WORDS.sent.noRoom);
      const channel = deps.channel();
      if (!sheetCardsOn(channel)) return failed(SHEET_CARDS_WORDS.sent.notConnected);
      let action: Awaited<ReturnType<typeof seal>>;
      try {
        action = await seal(operation, deps.assert, now());
      } catch {
        return refused(SHEET_CARDS_WORDS.sent.passkey);
      }
      // Forgotten while the passkey was asked, here or in another tab: nothing leaves
      if (!scopeLive(scope, storage)) return refused(SHEET_CARDS_WORDS.sent.notHeld);
      return (await exchange(channel, scope, action)) ?? query(scope, operation.opId, operation.opCreated);
    },
    async settleStored(session) {
      const scope = deps.scope(session);
      const stored = readSend(scope, storage);
      if (stored === null || stored.opId === null || stored.opCreated === null) return failed(SHEET_CARDS_WORDS.sent.noWord);
      return query(scope, stored.opId, stored.opCreated);
    },
    openLink: (url) => void (deps.open ? deps.open(url, '_blank', 'noopener,noreferrer') : window.open(url, '_blank', 'noopener,noreferrer')),
    async body(session, of): Promise<RemoteSheetBody> {
      const channel = deps.channel();
      if (!('ref' in of) || !sheetCardsOn(channel) || !scopeLive(deps.scope(session), storage)) return { kind: 'gone' };
      const id = base64urlEncode(crypto.getRandomValues(new Uint8Array(12)));
      const answer = next(channel, (m) => m.t === 'result' && m.id === id, timing.bodyMs);
      channel.send({ t: 'call', id, name: 'sheet.body', input: { session, of: { ref: of.ref } } }).catch(() => {});
      const result = (await answer) as (ChannelMessage & { ok?: unknown; output?: unknown }) | null;
      if (result === null || result.ok !== true) return { kind: 'gone' };
      const read = RemoteSheetBodySchema.safeParse(result.output);
      return read.success ? read.data : { kind: 'gone' };
    },
  };
}
