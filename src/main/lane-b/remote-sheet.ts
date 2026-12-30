// A session's question sheet on another machine (the question sheet's C6.2,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q3, Z1 to Z6): the window's own five commands,
// invoked at that machine, answered through its endpoint, and the machine's `sheet` feed said to the window as that
// machine's `sheet.changed`. Main is transport (Z2): the window holds the pages and builds the model with C6.1's pure
// functions, so nothing here reads a page or a model.
//
// - Every request is gated on the channel it leaves on (Z3). A call goes only after the current channel's listing was
//   read and names `rl2.sheet`, and goes `oneChannel`, so the link never carries it to another peer; with no channel, or
//   a listing without the name, it is answered here and nothing is sent. The put's act carries `requires: 'rl2.sheet'`,
//   which the link judges at each transmission, so one made with no channel waits under the link's hold for the channel
//   that judges it. The feed's `sub` is gated in the link's own table (../machines/remote/subs.ts), since the link sends a
//   kept subscription again on each channel by itself: this part asks nothing before it subscribes.
// - `sheet.view` and `sheet.lookup` are read with the registry's codec. `sheet.body` is read with `RemoteSheetBodySchema`
//   (Z6): a local-shaped body is the command's value, and the endpoint's `too-large` the error a too-large call result is
//   to the window (`issues.refusal: 'too-large'`), since the registry's output has no such member.
// - A put is one `machine` act (Z5), its session in its args alone (`isAction` drops a session without a context, and the
//   endpoint's `sheet` rule refuses a context), its lines as the window built them, the keys the window's; answered at
//   its outcome or at lane B's pending bound, always as a `SheetPutResult` (`putResultOf`), so the components' own rule
//   decides: a refusal the same lines would meet again releases the Send, anything else holds them to be sent again under
//   the same keys. An act past the bound is not abandoned: the link goes on querying it, and its late outcome is logged.
// - One source for a machine's summaries, the feed (Z4): a snapshot replaces what is held and says every session it
//   names, then `summary: null` for each held one it no longer names; a change holds or drops one. `sheet.list` at the
//   machine answers from what is held, with the neutral door, and is never sent over the link. The feed is opened as the
//   attention feed is (./remote-attention.ts): while the link is up and a channel is current, again at once after
//   `behind` and on a doubling backoff after `unavailable` (or at the next channel), keeping what is held; an
//   `omitted` body, or one that doesn't read, is let go and opened again on that backoff, so the next snapshot
//   restates the machine; `not-offered` (the channel's endpoint does not serve the sheet) says every held session null
//   and holds none; any other end keeps what is held; after either the feed is asked again only when the channel's
//   listing changes. A machine that leaves the roster is said gone, session by session.
// - The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): beside the summaries, what
//   each says of its record's questions is kept as the link's word (`words`), which outlives the summary: a session the
//   feed no longer lists has nothing open there, and a word is what tells a settled question from one never heard of.
//   Only a channel without the sheet, or the machine's leaving, lets the words go with everything else.
import { ipcError, type IpcErrorCode } from '@shared/ipc/errors';
import { sendParts } from '../machines/remote/send-parts';
import { SHEET_PICTURE_BYTES } from '@shared/ipc/schema/sheet';
import { refusalReason, SHEET_PICTURES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandInput, CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import { codecOf } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import type { LinkWord } from '@shared/attention/offline';
import { SheetPutResultSchema, SheetSummarySchema, type SheetPutResult, type SheetSummary } from '@shared/sheet/model';
import { NEUTRAL_DOOR, RemoteSheetBodySchema } from '@shared/sheet/view';
import { budgetedMs } from '../machines/budgets';
import { sheetOffered } from '../machines/remote/capabilities';
import { callOverLink, refusalError } from '../machines/remote/dispatch';
import type { ActHandle, ActOutcome, ActRequest, RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type Retry } from '../machines/remote/owner';
import type { RemoteCheckoutTiming } from './remote-checkout';
import { outcomeAsResult, pendingResult } from './remote-outcomes';

/** The commands the sheet adapter handles over the link. */
export const SHEET_OVER_LINK: ReadonlySet<CommandName> = new Set<CommandName>(['sheet.view', 'sheet.lookup', 'sheet.body', 'sheet.picture', 'sheet.put', 'sheet.upload', 'sheet.uploadPart', 'sheet.list']);

export interface RemoteSheets {
  dispatch(link: RemoteLink, name: CommandName, input: unknown): Promise<CommandResult<CommandName>>;
  /** H8: the machine's last word on each record's questions, by its storage session; none for one never heard of. */
  words(machine: MachineRef): ReadonlyMap<string, LinkWord>;
  /** RW4: the sessions whose standing decides who may read a sheet: its keeper and its app session, by the machine's last word on it. */
  names(machine: MachineRef, session: string): string[];
  /** H8: some word of the machine's moved. */
  onWords(listener: (machine: MachineRef) => void): () => void;
  stop(): void;
}

export interface RemoteSheetsDeps {
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  /** emitFrom. */
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  /** Lane B's pending bound: the act's outcome, or `pending` once past `deadline` with a copy out. */
  bounded(handle: ActHandle, deadline: number): Promise<ActOutcome | 'pending'>;
  timing: { sendPendingMs: number } & Partial<Pick<RemoteCheckoutTiming, 'feedRetryMs'>>;
  /** Lane B's clock, which `bounded` measures the put's deadline by; Date.now by default. */
  now?(): number;
  log(line: string): void;
}

const events = codecOf(REGISTRY);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = (code: IpcErrorCode, message: string, issues?: unknown): CommandResult<CommandName> => ({ ok: false, error: ipcError(code, message, issues) });

/**
 * The `sheet` feed's snapshot, `{sessions: SheetSummary[]}`, each summary read on its own and one that doesn't read left
 * out; null for a body of any other shape.
 */
export function readSheetSnapshot(value: unknown): SheetSummary[] | null {
  if (!isObject(value) || !Array.isArray(value.sessions)) return null;
  return value.sessions.flatMap((raw) => {
    const read = SheetSummarySchema.safeParse(raw);
    return read.success ? [read.data] : [];
  });
}

/** One change of the feed, as `sheet.changed` carries it: a session and its summary, or null (gone); null when it doesn't read. */
export function readSheetChange(body: unknown): { session: string; summary: SheetSummary | null } | null {
  const payload = events.readEventPayload('sheet.changed', body);
  return payload.ok ? { session: payload.value.session, summary: payload.value.summary } : null;
}

/** The refusals after which nothing ran and the same lines would be refused again: the Send is released with its reason. */
const FINAL_REFUSALS: ReadonlySet<string> = new Set(['grade', 'class', 'read-only', 'not-offered', 'malformed', 'too-large']);
const failed = (message: string): SheetPutResult => ({ ok: false, why: 'failed', message });

/**
 * A put's outcome in the sheet's own terms (§Q3's table): the door's answer where it ran; a refusal the same lines would
 * meet again as `refused`; anything else as `failed`, so the lines are held to be sent again under the same keys. Every
 * message is the reason alone (Z17), never beginning "Not sent": the window draws a refused Send's note as "Not sent:
 * <message>" and a failed one's message under its own "Not sent." (memory.ts `settle`). A put nobody knows the end of is
 * neither (H8): it is answered as a command that timed out (`put` below), since the window must not say "Not sent" of it.
 */
export function putResultOf(machine: string, outcome: Exclude<ActOutcome, { state: 'unknown' }>): SheetPutResult {
  if (outcome.state === 'refused') {
    const message = refusalReason('sheet.put', machine, outcome.reason);
    return FINAL_REFUSALS.has(outcome.reason) ? { ok: false, why: 'refused', message } : failed(message);
  }
  if (outcome.state === 'not-sent') return failed(`${machine} never received it`);
  if (outcome.state === 'done') {
    const read = SheetPutResultSchema.safeParse(outcome.result);
    return read.success ? read.data : failed(`${machine} answered the Send in a form this build doesn’t read`);
  }
  const result = outcomeAsResult('sheet.put', machine, outcome);
  return failed(result.ok ? `${machine} didn’t confirm the Send` : result.error.message);
}

/** A body's answer (Z6): a local-shaped body the value; the endpoint's `too-large` the refusal `too-large`; else `internal`. */
export function bodyResultOf(machine: string, output: unknown): CommandResult<'sheet.body'> {
  const read = RemoteSheetBodySchema.safeParse(output);
  if (!read.success) return { ok: false, error: ipcError('internal', `sheet.body: ${machine} answered a body this build doesn’t read`) };
  if (read.data.kind === 'too-large') return { ok: false, error: ipcError('internal', `sheet.body: too large to send to this device from ${machine}`, { refusal: 'too-large' }) };
  return { ok: true, value: read.data };
}

/** The put as one `machine` act (Z5): its session in its args alone, its lines as the window built them. */
export function putActOf(input: CommandInput<'sheet.put'>, sendBy: number): ActRequest {
  return { action: 'sheet.put', ...(input.lines.some(line => line.images?.length) && { atOnce: true }), args: { session: input.session, lines: input.lines }, executor: 'machine', requires: 'rl2.sheet', sendBy };
}

type Feed = {
  link: RemoteLink;
  sub: Subscription | null;
  /** Its next opening, after an end that is not final. */
  again: Retry;
  /** The listing of the channel that ended the feed for good: not asked again while it is current. */
  refusedOn: readonly string[] | null;
  off(): void;
};

/** Ends after which the feed is opened again on the same channel. */
const REOPENS: ReadonlySet<string> = new Set(['behind', 'unavailable']);
const NO_WORDS: ReadonlyMap<string, LinkWord> = new Map();
const omitted = (value: unknown) => isObject(value) && value.omitted !== undefined;

export function createRemoteSheets(deps: RemoteSheetsDeps): RemoteSheets {
  const retryMs = deps.timing.feedRetryMs ?? [1000, 30_000];
  const now = deps.now ?? Date.now;
  const feeds = new Map<MachineRef, Feed>();
  /** What each machine's feed said, by engine session id, in the order it said them; kept across a link made again. */
  const held = new Map<MachineRef, Map<string, SheetSummary>>();
  /** H8: the words, by machine and storage session (`LinkWord`), kept as `held` is and past a session's leaving it. */
  const words = new Map<MachineRef, Map<string, LinkWord>>();
  const wordListeners = new Set<(machine: MachineRef) => void>();
  let stopped = false;
  /** RW4: the sessions held for the machine that are closed to this person: nothing is said of them. */
  const closed = new Map<MachineRef, Set<string>>();
  const namesOf = (session: string, summary: SheetSummary | undefined): string[] => (summary === undefined ? [session] : [summary.keeper ?? session, ...(summary.appSessionId === null ? [] : [summary.appSessionId])]);
  const barred = (machine: MachineRef, session: string, summary = held.get(machine)?.get(session)) => {
    const feed = feeds.get(machine);
    return feed !== undefined && namesOf(session, summary).some((name) => ownerOf(feed.link).barred(name));
  };

  function say(machine: MachineRef, session: string, summary: SheetSummary | null): void {
    const hidden = summary !== null && barred(machine, session, summary);
    const of = closed.get(machine) ?? new Set<string>();
    if (hidden && of.has(session)) return; // said once: a window that has let the summary go can't tell the next from a record that went
    if (hidden) closed.set(machine, of.add(session));
    else of.delete(session);
    deps.emit(machine, 'sheet.changed', { session, summary: hidden ? null : summary });
  }
  /** RW4: what a session's access taken away, or given back, changes in what is said. */
  function judge(machine: MachineRef): void {
    for (const [session, summary] of held.get(machine) ?? []) if (barred(machine, session) !== (closed.get(machine)?.has(session) ?? false)) say(machine, session, summary);
  }
  const worded = (machine: MachineRef) => {
    for (const listener of [...wordListeners]) listener(machine);
  };

  /**
   * H8: takes a summary's word, or (null) that the feed no longer lists the session: nothing open, at its last mark. A
   * summary with no open ids (an older build's, an unreadable record's) says nothing, so the word before it stands; and a
   * session never worded that leaves says nothing either. What a record listed before it was made anew
   * (another nonce) says nothing of the ids the two share.
   */
  function hear(machine: MachineRef, session: string, summary: SheetSummary | null): void {
    const of = words.get(machine) ?? new Map<string, LinkWord>();
    const before = of.get(session);
    if (summary === null) {
      if (before === undefined) return;
      of.set(session, { mark: before.mark, open: [], heard: before.heard, gone: true });
    } else {
      if (summary.openIds === undefined || summary.unreadable) return;
      const mark = summary.mark ?? null;
      const heard = before !== undefined && before.mark?.nonce === mark?.nonce ? before.heard : [];
      of.set(session, { mark, open: summary.openIds, heard: [...new Set([...heard, ...summary.openIds])] });
    }
    words.set(machine, of);
  }

  /** Every session held for the machine said gone, and none held. */
  function forget(machine: MachineRef): void {
    const sessions = held.get(machine);
    held.delete(machine);
    if (words.delete(machine)) worded(machine);
    for (const session of sessions?.keys() ?? []) say(machine, session, null);
  }

  function snapshot(machine: MachineRef, feed: Feed, summaries: SheetSummary[], value: unknown): void {
    const sent = isObject(value) && Array.isArray(value.sessions) ? value.sessions.length : 0;
    if (summaries.length < sent) deps.log(`lane B: ${feed.link.name}: ${sent - summaries.length} of a sheet snapshot’s summaries don’t read; left out`);
    const before = held.get(machine) ?? new Map<string, SheetSummary>();
    const now = new Map(summaries.map((summary) => [summary.session, summary]));
    held.set(machine, now);
    for (const summary of now.values()) hear(machine, summary.session, summary);
    // a summary that didn't read is no word of its session's leaving, so none is taken as gone from such a snapshot
    if (summaries.length === sent) for (const session of [...(words.get(machine)?.keys() ?? [])]) if (!now.has(session)) hear(machine, session, null);
    for (const [session, summary] of now) say(machine, session, summary);
    for (const session of before.keys()) if (!now.has(session)) say(machine, session, null);
    worded(machine);
  }

  function change(machine: MachineRef, session: string, summary: SheetSummary | null): void {
    const sessions = held.get(machine) ?? new Map<string, SheetSummary>();
    held.set(machine, sessions);
    if (summary === null) sessions.delete(session);
    else sessions.set(session, summary);
    hear(machine, session, summary);
    say(machine, session, summary);
    worded(machine);
  }

  /** A body the feed can't read: let go on this channel and opened again on the backoff, so its next snapshot restates the machine. */
  function unreadable(machine: MachineRef, feed: Feed, sub: Subscription, what: string): void {
    deps.log(`lane B: the sheet feed of ${feed.link.name} sent ${what}; opened again`);
    feed.sub = null;
    sub.close();
    feed.again.later(() => ensure(machine, feed));
  }

  function subscribe(machine: MachineRef, feed: Feed): void {
    const { link } = feed;
    const mine = () => !stopped && feeds.get(machine) === feed && feed.sub === sub;
    const sub: Subscription = link.subscribe(
      { feed: 'sheet' },
      {
        subbed: () => {},
        snapshot: (_at, value) => {
          if (!mine()) return;
          const summaries = omitted(value) ? null : readSheetSnapshot(value);
          if (summaries === null) return unreadable(machine, feed, sub, omitted(value) ? 'a snapshot too large to carry' : 'a snapshot that doesn’t read');
          feed.again.reset();
          snapshot(machine, feed, summaries, value);
        },
        event: (_at, body) => {
          if (!mine()) return;
          const read = omitted(body) ? null : readSheetChange(body);
          if (read === null) return unreadable(machine, feed, sub, omitted(body) ? 'a change too large to carry' : 'a change that doesn’t read');
          change(machine, read.session, read.summary);
        },
        paused: () => {},
        resumed: () => {},
        ended: (reason) => {
          if (!mine()) return;
          feed.sub = null;
          if (REOPENS.has(reason)) {
            const reopen = () => ensure(machine, feed);
            return reason === 'behind' ? feed.again.after(0, reopen) : feed.again.later(reopen);
          }
          feed.refusedOn = link.peerCapabilities();
          if (reason === 'not-offered') return forget(machine); // this channel's endpoint does not serve the sheet
          deps.log(`lane B: the sheet feed of ${link.name} ended ${reason}; asked again when its channel's listing changes`);
        },
      },
    );
    feed.sub = sub;
  }

  /** The feed opened if the link is up, a channel is current and this channel's listing hasn't ended it for good. */
  function ensure(machine: MachineRef, feed: Feed): void {
    if (stopped || feeds.get(machine) !== feed || feed.sub !== null || feed.again.waiting) return;
    const peers = feed.link.peerCapabilities();
    if (feed.link.state() !== 'up' || peers === null || peers === feed.refusedOn) return;
    subscribe(machine, feed);
  }

  function moved(machine: MachineRef, feed: Feed): void {
    if (feed.link.ended() === 'removed') return forget(machine); // RW4: this Mac's access there was taken away
    if (feed.link.peerCapabilities() === null) feed.refusedOn = null;
    ensure(machine, feed);
  }

  function close(feed: Feed): void {
    feed.off();
    feed.again.stop();
    const sub = feed.sub;
    feed.sub = null;
    sub?.close();
  }

  const offRemote = deps.onRemote((machines) => {
    if (stopped) return;
    for (const [machine, feed] of [...feeds]) {
      const link = machines.includes(machine) ? deps.remote(machine) : null;
      if (link === feed.link) continue;
      close(feed);
      feeds.delete(machine);
      if (link === null) forget(machine); // a link made again keeps what it held until its own snapshot
    }
    for (const machine of machines) {
      const link = deps.remote(machine);
      if (link === null || feeds.has(machine)) continue;
      const feed: Feed = { link, sub: null, again: ownerOf(link).retry({ backoffMs: retryMs, first: () => true }), refusedOn: null, off: () => {} };
      feeds.set(machine, feed);
      const offs = [link.onState(() => moved(machine, feed)), link.onCaps(() => moved(machine, feed)), ownerOf(link).onBarred(() => queueMicrotask(() => void (feeds.get(machine) === feed && judge(machine))))]; // after the session's own word, on which a window keeps what the person wrote
      feed.off = () => offs.forEach((off) => off());
      moved(machine, feed);
    }
  });

  /** Why a call of the sheet is not sent on this channel, or null when it goes. */
  function unsent(link: RemoteLink, name: CommandName): CommandResult<CommandName> | null {
    const peers = link.peerCapabilities();
    if (peers === null) return failure('host_unavailable', `${name}: machine ${link.name} is not reachable`);
    if (!sheetOffered(peers)) return failure('host_unavailable', `${name}: machine ${link.name} does not serve question sheets`);
    return null;
  }

  async function body(link: RemoteLink, input: unknown): Promise<CommandResult<CommandName>> {
    const timeoutMs = budgetedMs(link.budgets, 'sheet.body');
    const result = await link.call('sheet.body', input, { oneChannel: true, ...(timeoutMs !== undefined && { timeoutMs }) });
    if (!result.ok) return refusalError('sheet.body', link.name, result.error);
    return bodyResultOf(link.name, result.output) as CommandResult<CommandName>;
  }

  async function upload(link: RemoteLink, { session, mediaType, data }: CommandInput<'sheet.upload'>): Promise<CommandResult<CommandName>> {
    const refused = unsent(link, 'sheet.upload');
    if (refused !== null) return refused;
    if (data.length > Math.ceil(SHEET_PICTURE_BYTES / 3) * 4) return failure('invalid_input', 'The picture is larger than 5 MiB.');
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > SHEET_PICTURE_BYTES || bytes.toString('base64') !== data) return failure('invalid_input', 'This picture can’t be sent.');
    const outcome = await sendParts(link, SHEET_PICTURES_CAPABILITY, bytes, now, (part) =>
      link.act({ action: 'sheet.uploadPart', args: { session, mediaType, part }, executor: 'machine', requires: SHEET_PICTURES_CAPABILITY, atOnce: true, sendBy: now() + deps.timing.sendPendingMs }), 'stage');
    if (outcome.interrupted || (outcome.state === 'refused' && outcome.reason === 'interrupted')) return failure('host_unavailable', `The link to ${link.name} dropped. Send again.`);
    if (outcome.state === 'refused' && FINAL_REFUSALS.has(outcome.reason)) {
      return { ok: true, value: { ok: false, why: refusalReason('sheet.uploadPart', link.name, outcome.reason) } };
    }
    return outcomeAsResult('sheet.upload', link.name, outcome);
  }

  async function put(link: RemoteLink, input: CommandInput<'sheet.put'>): Promise<CommandResult<CommandName>> {
    const answered = (value: SheetPutResult) => ({ ok: true, value }) as CommandResult<CommandName>;
    const peers = link.peerCapabilities();
    // a channel whose endpoint does not serve the sheet is sent no act; with none current the act waits for the one that judges it
    if (peers !== null && !sheetOffered(peers)) return answered({ ok: false, why: 'refused', message: refusalReason('sheet.put', link.name, 'not-offered') });
    const deadline = now() + deps.timing.sendPendingMs;
    const handle = link.act(putActOf(input, deadline));
    const outcome = await deps.bounded(handle, deadline);
    if (outcome !== 'pending') return outcome.state === 'unknown' ? outcomeAsResult('sheet.put', link.name, outcome) : answered(putResultOf(link.name, outcome));
    deps.log(`lane B: sheet.put on ${link.name}/${input.session} (${handle.opId}) unconfirmed at the pending bound; still querying`);
    void handle.outcome.then((late) => deps.log(`lane B: sheet.put on ${link.name}/${input.session} (${handle.opId}) settled late: ${late.state}${'reason' in late ? ` ${late.reason}` : ''}`));
    return pendingResult('sheet.put', link.name);
  }

  return {
    names: (machine, session) => namesOf(session, held.get(machine)?.get(session)),
    words: (machine) => words.get(machine) ?? NO_WORDS,
    onWords(listener) {
      wordListeners.add(listener);
      return () => void wordListeners.delete(listener);
    },
    async dispatch(link, name, input) {
      switch (name) {
        case 'sheet.list': {
          const sessions = sheetOffered(link.peerCapabilities()) ? [...(held.get(link.machine)?.values() ?? [])].filter(({ session }) => !barred(link.machine, session)) : [];
          return { ok: true, value: { sessions, door: NEUTRAL_DOOR } } as CommandResult<CommandName>;
        }
        case 'sheet.upload':
          return upload(link, input as CommandInput<'sheet.upload'>);
        case 'sheet.put':
          return put(link, input as CommandInput<'sheet.put'>);
        case 'sheet.body':
          return unsent(link, name) ?? body(link, input);
        case 'sheet.picture':
          if (!link.peerCapabilities()?.includes(SHEET_PICTURES_CAPABILITY)) return failure('host_unavailable', refusalReason(name, link.name, 'not-offered'));
          return unsent(link, name) ?? callOverLink(link, name, input, { oneChannel: true });
        case 'sheet.view':
        case 'sheet.lookup':
          return unsent(link, name) ?? callOverLink(link, name, input, { oneChannel: true });
        default:
          return failure('internal', `${name}: not a command of the sheet over a link`);
      }
    },
    stop() {
      stopped = true;
      offRemote();
      for (const feed of feeds.values()) close(feed);
      feeds.clear();
      held.clear();
      words.clear();
      wordListeners.clear();
    },
  };
}
