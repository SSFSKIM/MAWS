// Every order of a lane B session's draft events, up to a bound, through the renderer's queue (src/renderer/src/lane-b/
// remote-drafts.ts, driven as `rememberingRemoteDrafts` drives it for a machine that keeps drafts) and the machine's real
// index (`DraftStore` behind `session.drafts.*`'s handlers), so the draft path's interleavings are checked together
// rather than found one review at a time (P5 O8 M6a, the architect's ask in M6a's re-review). Each run starts as a
// composer opens on a remote session, whose kept draft holds two attachments: one past one
// answer's bound (a fitted read leaves it on the machine) and one that fits a read whole but not a save whose text has
// grown (M6a's last pass, L1). Then it plays its events, the composer saving what it holds (the attachments its last load
// gave it); then lets every act land (those out on time, then the late ones, then whatever the queue sends again once its
// retry is due), until nothing is out. Two invariants:
//   (i) the machine ends on the newest draft the person produced (the newest edit's text, or none after a clear);
//   (ii) both kept attachments are still there unless a clear was among the events (the only removal of one a device
//   didn't take off itself, ../../src/shared/sessions/draft-fit.ts).
//
// The alphabet: `edit` (the person types; the composer saves), `grow` (an edit whose text takes the draft past one act's
// bound), `clear` (a send, or Clear: the composer saves none), `read` (the composer opens again: a fitted read, or what
// this run holds unsaved), `deliver` (the oldest save out is answered as the machine took it, or refused stale),
// `timeout` (main answers the oldest save out `timeout` at its pending bound while the act goes on, remote.ts `settle`),
// and `late` (the oldest of those lands). An event with nothing to act on (a `deliver` or `timeout` with no save out, a
// `late` with none timed out) is skipped as the shorter order it equals.
// The bound: every order of up to five events over the seven (19,608 orders, of which 5,094 have something to act on at
// each event), for a member reader. The link's bound is made small here (2 KiB), so the attachments are small and the runs fast;
// the fitting itself is the production code. The drain answers every act out, so the runs say what holds once the link
// answers again, not while it never does.
//
// RW6 ("Two devices, one draft"): every order of up to four of those and two more, another device of the member's
// writing over what is kept (`theirs`) and sending or clearing it (`theirClear`), with at least one of the two in it.
// Then, whatever comes:
//   (iii) a draft the other device left is what is kept, until this window has shown it (a `read` that loads it); where
//   it sent or cleared the draft, what is kept is none or the newest typed here; and
//   (iv) the newest typed here outlives a quit: it is kept there, or was as the other device wrote or cleared (so that
//   device saw it). Only under a draft the other device left may it be this window's own instead, and past that draft's
//   clear until something is typed here again, since no one tells this window of the clear.
// RW12: an unattended retry against an intervening clear must also keep the newest words apart,
// with the quit guard. Even our own timed-out clear leaves an unidentifiable, machine-minted revision.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Reader } from '@shared/ipc/client';
import type { CommandName, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import { addressOf, bareOf } from '@shared/machine/address';
import { fakeBus, type FakeBus } from '../support/fake-bus';
import { summary } from '../support/index-fixture';
import { OTHER_MACHINE } from '../support/machine';
import { Index } from '../../src/services/index/index';
import { registerIndexHandlers } from '../../src/services/index/register';
import { resetReaderRows } from '../../src/renderer/src/lane-b/reader-rows';
import { UNREAD } from '../../src/renderer/src/composer/editor/unread';
import { draftStandsApart, loadRemoteDraft, resetRemoteDraftSaves, saveRemoteDraft, tookRemoteDraft, unsavedRemoteDraft } from '../../src/renderer/src/lane-b/remote-drafts';
import { useNotices } from '../../src/renderer/src/stores/notices';

vi.mock('@shared/ipc/schema/remote', async (original) => ({ ...(await original<object>()), REMOTE_INLINE_MAX_BYTES: 2048 }));

const EVENTS = ['edit', 'grow', 'clear', 'read', 'deliver', 'timeout', 'late'] as const;
const THEIRS = ['theirs', 'theirClear'] as const;
type Event = (typeof EVENTS)[number] | (typeof THEIRS)[number];
const MAX_EVENTS = 5;
const MAX_WITH_THEIRS = 4;
/** A member reader: the queue asks the same of an owner's draft, which the machine keeps in another table. */
const READER: Reader = 'b'.repeat(32);
/** Past one answer's bound: a read leaves it on the machine. */
const PDF = { id: 'kept-1', kind: 'document', name: 'paper.pdf', mediaType: 'application/pdf', bytes: 3000, data: 'A'.repeat(4000), persisted: true };
/** Fits a read whole, and a save, but not one with a grown text. */
const NOTE = { id: 'kept-2', kind: 'file', name: 'note.txt', mediaType: 'text/plain', bytes: 450, data: 'B'.repeat(600), persisted: true };
const GROWN = 'x'.repeat(1500);

const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const textOf = (draft: Draft | null | undefined): string | null => {
  const doc = draft?.doc as { content?: Array<{ content?: Array<{ text?: string }> }> } | null | undefined;
  return doc?.content?.[0]?.content?.[0]?.text ?? null;
};
const attachmentsOf = (draft: Draft | null): Array<{ id: string }> => (draft?.doc as { attrs?: { attachments?: Array<{ id: string }> } } | null)?.attrs?.attachments ?? [];
const attachmentIds = (draft: Draft | null): string[] => attachmentsOf(draft).map((a) => a.id);
const draftOf = (text: string, at: number, attachments: unknown[] = []): Draft => ({
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }], attrs: { attachments } },
  attachments: [],
  updatedAt: new Date(Date.UTC(2026, 10, 7, 10, 0, 0, at)).toISOString(),
});

