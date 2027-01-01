// The renderer's side of X2 validation: every command output and every event payload is checked on receipt, so
// nothing malformed reaches a caller or a listener. Invalid outputs come back as `invalid_output`; invalid events are
// dropped with a `console.error` naming the event and the issues. Components and stores use `ipc`, never
// `window.maws` directly.
//
// P5 O6 M2 (OX2; docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "The renderer client"): the page holds only
// addresses (`<machine>/<id>`, src/shared/machine/address.ts). The client lowers every input to bare ids, sends it to the
// machine its addresses name (all must agree; else the explicit `opts.machine`; else the local machine), validates the
// output on its bare form, as main logged it, then lifts it with that machine. An event is validated, then lifted with the
// machine it came from (none: the local machine). The local machine is no exception: its ids are addressed too. An input
// that mixes machines, or whose explicit machine disagrees with its addresses, or that holds a bare id, is refused
// `invalid_input` with one `console.error`, and nothing is sent.
// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The checkout rule and its boundary"): a command
// made from a session (`opts.session`, a panel tool's) is sent with that session, bare, beside its machine
// (`InvokeTarget`), which main sends on as the call's session to a machine that bounds a path read by it.
// P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Which machine an artifact is on"): an artifact id
// is no address, so a command naming an artifact and no machine goes to the artifact's machine as the page's one table
// says it (`artifacts/machines.ts`), and every answer that names artifacts as rows tells the table which machine they are on.
// perf-under-load M3 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §6): an event is
// validated and lifted once, however many listeners it has, and they all receive that one value; a listener of
// `session.eventBatch` declares the session or kinds it wants (`onSessionEvents`), and a batch nobody wants is dropped
// after a pre-scan of its session and kinds, unvalidated.
import { CommandResultEnvelopeSchema, ipcError } from '@shared/ipc/errors';
import { REGISTRY } from '@shared/ipc/registry';
import { routeOf } from '@shared/ipc/routes';
import type { CommandInput, CommandName, CommandOutput, CommandResult, EventName, EventSource, IpcError, MawsBridge, PreloadBridge, SessionEventsInterest, Shown } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { PRESSED_ON_ACTS } from '@shared/sessions/waking'; // RW10 G2
import { validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import { count, probing, sessionTag } from '@shared/perf/counters'; // perf-under-load M0, M3
import { spelled } from '@shared/graph/light-event'; // RW5
import { ADDRESS_SEPARATOR, addressingOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import * as z from 'zod';
import { artifactRouteOf, heardArtifacts } from '../artifacts/machines';
import { inWords } from './busy';

// E10: main's own refusals, heard app-wide by what must react to one wherever it was asked (a launch refused while an
// incompatible supervisor is waited for shows its banner again, `app/supervisor-notices.ts`). P5 O7 M5c: with the machine
// the command went to, so a machine's own refusal (`not-offered`: it serves no such command) is heard as that machine's
// (`artifacts/remote-surfaces.ts`). Board 951: with the input as the caller asked it, so a listener can tell a speculative
// acquisition (a keystroke's, `options.speculative`) from a launch.
type RefusalListener = (name: CommandName, error: IpcError, machine: MachineRef, input: unknown) => void;
const refusalListeners = new Set<RefusalListener>();
export function onCommandRefused(listener: RefusalListener): () => void {
  refusalListeners.add(listener);
  return () => void refusalListeners.delete(listener);
}

// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9): the one guard in front of the renderer's
// commands that start or resume an engine (`sessions/thread-standing.ts`, installed by `connectThreadStanding`). It
// answers null at once for a command it lets through unasked; `{ input }` at once for one sent as that input instead (a
// rule main judges where it resumes); otherwise a promise of the refusal, or null to send. A refused command is answered
// with the refusal and nothing is sent. It is handed the client it guards, through which it asks what it needs to know.
export type LaunchGuard = (name: CommandName, input: unknown, client: MawsBridge) => Promise<IpcError | null> | { input: unknown } | null;
let launchGuard: LaunchGuard | null = null;
export function guardLaunches(guard: LaunchGuard): () => void {
  launchGuard = guard;
  return () => {
    if (launchGuard === guard) launchGuard = null;
  };
}

// RW10 G2: what the window showed of the session an act on another machine names, as it is pressed (`sessions/pressed-on.ts`)
type PressedOnOf = (name: CommandName, appSessionId: AppSessionId) => Shown;
let pressedOnOf: PressedOnOf | null = null;
export function showPressedOn(of: PressedOnOf): () => void {
  pressedOnOf = of;
  return () => {
    if (pressedOnOf === of) pressedOnOf = null;
  };
}

const addressing = addressingOf(REGISTRY);

// The refusal of an input the client will not send: logged once, answered `invalid_input`.
function refused(message: string): CommandResult<CommandName> {
  console.error(`[ipc] ${message}`);
  return { ok: false, error: ipcError('invalid_input', message) };
}

// `bridge` is read on every call, so a client can be created before the preload's bridge is reachable (tests).
export function createClient(bridge: () => PreloadBridge): MawsBridge {
  const channels = new WeakMap<PreloadBridge, Map<EventName, Channel>>(); // perf-under-load M3: see `subscribe`
  const client: MawsBridge = {
    get localMachine() {
      return bridge().localMachine;
    },
    async invoke(name, asked, ...[opts]) {
      if (name === 'intent.send') return (await sendRecorded(asked as CommandInput<'intent.send'>)) as CommandResult<typeof name>;
      let input = asked;
      const on = PRESSED_ON_ACTS.has(name) ? (asked as { appSessionId?: unknown }).appSessionId : undefined;
      const shown = typeof on === 'string' && isAddress(on) && machineOf(on) !== bridge().localMachine ? pressedOnOf?.(name, on as AppSessionId) : undefined; // before anything is waited for
      const guarded = launchGuard?.(name, input, client) ?? null; // Peers M3: a launching command for a thread Peers showed
      if (guarded instanceof Promise) {
        const refusal = await guarded;
        if (refusal !== null) return { ok: false, error: refusal } as CommandResult<typeof name>;
      } else if (guarded !== null) input = guarded.input as typeof asked;
      let lowered: { value: unknown; machines: ReadonlySet<MachineRef> };
      try {
        lowered = addressing.input(name).lower(input);
      } catch (error) {
        return refused(`${name}: ${error instanceof Error ? error.message : String(error)}`) as CommandResult<typeof name>;
      }
      const named = [...lowered.machines];
      if (named.length > 1) return refused(`${name}: its input names machines ${named.join(' and ')}; a command goes to one`) as CommandResult<typeof name>;
      const explicit = opts?.machine;
      if (explicit !== undefined && named.length === 1 && named[0] !== explicit) {
        return refused(`${name}: its input names machine ${named[0]} but it was sent to ${explicit}`) as CommandResult<typeof name>;
      }
      // M4: a `path` command whose input holds no address names its machine explicitly; a path is no machine's by itself.
      if (named.length === 0 && explicit === undefined && routeOf(name) === 'path') return refused(`${name}: its input names no machine`) as CommandResult<typeof name>;
      const local = bridge().localMachine;
      const machine = named[0] ?? explicit ?? artifactRouteOf(name, input) ?? local;
      // P5 O7 M4: the session the command is made from goes bare beside its machine, and must be that machine's session.
      const session = opts?.session;
      if (session !== undefined && (!isAddress(session) || machineOf(session) !== machine)) {
        return refused(`${name}: it is made from session ${session}, which is not a session of machine ${machine}`) as CommandResult<typeof name>;
      }
      // M4c fix wave 2: a machine-wide act made from one of this Mac's tabs (`session.spawn`'s New chat tab) names it the
      // same way, so main keeps the act by the tab, which outlives a reload of the page
      const from = opts !== undefined && 'from' in opts ? opts.from : undefined;
      if (from !== undefined && (session !== undefined || !isAddress(from) || machineOf(from) !== bridge().localMachine)) {
        return refused(`${name}: it is made from tab ${from}, which is not a tab of this Mac or names a session as well`) as CommandResult<typeof name>;
      }
      const made = session ?? from;
      const pressedAt = machine === local ? undefined : opts !== undefined && 'pressedAt' in opts ? opts.pressedAt : undefined;
      const target = made === undefined && shown === undefined && pressedAt === undefined ? machine : { machine, ...(made !== undefined && { session: bareOf(made) }), ...(shown !== undefined && { shown }), ...(pressedAt !== undefined && { pressedAt }) };
      return answered(name, asked, await bridge().invoke(name, lowered.value as never, target), machine, local);
    },
    on(name, listener) {
      return subscribe(name, { listener: listener as Listener, interest: null });
    },
    onSessionEvents(interest, listener) {
      return subscribe('session.eventBatch', { listener: listener as Listener, interest });
    },
    pathForFile: (file) => bridge().pathForFile(file), // C7: no IPC; the preload asks Electron
  };
  return client;

  // Main's answer to a command: its envelope read, a refusal told to who listens for it, its output checked and lifted.
  function answered<N extends CommandName>(name: N, asked: unknown, raw: unknown, machine: MachineRef, local: MachineRef): CommandResult<N> {
    const envelope = CommandResultEnvelopeSchema.safeParse(raw);
    if (!envelope.success) {
      const message = `malformed result for ${name}: ${z.prettifyError(envelope.error)}`;
      return { ok: false, error: ipcError('invalid_output', message, envelope.error.issues) };
    }
    if (!envelope.data.ok) {
      // A listener's fault is its own: the caller still gets the refusal, and the other listeners still hear it.
      for (const listener of refusalListeners) {
        try {
          listener(name, envelope.data.error, machine, asked);
        } catch (error) {
          console.error(`[ipc] a refusal listener failed on ${name}`, error);
        }
      }
      return { ok: false, error: inWords(envelope.data.error, machine, local) };
    }
    const output = validateCommandOutput(name, envelope.data.value);
    if (!output.ok) return output;
    heardArtifacts(name, output.value, machine, local);
    try {
      return { ok: true, value: addressing.output(name).lift(output.value, machine) } as CommandResult<N>;
    } catch (error) {
      const message = `${name}: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`[ipc] ${message}`);
      return { ok: false, error: ipcError('invalid_output', message) };
    }
  }

  // RW6: a message by its record in main is the command it goes as, to this window: guarded, refused and read as that
  // command. Its input goes with the window's own session id, which main lowers.
  async function sendRecorded(asked: CommandInput<'intent.send'>): Promise<CommandResult<'intent.send'>> {
    const { name } = asked;
    const guarded = launchGuard?.(name, asked.input, client) ?? null;
    if (guarded instanceof Promise) {
      const refusal = await guarded;
      if (refusal !== null) return { ok: false, error: refusal };
    }
    const input = guarded === null || guarded instanceof Promise ? asked.input : guarded.input;
    const local = bridge().localMachine;
    const outer = answered('intent.send', asked, await bridge().invoke('intent.send', { ...asked, input }, local), local, local);
    if (!outer.ok) return outer;
    const { appSessionId } = asked.input as { appSessionId: string };
    return { ok: true, value: answered(name, asked.input, outer.value, isAddress(appSessionId) ? machineOf(appSessionId) : local, local) as CommandOutput<'intent.send'> };
  }

  // perf-under-load M3 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §6): one bridge
  // subscription per event name, held while the name has a listener, so a payload crosses the context bridge, is validated
  // and is lifted once, and every listener receives that one value, in the order they subscribed. Kept by the bridge it
  // was made on, which `bridge` reads afresh, so a listener joins the bridge current when it subscribes (tests swap it).
  function subscribe(name: EventName, entry: Entry): () => void {
    const raw = bridge();
    let byName = channels.get(raw);
    if (byName === undefined) channels.set(raw, (byName = new Map()));
    let channel = byName.get(name);
    if (channel === undefined) {
      const entries = new Set<Entry>();
      channel = { entries, off: raw.on(name, (payload, machine) => deliver(name, entries, payload, machine ?? raw.localMachine)) };
      byName.set(name, channel);
    }
    const held = channel;
    const named = byName;
    held.entries.add(entry);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      held.entries.delete(entry);
      if (held.entries.size > 0 || named.get(name) !== held) return;
      named.delete(name);
      held.off();
    };
  }

  function deliver(name: EventName, entries: ReadonlySet<Entry>, payload: unknown, from: MachineRef): void {
    const probe = probing();
    if (probe) count(`ipc.in.${name}`); // perf-under-load M0: H4, each payload received
    if (name !== 'session.eventBatch') return void dispatch(name, [...entries], payload, from, null, probe);
    // `session.eventBatch`: its session and kinds read from the raw payload, and only the listeners that want it kept
    const scan = prescan(payload, from);
    if (probe) countPrescan(scan);
    const ran = dispatch(name, scan === null ? [...entries] : [...entries].filter((entry) => wants(entry.interest, scan)), payload, from, scan, probe);
    // the counted scene's prompt asks (Acceptance 4): each batch carrying one, whatever was declared, by how many of the
    // listeners that declared `plugin.ask` ran on it, so a miss (none) and a double (two) each show and never cancel
    if (probe && scan?.kinds.has('plugin.ask')) count(ran.filter((entry) => entry.interest?.kinds?.includes('plugin.ask')).length === 1 ? 'ipc.ask.once' : 'ipc.ask.not-once');
  }

  // Validates, lifts and hands one value to `targets`, the listeners as they stood when the payload arrived (one that
  // subscribes during the delivery hears the next payload; one that unsubscribes during it still hears this one, as
  // Electron's emitter delivered), in subscription order; answers the listeners it ran. A batch nobody wants is dropped
  // here unvalidated. A batch the pre-scan cannot read (`scan` null) is one the schema refuses: it is validated so its drop
  // is logged as any invalid event's.
  function dispatch(name: EventName, targets: Entry[], payload: unknown, from: MachineRef, scan: Scan | null, probe: boolean): Entry[] {
    if (targets.length === 0) return [];
    if (probe) {
      count(`ipc.validate.${name}`);
      if (scan?.deltasAlone) count(`ipc.deltas.validate#${sessionTag(scan.bare)}`);
    }
    let given: unknown;
    try {
      given = name === 'session.opened' ? openingRead(payload) : payload;
    } catch (error) {
      console.error(`[ipc] dropped a ${name} event whose text does not read`, error);
      return [];
    }
    const checked = validateEventPayload(name, given);
    if (!checked.ok) {
      console.error(`[ipc] dropped invalid ${name} event`, checked.issues);
      return [];
    }
    if (scan === null && name === 'session.eventBatch') return []; // unreachable: the schema refuses what the pre-scan cannot read
    let lifted: typeof checked.value;
    try {
      lifted = addressing.event(name).lift(checked.value, from);
    } catch (error) {
      console.error(`[ipc] dropped ${name} event from ${from}`, error);
      return [];
    }
    const source: EventSource = { machine: from };
    // the spec's constraint: a value handed to several listeners is never mutated by one; a test build holds them to it.
    // Binary leaves (`pty.data`'s bytes) are shared, not frozen: a typed array with elements cannot be frozen, and terminal
    // output is too hot to copy per listener; no listener writes into one.
    if (FREEZES) {
      deepFreeze(lifted);
      Object.freeze(source);
    }
    for (const entry of targets) {
      if (probe) countRun(name, scan);
      try {
        entry.listener(lifted, source);
      } catch (error) {
        // a listener's fault is its own: the others still hear the event
        console.error(`[ipc] a listener of ${name} failed`, error);
      }
    }
    return targets;
  }
}

/**
 * Whether the client freezes what it delivers: in a dev or test build (Vite's and vitest's mode), and in any build an e2e
 * launch marks through the preload (`__maws_freezeEvents`, ../../../preload/event-freeze.ts), which a sampled load scene's
 * launch does not, so its tested arm pays nothing the base arm does not.
 */
export function freezesDelivered(dev: boolean, page: { __maws_freezeEvents?: unknown }): boolean {
  return dev || page.__maws_freezeEvents === true;
}
// Vite's mode is read through a cast so the module also type-checks in the node project, as `ipc` below is; the preload's
// mark is on the page's global before any page module runs.
const FREEZES = freezesDelivered((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV === true, globalThis as { __maws_freezeEvents?: unknown });

/** `session.opened`, a whole launch's one text spelled out into its events (RW5). */
function openingRead(payload: unknown): unknown {
  const { opening } = payload as { opening?: { text?: unknown } | null };
  return opening == null ? payload : { ...(payload as object), opening: spelled(opening) };
}

type Listener = (payload: unknown, from: EventSource) => void;
// a listener with what it declared; `interest` null: every payload of its name
interface Entry {
  listener: Listener;
  interest: SessionEventsInterest | null;
}
interface Channel {
  entries: Set<Entry>;
  off: () => void;
}

// What the pre-scan reads of a raw `session.eventBatch`: its session's address as the lift makes it (the machine it came
// from, then the bare id), and its events' kinds. Nothing else of the payload is read before validation.
interface Scan {
  bare: string;
  address: string;
  kinds: ReadonlySet<string>;
  deltasAlone: boolean; // every event a content delta: what an unshown stream mostly sends (Acceptance 4)
}

function prescan(payload: unknown, from: MachineRef): Scan | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { appSessionId, events } = payload as { appSessionId?: unknown; events?: unknown };
  if (typeof appSessionId !== 'string' || !Array.isArray(events)) return null;
  const kinds = new Set<string>();
  for (const event of events as unknown[]) {
    const kind = typeof event === 'object' && event !== null ? (event as { kind?: unknown }).kind : undefined;
    if (typeof kind !== 'string') return null;
    kinds.add(kind);
  }
  return { bare: appSessionId, address: `${from}${ADDRESS_SEPARATOR}${appSessionId}`, kinds, deltasAlone: kinds.size === 1 && kinds.has('assistant.block.delta') };
}

function wants(interest: SessionEventsInterest | null, scan: Scan): boolean {
  if (interest === null) return true;
  if (interest.appSessionId !== undefined && interest.appSessionId !== scan.address) return false;
  return interest.kinds === undefined || interest.kinds.some((kind) => scan.kinds.has(kind));
}

// perf-under-load M3: the pre-scan's counters, for the counted scene's H4 readings (Acceptance 4): each batch pre-scanned;
// a batch of deltas alone by its session, so the scene tells an unshown stream's from the shown one's; and each batch
// carrying a prompt ask, whatever any listener declared.
function countPrescan(scan: Scan | null): void {
  count('ipc.prescan.session.eventBatch');
  if (scan === null) return;
  if (scan.deltasAlone) count(`ipc.deltas.prescan#${sessionTag(scan.bare)}`);
  if (scan.kinds.has('plugin.ask')) count('ipc.ask.batches');
}

// a listener's run, and on a batch of deltas alone, by its session
function countRun(name: EventName, scan: Scan | null): void {
  count(`ipc.listener.${name}`);
  if (scan?.deltasAlone) count(`ipc.deltas.listener#${sessionTag(scan.bare)}`);
}

// Plain objects and arrays, all the way down; anything else (a typed array, a class's instance) is left as it is, shared.
function deepFreeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  if (!Array.isArray(value)) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
}

// the page's bridge (`window.maws`, which is the global object's in a page), read through `globalThis` so the module also
// type-checks in the node project, where a suite runs the git store over main's remote checkout (P5 O7 M4's milestone review)
export const ipc: MawsBridge = createClient(() => (globalThis as typeof globalThis & { maws: PreloadBridge }).maws);
