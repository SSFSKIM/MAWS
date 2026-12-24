// The replay transport (C3 execution document, Interfaces "Transport", M2 decisions): a test seam that stands in for
// a process and plays a fixture journal's `in` rows, holding at each `out` row until the adapter writes the frame the
// fixture recorded there. Recorded request ids and user uuids are mapped onto the ones the adapter minted and the map
// is applied to every following `in` row, so correlation and deduplication see the host's own ids. The host's own
// `initialize` and `get_status` are answered from the handshake prelude when the fixture's next `out` row is not that
// request; an unrecorded `end_session` (or the app's quit over a recorded one, E11) ends the replay as the engine
// does, with exit 0 (M4); an unrecorded read (a control whose class is `read`: it mutates nothing, so answering it
// cannot change what the fixture replays next) is answered with an empty success, announced by a
// `replay_unrecorded_read` item the consumer journals as a meta row (debt wave 3); any other unrecorded write is a
// replay mismatch that ends the stream (`exited` `{ null, null }`), so a test cannot pass by advancing past a frame the
// probe never saw. `stderr` rows replay; `meta exit` ends the stream with the row's code and signal; `kill` ends a
// journal that has no exit row. Nothing here journals (the harness does).
// R2: with `surfaceReads` (the app's replays under MAWS_ENGINE_REPLAY, never the conformance harness), the surface's
// attach, detach, roster reads and renders, and the renderer's reports of where the keyboard, a window and the shown
// pane are (focus, scroll, pane shown or focused, a prompt edit) are never held: the renderer sends them as its sites
// mount and its DOM moves, in an order and number no recording can fix, so each is answered at once with the fixture's
// recorded answer for the same ask (a render's by its component and instance) as of the cursor (the latest at or before
// it, else the next after it), or an empty success when the fixture has none, and their recorded rows are passed over.
// What the person does to a plugin's drawing (presses, inputs, picks, a pane closed) is still held and matched in order.
// Under `surfaceReads` too, a read the host writes before its turn is answered at once from its own recorded row, which
// is passed over (`readAhead`): a launch's `get_status` races the host's answers to the engine's MCP handshake, and a
// row left standing for a read already made would hold the replay, then end it as a mismatch at the first prompt. The
// conformance harness issues each read as its row is held, so there every row still holds.
// E10 (Design 12): with `rowDelayMs` the replay waits that long before each `in` row it plays, so a replay streams at a
// pace (a kept session goes on streaming while the app is away); without it, `in` rows play at once.
// P3-F L242: `onFirstUser` hears the first `user` write the replay takes, as written: the moment the engine accepts a
// session's first prompt, which is when it writes the session's transcript (the launcher's seed, ./replay-transcript.ts).
// When it answers a promise, the replay holds there until it settles: that write settles and the rows after it (the
// prompt's reply and result) play only then, so whatever reads the transcript once the reply shows finds it. Settled
// either way (the hook reports its own failure); a kill or an end meanwhile ends the replay at once, rejecting the write.
import { isDeepStrictEqual } from 'node:util';
import type { StdinFrame } from '@shared/wire/frames';
import type { JournalRow } from '@shared/wire/journal';
import { requestClassOf } from './controls';
import { TransportClosed, type EngineTransport, type StderrItem, type TransportItem } from './transport';
import { withheldRequest } from './withheld';

export const PRELUDE_SUBTYPES: ReadonlySet<string> = new Set(['initialize', 'get_status']);
export const SURFACE_READ_SUBTYPES: ReadonlySet<string> = new Set(['ui_attach', 'ui_detach', 'ui_render', 'ui_panes', 'ui_focus', 'ui_scroll', 'ui_pane_show', 'ui_pane_focus', 'ui_prompt_edit']); // R2

// E10: the e2e pacing seam, MAWS_E2E_REPLAY_ROW_MS, read only under MAWS_E2E=1; 0 (no pacing) unless a whole number.
export function replayRowDelayMs(env: Record<string, string | undefined>): number {
  const value = env.MAWS_E2E_REPLAY_ROW_MS;
  return env.MAWS_E2E === '1' && value !== undefined && /^\d+$/.test(value) ? Number(value) : 0;
}

export interface ReplayTransport extends EngineTransport {
  readonly holding: JournalRow | null; // the `out` row the replay waits on, or null while `in` rows remain or the stream ended
}