/** The machine: its index's handlers behind a link that holds each draft act until told to answer, time out, or land. */
function machine(bus: FakeBus) {
  type Act = { input: unknown; answer(result: CommandResult<CommandName>): void };
  const out: Act[] = [];
  const late: Act[] = [];
  let guarded = false;
  const context = { client: { id: 'endpoint:1' }, remote: true, reader: READER } as never;
  const lowered = (input: { appSessionId: string }) => ({ ...input, appSessionId: bareOf(input.appSessionId as AppSessionId) });
  const run = (input: unknown) => bus.invoke('session.drafts.set', lowered(input as { appSessionId: string }), context) as Promise<CommandResult<CommandName>>;
  const client = {
    localMachine: 'this-mac',
    invoke: (name: CommandName, input: { appSessionId: string }) => {
      if (name === 'session.drafts.get') return bus.invoke(name, lowered(input), context);
      if (name === 'session.drafts.set') return new Promise<CommandResult<CommandName>>((answer) => out.push({ input, answer }));
      if (name === 'intent.list') return Promise.resolve({ ok: true, value: { intents: [] } }); // RW6: none of these drafts is a message's words
      if (name === 'intent.unkept') {
        guarded = (input as unknown as { held: boolean }).held;
        return Promise.resolve({ ok: true, value: undefined });
      }
      throw new Error(`the run asked ${name}`);
    },
    on: () => () => {},
  } as unknown as MawsBridge;
  return {
    client,
    guarded: () => guarded,
    out: () => out.length,
    late: () => late.length,
    deliver: async () => {
      const act = out.shift()!;
      act.answer(await run(act.input));
    },
    timeout: () => {
      const act = out.shift()!;
      late.push(act);
      act.answer({ ok: false, error: { code: 'timeout', message: 'mini took the request but hasn’t confirmed it' } });
    },
    land: async () => void (await run(late.shift()!.input)),
  };
}

let dir: string;
let index: Index;
let bus: FakeBus;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'drafts-enumerated-'));
  index = new Index(join(dir, 'index.sqlite'));
  bus = fakeBus();
  registerIndexHandlers(index, bus);
});
afterEach(() => {
  index.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers(); // the queue's retry, run at the drain
});
afterEach(() => vi.useRealTimers());

/** One order's run: the violations it ends with, or none; null when an event in it had nothing to act on. */
async function play(events: readonly Event[]): Promise<string[] | null> {
  resetRemoteDraftSaves();
  resetReaderRows();
  useNotices.setState({ notices: [] }); // what the queue said in the run before
  const bare = index.sessions.upsertFromSummary(summary()).record.appId;
  const app = addressOf(OTHER_MACHINE, bare);
  index.drafts.set(bare, draftOf('kept there', 0, [PDF, NOTE]), READER);
  const m = machine(bus);
  let held: unknown[] = []; // the attachments the composer holds: those its last load gave it
  const port = {
    load: async () => {
      const loaded = await loadRemoteDraft(m.client, app, () => null);
      held = attachmentsOf(loaded === UNREAD ? null : loaded); // a draft not read restores nothing, as the composer does
      if (loaded === UNREAD) return;
      tookRemoteDraft(app, loaded);
      if (other === undefined || textOf(loaded) !== other) return;
      newest = other; // the box shows what the other device left
      other = undefined;
    },
    save: (draft: Draft | null) => saveRemoteDraft(m.client, app, draft, () => {}),
  };
  let newest: string | null = 'kept there';
  let typed = 0;
  let cleared = false;
  let other: string | null | undefined; // what the other device left there and this window hasn't shown
  const seen = new Set<string | null>(); // what was kept as the other device wrote or cleared
  let aside: string | null = null; // what stood apart here as it cleared
  await port.load(); // the composer opens
  await settle();
  for (const event of events) {
    if (event === 'edit' || event === 'grow') {
      typed += 1;
      newest = event === 'edit' ? `typed ${typed}` : `typed ${typed} ${GROWN}`;
      port.save(draftOf(newest, typed, held));
    } else if (event === 'clear') {
      newest = null;
      cleared = true;
      held = [];
      port.save(null);
    } else if (event === 'theirs' || event === 'theirClear') {
      typed += 1;
      seen.add(textOf(index.drafts.get(bare, READER)));
      aside = event === 'theirClear' && draftStandsApart(app) ? textOf(unsavedRemoteDraft(app)) : null;
      other = event === 'theirs' ? `theirs ${typed}` : null;
      index.drafts.set(bare, other === null ? null : draftOf(other, typed), READER);
    } else if (event === 'read') await port.load();
    else if (event === 'deliver') {
      if (m.out() === 0) return null;
      await m.deliver();
    } else if (event === 'timeout') {
      if (m.out() === 0) return null;
      m.timeout();
    } else {
      if (m.late() === 0) return null;
      await m.land();
    }
    await settle();
  }
  // every act lands: those out on time (and what the queue sends after them), then the late ones, then what the queue
  // sends again once its retry is due, until nothing is out
  for (let round = 0; round < 6; round++) {
    for (let guard = 0; m.out() > 0 && guard < 50; guard++) {
      await m.deliver();
      await settle();
    }
    while (m.late() > 0) await m.land();
    if (vi.getTimerCount() > 0) {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await settle();
    }
    if (m.out() === 0) break;
  }
  const kept = index.drafts.get(bare, READER);
  index.sessions.remove(bare); // the next run's index as small as this one's
  const keptText = textOf(kept);
  const violations: string[] = [];
  const protectedAfterClear = kept === null && events.includes('timeout') && (events.includes('theirClear') || cleared) &&
    m.guarded() && draftStandsApart(app) && textOf(unsavedRemoteDraft(app)) === newest;
  if (events.some((event) => (THEIRS as readonly Event[]).includes(event))) {
    const here = protectedAfterClear || typeof other === 'string' || newest === aside ? textOf(unsavedRemoteDraft(app)) : null; // a quit ends it
    if (other !== undefined && keptText !== other && !(other === null && keptText === newest)) violations.push(`(iii) kept ${JSON.stringify(keptText)}, theirs ${JSON.stringify(other)}`);
    if (other === undefined && keptText !== newest && !protectedAfterClear) violations.push(`(i) kept ${JSON.stringify(keptText)}, newest ${JSON.stringify(newest)}`);
    if (newest !== null && keptText !== newest && !seen.has(newest) && here !== newest) violations.push(`(iv) ${JSON.stringify(newest)} is nowhere`);
    return violations;
  }
  if (keptText !== newest && !protectedAfterClear) violations.push(`(i) kept ${JSON.stringify(keptText)}, newest ${JSON.stringify(newest)}`);
  for (const attachment of [PDF, NOTE]) if (!cleared && !attachmentIds(kept).includes(attachment.id)) violations.push(`(ii) ${attachment.name} is gone, with no clear`);
  return violations;
}

function* orders(length: number, alphabet: readonly Event[] = EVENTS): Generator<Event[]> {
  if (length === 0) return yield [];
  for (const shorter of orders(length - 1, alphabet)) for (const event of alphabet) yield [...shorter, event];
}

describe('a timed-out write that landed', () => {
  it.each(['unchanged', 'sent elsewhere'] as const)('does not write it again when %s', async (then) => {
    resetRemoteDraftSaves();
    resetReaderRows();
    const bare = index.sessions.upsertFromSummary(summary()).record.appId;
    const app = addressOf(OTHER_MACHINE, bare);
    const m = machine(bus);
    const written = draftOf('send this once', 1);
    void saveRemoteDraft(m.client, app, written, () => {});
    await settle();
    m.timeout();
    await m.land();
    await settle();
    expect(index.drafts.get(bare, READER)).toEqual(written);
    if (then === 'sent elsewhere') index.drafts.set(bare, null, READER, written.updatedAt);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    const writes = m.out();
    if (writes) await m.deliver();
    await settle();
    expect(index.drafts.get(bare, READER)).toEqual(then === 'unchanged' ? written : null);
    expect(unsavedRemoteDraft(app)).toEqual(then === 'unchanged' ? undefined : written);
    expect(m.guarded()).toBe(then === 'sent elsewhere');
    expect(writes).toBe(0);
  });
});

describe('every order of draft events, up to five', () => {
  it('keeps the newest draft and the kept attachments', async () => {
    const failed: string[] = [];
    let runs = 0;
    for (let length = 0; length <= MAX_EVENTS; length++) {
      for (const events of orders(length)) {
        const violations = await play(events);
        if (violations === null) continue;
        runs += 1;
        if (violations.length > 0) failed.push(`${events.join(' ') || '(none)'}: ${violations.join('; ')}`);
      }
    }
    expect(runs).toBeGreaterThan(1000);
    expect(failed.slice(0, 40)).toEqual([]);
  }, 120_000);

  it('with another device of the member’s in it, keeps each device’s version whole', async () => {
    const failed: string[] = [];
    let runs = 0;
    for (let length = 1; length <= MAX_WITH_THEIRS; length++) {
      for (const events of orders(length, [...EVENTS, ...THEIRS])) {
        if (!events.some((event) => (THEIRS as readonly Event[]).includes(event))) continue;
        const violations = await play(events);
        if (violations === null) continue;
        runs += 1;
        if (violations.length > 0) failed.push(`${events.join(' ')}: ${violations.join('; ')}`);
      }
    }
    expect(runs).toBeGreaterThan(500);
    expect(failed.slice(0, 40)).toEqual([]);
  }, 120_000);
});