type Frame = Record<string, unknown>;
type ControlRequest = { type: 'control_request'; request_id: string; request: { subtype: string } };
type ControlResponse = { type: 'control_response'; response: { subtype: string; request_id: string; response?: { behavior?: string } } };

interface Waiter {
  frame: StdinFrame;
  resolve: () => void;
  reject: (error: Error) => void;
}

function describeOut(row: JournalRow): string {
  const f = row.frame as Frame;
  return `seq ${row.seq} ${describeFrame(f)}`;
}

function describeFrame(f: Frame): string {
  if (f.type === 'control_request') return `control_request/${(f as ControlRequest).request.subtype}`;
  if (f.type === 'control_response') {
    const r = (f as ControlResponse).response;
    return `control_response/${r.request_id}${r.response?.behavior ? `/${r.response.behavior}` : ''}`;
  }
  return String(f.type);
}

// Minted ids are wire values, never substrings of arbitrary payload text.
function rewriteIds(value: unknown, idMap: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return idMap.get(value) ?? value;
  if (Array.isArray(value)) return value.map((entry) => rewriteIds(entry, idMap));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewriteIds(entry, idMap)]));
  return value;
}

function sameControl(recorded: Frame, written: Frame): boolean {
  return recorded.type === 'control_request' && written.type === 'control_request' && (recorded as ControlRequest).request.subtype === (written as ControlRequest).request.subtype;
}

// A press's `press_id` is minted anew for each press (the mod client repair's U4), as an envelope's id is.
const unnamedPress = (request: Frame): Frame => (request.subtype === 'ui_press' ? Object.fromEntries(Object.entries(request).filter(([key]) => key !== 'press_id')) : request);

// Control request payloads match structurally after recorded ids are translated to this run's ids. Only the request's
// freshly minted envelope id and a press's name are excluded. Responses retain the existing id/behavior contract. Optional undefined properties do not travel over JSON stdin.
function matches(recorded: Frame, written: Frame, idMap: ReadonlyMap<string, string> = new Map()): boolean {
  if (recorded.type !== written.type) return false;
  if (recorded.type === 'control_request') {
    const asked = unnamedPress(rewriteIds((recorded as ControlRequest).request, idMap) as Frame);
    const now = unnamedPress(JSON.parse(JSON.stringify((written as ControlRequest).request)));
    return isDeepStrictEqual(asked, now) || isDeepStrictEqual(asked, withheldRequest(now)); // a journal holds no typed text (the mod client repair's U2)
  }
  if (recorded.type === 'control_response') {
    const a = (recorded as ControlResponse).response;
    const b = (written as ControlResponse).response;
    return (idMap.get(a.request_id) ?? a.request_id) === b.request_id && (a.response?.behavior === undefined || a.response.behavior === b.response?.behavior);
  }
  if (recorded.type === 'control_cancel_request') return (idMap.get(recorded.request_id as string) ?? recorded.request_id) === written.request_id;
  return true;
}

// The prelude's response to `subtype`: the `in` control_response following its `out` control_request.
function preludeResponse(prelude: JournalRow[], subtype: string): Frame | null {
  const request = prelude.find((r) => r.direction === 'out' && (r.frame as Frame).type === 'control_request' && (r.frame as ControlRequest).request.subtype === subtype);
  if (!request) return null;
  const id = (request.frame as ControlRequest).request_id;
  const response = prelude.find((r) => r.direction === 'in' && (r.frame as Frame).type === 'control_response' && (r.frame as ControlResponse).response.request_id === id);
  return response ? (response.frame as Frame) : null;
}

// R2: the ask a surface read answers: its subtype, and a render's component and instance.
function surfaceKey(request: Frame): string {
  return request.subtype === 'ui_render' ? `ui_render\u0000${String(request.component)}\u0000${String(request.instance_id)}` : String(request.subtype);
}

// A control that mutates nothing, so answering it unrecorded cannot change what the fixture replays next: a read, and
// E1 M5: a `rewind_files` dry run (the transcript's file-change receipt asks one as it draws, `canUndo`).
function isReplayRead(request: { subtype: string; dry_run?: unknown; max_thinking_tokens?: unknown; thinking_display?: unknown }): boolean {
  // Startup visibility selection cannot change a recording's already-fixed thinking text. Never accept a budget mutation here.
  return requestClassOf(request.subtype) === 'read' || (request.subtype === 'rewind_files' && request.dry_run === true)
    || (request.subtype === 'set_max_thinking_tokens' && request.max_thinking_tokens === null && request.thinking_display === 'summarized');
}

// What the host writes by itself, with no person: its launch and after-turn reads (session.ts), and its answers to these asks.
const HOST_READS: ReadonlySet<string> = new Set(['get_status', 'get_context_usage', 'mcp_status', 'set_max_thinking_tokens']);
const HOST_ANSWERED: ReadonlySet<string> = new Set(['mcp_message', 'hook_callback']);

const noop = (): void => undefined;

export function replayEngine(
  journal: JournalRow[],
  opts: { prelude: JournalRow[]; onHold?: (row: JournalRow) => void; surfaceReads?: boolean; rowDelayMs?: number; onFirstUser?: (written: StdinFrame) => Promise<void> | void },
): ReplayTransport {
  const rows = journal;
  // the `in` row that answers the request recorded at `index`, or -1
  const answerOf = (index: number): number => {
    const id = (rows[index]!.frame as ControlRequest).request_id;
    return rows.findIndex((r, i) => i > index && r.direction === 'in' && (r.frame as Frame).type === 'control_response' && (r.frame as ControlResponse).response.request_id === id);
  };
  // R2: the recorded surface reads (their out row's index, key and the engine's answer), and the rows the cursor
  // passes over (theirs, and those of a read answered before its turn)
  const surfaceReads: { index: number; key: string; response: Frame }[] = [];
  const passedOver = new Set<number>();
  if (opts.surfaceReads) {
    rows.forEach((row, index) => {
      const f = row.frame as Frame;
      if (row.direction !== 'out' || f.type !== 'control_request' || !SURFACE_READ_SUBTYPES.has((f as ControlRequest).request.subtype)) return;
      const answer = answerOf(index);
      passedOver.add(index);
      if (answer === -1) return;
      passedOver.add(answer);
      surfaceReads.push({ index, key: surfaceKey((f as ControlRequest).request as unknown as Frame), response: rows[answer]!.frame as Frame });
    });
  }
  // the recorded ids of the engine's asks the host answers by itself, with no person (`readAhead`)
  const hostAnswered = new Set<string>();
  for (const { direction, frame } of rows) {
    if (direction === 'in' && (frame as Frame).type === 'control_request' && HOST_ANSWERED.has((frame as ControlRequest).request.subtype)) hostAnswered.add((frame as ControlRequest).request_id);
  }
  let cursor = 0; // index of the next row to consider
  let ended = false;
  const idMap = new Map<string, string>(); // recorded id → minted id
  const injected: TransportItem[] = []; // prelude and unrecorded-read answers, delivered before the cursor's next row
  const waiters: Waiter[] = []; // writes not yet matched, in order
  const stderrQueue: StderrItem[] = [];
  let stderrWaiter: ((r: IteratorResult<StderrItem>) => void) | null = null;
  let stderrEnded = false;
  let wake: (() => void) | null = null; // the frames iterator waiting for a write or a kill
  let held: JournalRow | null = null; // the `out` row `onHold` was last told about
  let paced = -1; // E10: the index of the `in` row whose delay has run
  let endPacing: (() => void) | null = null; // E10: ends a row's wait early (a kill), never a write
  let tookUser = false; // P3-F L242: `onFirstUser` told
  let seeding: { waiter: Waiter; settled: Promise<void> } | null = null; // P3-F L242: the first prompt, held for the hook
  let resolveExited!: (v: { code: number | null; signal: NodeJS.Signals | null }) => void;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((r) => (resolveExited = r));

  const rewrite = (frame: unknown): unknown => rewriteIds(frame, idMap);

  const pushStderr = (line: string) => {
    if (stderrWaiter) {
      const w = stderrWaiter;
      stderrWaiter = null;
      w({ value: { text: line }, done: false });
    } else stderrQueue.push({ text: line });
  };

  const finish = (exit: { code: number | null; signal: NodeJS.Signals | null }) => {
    if (ended) return;
    ended = true;
    stderrEnded = true;
    if (stderrWaiter) {
      const w = stderrWaiter;
      stderrWaiter = null;
      w({ value: undefined, done: true });
    }
    for (const w of waiters.splice(0)) w.reject(new TransportClosed('the replay ended'));
    seeding?.waiter.reject(new TransportClosed('the replay ended'));
    seeding = null;
    resolveExited(exit);
    wake?.();
    endPacing?.();
  };

  // Skips the meta rows the replay never delivers (spawn, provenance, the probe's notes) and stderr rows (pushed on
  // the way), leaving the cursor at an `in` row, an `out` row, an exit row, or the end.
  const settleCursor = (): JournalRow | null => {
    while (cursor < rows.length) {
      const row = rows[cursor]!;
      if (passedOver.has(cursor)) {
        cursor += 1; // answered already: a surface read (R2), or a read made before its turn
        continue;
      }
      if (row.direction === 'in' || row.direction === 'out') return row;
      if (row.direction === 'meta' && (row.frame as Frame).event === 'exit') return row;
      if (row.direction === 'stderr') pushStderr(String((row.frame as { text?: unknown }).text ?? ''));
      cursor += 1;
    }
    return null;
  };

  // The `out` row a write made now would be matched against, without side effects (used at write time to decide whether
  // a request was recorded): the one past those the writes still waiting will claim, since each waiting write takes the
  // next out row in order. Two same-subtype reads written back to back against one recorded row: the first claims it,
  // the second is unrecorded (debt wave 3 review).
  const nextOut = (): JournalRow | null => {
    let skip = waiters.length;
    for (let i = cursor; i < rows.length; i += 1) {
      const row = rows[i]!;
      if (passedOver.has(i)) continue; // R2
      if (row.direction === 'out' && skip-- === 0) return row;
      if (row.direction === 'meta' && (row.frame as Frame).event === 'exit') return null;
    }
    return null;
  };

  // The recorded row of a read written before its turn, and the row that answers it; null where the read is the next
  // `out` row (matched in order) or none is near. The look goes past the rows the host writes by itself and
  // stops at any other write (a person's read among them), at a turn's result and at the exit: a read beyond those
  // belongs to a later moment, and may be another's.
  const readAhead = (written: Frame): { index: number; answer: number; recorded: Frame } | null => {
    const next = nextOut();
    if (!next || sameControl(next.frame as Frame, written)) return null;
    for (let i = rows.indexOf(next); i < rows.length; i += 1) {
      const row = rows[i]!;
      const recorded = row.frame as Frame;
      if (passedOver.has(i)) continue;
      if ((row.direction === 'in' && recorded.type === 'result') || (row.direction === 'meta' && recorded.event === 'exit')) return null;
      if (row.direction !== 'out') continue;
      if (matches(recorded, written, idMap)) {
        const answer = answerOf(i);
        return answer === -1 ? null : { index: i, answer, recorded };
      }
      const byHost = recorded.type === 'control_request' ? HOST_READS.has((recorded as ControlRequest).request.subtype) : recorded.type === 'control_response' && hostAnswered.has((recorded as ControlResponse).response.request_id);
      if (!byHost) return null;
    }
    return null;
  };

  // Records the minted ids of a matched write so the recorded ones in later `in` rows become them.
  const learnIds = (recorded: Frame, written: Frame) => {
    if (recorded.type === 'control_request') idMap.set((recorded as ControlRequest).request_id, (written as ControlRequest).request_id);
    if ((recorded.type === 'user' || recorded.type === 'bash_command') && typeof recorded.uuid === 'string' && typeof written.uuid === 'string') idMap.set(recorded.uuid, written.uuid);
  };

  // The spec's gate: any unrecorded write ends the replay. Rejects the waiting write, ends the stream as a crash
  // (`exited` `{ null, null }`) and returns the item the consumer journals as `meta replay_mismatch`.
  const endAsMismatch = (expected: string): TransportItem => {
    const waiter = waiters.shift()!;
    const got = describeFrame(waiter.frame as unknown as Frame);
    const message = `replay mismatch: expected ${expected}, got ${got}`;
    waiter.reject(new TransportClosed(message));
    finish({ code: null, signal: null });
    return { frame: null, raw: '', error: { kind: 'replay_mismatch', message, length: 0, typeGuess: null, replay: { expected, got } } };
  };

  // At a held `out` row with a write waiting: match and advance, or end the replay as a mismatch.
  const tryMatch = (): TransportItem | null => {
    const row = settleCursor();
    if (!row || row.direction !== 'out' || waiters.length === 0) return null;
    const recorded = row.frame as Frame;
    const written = waiters[0]!.frame as unknown as Frame;
    if (!matches(recorded, written, idMap)) return endAsMismatch(describeOut(row));
    learnIds(recorded, written);
    cursor += 1;
    const waiter = waiters.shift()!;
    if (recorded.type === 'user' && !tookUser) {
      tookUser = true;
      const hook = opts.onFirstUser?.(waiter.frame);
      if (hook) {
        seeding = { waiter, settled: hook.then(noop, noop) };
        return null;
      }
    }
    waiter.resolve();
    return null;
  };

  const frames: AsyncIterable<TransportItem> = {
    [Symbol.asyncIterator]() {
      let pendingMismatch: TransportItem | null = null;
      return {
        next: async (): Promise<IteratorResult<TransportItem>> => {
          for (;;) {
            if (pendingMismatch) {
              const item = pendingMismatch;
              pendingMismatch = null;
              return { value: item, done: false };
            }
            if (injected.length > 0) return { value: injected.shift()!, done: false };
            if (ended) return { value: undefined, done: true };
            if (seeding) {
              const held = seeding;
              await Promise.race([held.settled, exited]); // P3-F L242
              if (seeding === held) {
                seeding = null;
                held.waiter.resolve();
              }
              continue;
            }
            const row = settleCursor();
            if (!row) {
              if (waiters.length > 0) return { value: endAsMismatch('end of journal'), done: false }; // a write the journal never recorded
              await new Promise<void>((r) => (wake = r)); // a journal without an exit row waits for kill (or a write)
              wake = null;
              continue;
            }
            if (row.direction === 'meta') {
              if (waiters.length > 0) return { value: endAsMismatch(`seq ${row.seq} exit`), done: false }; // written after the engine's last frame
              const f = row.frame as { code?: unknown; signal?: unknown };
              cursor += 1;
              finish({ code: typeof f.code === 'number' ? f.code : null, signal: typeof f.signal === 'string' ? (f.signal as NodeJS.Signals) : null });
              return { value: undefined, done: true };
            }
            if (row.direction === 'in') {
              if (opts.rowDelayMs && paced !== cursor) {
                paced = cursor;
                await new Promise<void>((resolve) => {
                  const timer = setTimeout(resolve, opts.rowDelayMs);
                  endPacing = () => {
                    clearTimeout(timer);
                    resolve();
                  };
                });
                endPacing = null;
                continue; // the replay may have ended meanwhile, or an injected answer may go first
              }
              cursor += 1;
              const frame = rewrite(row.frame);
              return { value: { frame, raw: JSON.stringify(frame), error: null }, done: false };
            }
            // an `out` row: match a waiting write, or wait for one. `onHold` fires here, once per held row, when every
            // earlier row has been delivered and the consumer has finished with it (it called `next()` again), which
            // is the one moment a scripted driver can issue the row's frame without racing the consumer.
            if (waiters.length === 0) {
              if (held !== row) {
                held = row;
                opts.onHold?.(row);
              }
              // the hold handler may have killed the replay, or issued a read answered at once (injected)
              if (waiters.length === 0 && injected.length === 0 && !ended) {
                await new Promise<void>((r) => (wake = r));
                wake = null;
              }
              continue;
            }
            const mismatch = tryMatch();
            if (mismatch) pendingMismatch = mismatch;
          }
        },
      };
    },
  };

  const stderr: AsyncIterable<StderrItem> = {
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          if (stderrQueue.length > 0) return Promise.resolve({ value: stderrQueue.shift()!, done: false });
          if (stderrEnded) return Promise.resolve({ value: undefined, done: true });
          return new Promise((r) => (stderrWaiter = r));
        },
      };
    },
  };

  return {
    pid: null,
    frames,
    stderr,
    get holding() {
      if (ended) return null;
      const row = settleCursor();
      return row && row.direction === 'out' ? row : null;
    },
    write(frame) {
      if (ended) return Promise.reject(new TransportClosed('the replay ended'));
      const f = frame as unknown as Frame;
      // R2: a surface read, answered from the fixture as of the cursor, never held
      if (opts.surfaceReads && f.type === 'control_request' && SURFACE_READ_SUBTYPES.has((f as ControlRequest).request.subtype)) {
        const { request_id: requestId, request } = f as ControlRequest;
        const key = surfaceKey(request as unknown as Frame);
        const same = surfaceReads.filter((r) => r.key === key);
        const recorded = same.filter((r) => r.index < cursor).at(-1) ?? same.find((r) => r.index >= cursor);
        if (recorded) {
          const response = { ...(recorded.response as ControlResponse).response, request_id: requestId };
          injected.push({ frame: { ...recorded.response, response }, raw: '', error: null });
        } else {
          const message = `replay: ${request.subtype} was not recorded; answered with an empty success`;
          injected.push({ frame: null, raw: '', error: { kind: 'replay_unrecorded_read', message, length: 0, typeGuess: null, read: { subtype: request.subtype, requestId } } });
          injected.push({ frame: { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: {} } }, raw: '', error: null });
        }
        wake?.();
        return Promise.resolve();
      }
      if (f.type === 'control_request' && (f as ControlRequest).request.subtype === 'end_session') {
        const upcoming = nextOut();
        const quitOverRecorded = (f as ControlRequest & { request: { reason?: unknown } }).request.reason === 'quit' && !!upcoming && !matches(upcoming.frame as Frame, f, idMap);
        if (!upcoming || !sameControl(upcoming.frame as Frame, f) || quitOverRecorded) {
          // The engine's answer to end_session is to exit (Decision Log, controller for M4 and M5): the write reaches
          // the pipe, then the replay ends with exit 0 and no mismatch. A macrotask later, so the writer's continuation
          // journals the out row before the stream ends. E11: the app's quit (`reason: quit`) over a recording that
          // ended with its own end_session (`stop`) is answered the same way; any other differing end_session is still
          // a mismatch.
          setTimeout(() => finish({ code: 0, signal: null }), 0);
          return Promise.resolve();
        }
      }
      if (opts.surfaceReads && f.type === 'control_request' && isReplayRead((f as ControlRequest).request)) {
        const ahead = readAhead(f);
        if (ahead) {
          learnIds(ahead.recorded, f);
          passedOver.add(ahead.index).add(ahead.answer);
          injected.push({ frame: rewrite(rows[ahead.answer]!.frame), raw: '', error: null });
          wake?.();
          return Promise.resolve();
        }
      }
      if (f.type === 'control_request' && PRELUDE_SUBTYPES.has((f as ControlRequest).request.subtype)) {
        const upcoming = nextOut();
        if (!upcoming || !sameControl(upcoming.frame as Frame, f)) {
          const answer = preludeResponse(opts.prelude, (f as ControlRequest).request.subtype);
          if (!answer) return Promise.reject(new TransportClosed(`the handshake prelude has no ${(f as ControlRequest).request.subtype} response`));
          const response = { ...(answer as ControlResponse).response, request_id: (f as ControlRequest).request_id };
          injected.push({ frame: { ...answer, response }, raw: '', error: null });
          wake?.();
          return Promise.resolve();
        }
      }
      if (f.type === 'control_request' && isReplayRead((f as ControlRequest).request)) {
        const upcoming = nextOut();
        if (!upcoming || !sameControl(upcoming.frame as Frame, f) || ((f as ControlRequest).request.subtype.startsWith('ui_') && !matches(upcoming.frame as Frame, f, idMap))) {
          const { subtype } = (f as ControlRequest).request;
          const requestId = (f as ControlRequest).request_id;
          // E1 M5 fix: a dry run is refused in the shape `RewindFilesResponseSchema` reads (`canRewind` required), so the
          // receipt's Undo reads "not rewindable"; every other read is answered empty
          const rewind = subtype === 'rewind_files';
          const message = `replay: ${subtype} was not recorded; answered with ${rewind ? 'a refusal (canRewind: false)' : 'an empty success'}`;
          const response = rewind ? { canRewind: false, error: 'not recorded in this replay' } : {};
          injected.push({ frame: null, raw: '', error: { kind: 'replay_unrecorded_read', message, length: 0, typeGuess: null, read: { subtype, requestId } } });
          injected.push({ frame: { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } }, raw: '', error: null });
          wake?.();
          return Promise.resolve();
        }
      }
      return new Promise<void>((resolve, reject) => {
        waiters.push({ frame, resolve, reject });
        wake?.();
      });
    },
    endInput() {},
    kill(signal) {
      finish({ code: null, signal });
    },
    exited,
  };
}
