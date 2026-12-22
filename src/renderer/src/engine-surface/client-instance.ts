// One live drawing of a mod (`Client`; U5 of the mod client repair), kept outside React so that it outlives the place
// that shows it: a pane read again, a tab come back to, a session at rest. MAWS holds its address, its size, its clock,
// what the person does to it and what it last drew; its code runs in its mod's frame (./client-frames.ts) and answers with
// trees, which ./client-tree.ts checks. What ends one ends it alone, with one sentence in its place and the engine told
// (`session.ui.clientFault`), so that its mod can draw something else.
//
// - It is drawn again when it asks (its state changed), for new props, a new size, or a change of what it can read of the
//   window, never while a drawing is on its way, and never so often that drawing it takes the window's time (`REST`).
//   One that asks again after each of three drawings, with nothing happening between, is ended, as the engine says.
// - Its clock (`surface.every`) runs only while it can be seen: not in a hidden window, off screen or at rest, and for a
//   person who asked for less motion only while they are at it (a game still plays). A tick waits for the last one's end.
// - Its presses go to the engine first (`session.ui.clientPress`), which may refuse one; its own handler then runs in the
//   frame. One made while the session rests wakes it (./wake.ts).
import type { KeyInput, PointerInput } from '@shared/client-frame/protocol';
import type { ClientAddress } from '@shared/engine/surface';
import type { MawsBridge } from '@shared/ipc/schema';
import { isWindowActive, onWindowActivity } from '../app/window-active';
import type { Within, WithinEvent } from './actions';
import { codeOf, holdsCode, takeSeat, type Seat } from './client-frames';
import { parseClientTree } from './client-tree';
import { CLIENT_COPY } from './copy';
import { noteAsked, tick } from './order';
import { siteKey, type SiteAddress } from './registry';
import type { Press, SurfaceNode } from './tree';
import { wakePlace } from './wake';

const LOOPS_MAX = 3; // the engine's: three drawings in a row it asked for itself
const TICK_MIN_MS = 16;
const TIMERS_MAX = 32; // Desktop's
const POST_MAX = 100_000; // the engine's
const RETRIES = 3; // new drawings of its mod's that start it again after a fault
const REST = 2; // between two drawings, how many times as long as the last took to put on screen
const REST_MAX_MS = 1_000;

export interface ClientSpec {
  module: string;
  hash: string | undefined; // the code its mod had loaded when it drew this
  props: unknown;
}
export interface ClientShown {
  tree: SurfaceNode | null; // null until it has drawn, and once it has ended
  keys: boolean; // it listens for keys, so it can hold the keyboard
  pointer: boolean;
  ended: string | null; // the sentence in its place
}
const NOTHING: ClientShown = { tree: null, keys: false, pointer: false, ended: null };

// What every drawing may read of the window, and what stops their clocks.
const less = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const live = new Set<ClientInstance>();
const onWindow = () => { for (const instance of live) instance.lookAtWindow(); };
let watching: (() => void) | null = null;
function watch(instance: ClientInstance): void {
  live.add(instance);
  if (watching !== null) return;
  const off = onWindowActivity(onWindow); // the focus, and the window hidden or shown
  less?.addEventListener('change', onWindow);
  watching = () => {
    off();
    less?.removeEventListener('change', onWindow);
  };
}
function unwatch(instance: ClientInstance): void {
  live.delete(instance);
  if (live.size > 0) return;
  watching?.();
  watching = null;
}

interface Timer {
  ms: number;
  running: ReturnType<typeof setInterval> | undefined;
  turn: number; // the last tick's
}

export class ClientInstance implements Within {
  private shown = NOTHING;
  private readonly listeners = new Set<() => void>();
  private spec: ClientSpec | null = null;
  private propsKey = '';
  private seat: Seat | null = null;
  private start = 0; // each start of it; what an earlier one still awaited is nothing to this one
  private retries = 0;
  private told = '';

  private size = { columns: 0, rows: 0 };
  private focused = isWindowActive();
  private still = less?.matches === true;
  private seen = { onScreen: false, resting: false, engaged: false };

  private asked = false; // a drawing is on its way
  private owed = false; // and another is wanted after it
  private due: { timer?: ReturnType<typeof setTimeout>; frame?: number } | null = null;
  private askedAt = 0;
  private restUntil = 0;
  private drawnAt = 0;
  private loops = 0; // drawings it asked for itself since something last happened to it
  private sizes = 0; // changes of its own size since then
  private idle: (() => void)[] = [];

  private readonly timers = new Map<number, Timer>();
  private move: PointerInput | null = null;
  private moving: number | undefined;
  private moved = 0;
  private post: { data: string } | null = null;
  private posting = false;
  private handles: number[] = [];
  private retired: number[] = [];
  private acts = 0; // presses on their way
  private acted = 0; // the turn of the last handler run in the frame

  constructor(
    private readonly client: MawsBridge,
    readonly site: SiteAddress,
    private readonly plugin: string,
    private readonly key: string,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = (): ClientShown => this.shown;

  private show(next: Partial<ClientShown>): void {
    this.shown = { ...this.shown, ...next };
    for (const listener of this.listeners) listener();
  }

  private get address(): ClientAddress {
    return { plugin: this.plugin, component: this.site.component, instanceId: this.site.instanceId, client: this.key, module: this.spec?.module ?? '' };
  }

  // ---- what its mod drew ------------------------------------------------------------------------------------------------

  /** Its mod drew it (again). */
  draw(spec: ClientSpec): void {
    const before = this.spec;
    const propsKey = JSON.stringify(spec.props ?? null);
    const again = before !== null && before.hash === spec.hash && before.module === spec.module;
    this.spec = spec;
    if (!again) {
      this.propsKey = propsKey;
      this.retries = 0;
      this.told = '';
      return this.begin();
    }
    const same = propsKey === this.propsKey;
    this.propsKey = propsKey;
    if (this.shown.ended !== null) {
      if (this.retries >= RETRIES) return;
      this.retries += 1;
      return this.begin();
    }
    if (!same) this.give(spec.props);
  }

  private give(props: unknown): void {
    this.happened();
    this.seat?.send({ type: 'props', props: props ?? null });
    this.ask();
  }

  private begin(): void {
    this.stop();
    const start = (this.start += 1);
    const { site: { appSessionId }, spec } = this;
    if (spec === null) return;
    this.show(NOTHING);
    watch(this);
    if (spec.hash === undefined) return this.over('load', CLIENT_COPY.noCode, false);
    if (this.seen.resting && !holdsCode(spec.hash)) return this.show({ ended: CLIENT_COPY.asleep(this.plugin) });
    void codeOf(this.client, appSessionId, this.plugin, spec.hash).then((code) => {
      if (start !== this.start) return;
      if (typeof code === 'string') return this.over('load', code);
      const seat = takeSeat(this.client, appSessionId, code, {
        onMessage: (message) => start === this.start && this.hear(message),
        onEnd: ({ during, reason }) => start === this.start && this.over(during === 'load' ? 'load' : 'run', reason),
      });
      this.seat = seat;
      this.lookAtWindow();
      seat.send({ type: 'mount', module: spec.module, props: this.spec?.props ?? null, ...this.size, focused: this.focused, still: this.still });
      this.ask();
    });
  }

  private stop(): void {
    this.start += 1;
    this.seat?.leave();
    this.seat = null;
    unwatch(this);
    clearTimeout(this.due?.timer);
    if (this.due?.frame !== undefined) cancelAnimationFrame(this.due.frame);
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    for (const timer of this.timers.values()) clearInterval(timer.running);
    this.timers.clear();
    Object.assign(this, { due: null, asked: false, owed: false, loops: 0, sizes: 0, move: null, moving: undefined, moved: 0, post: null, posting: false, handles: [], retired: [], acts: 0, acted: 0, restUntil: 0 });
    for (const go of this.idle.splice(0)) go();
  }

  /** It ends, with a sentence in its place; the engine is told once of each reason. */
  private over(phase: 'load' | 'render' | 'run', reason: string, tell = true): void {
    this.stop();
    console.warn(`[engine-surface] ${this.plugin}: the live drawing ${this.key} ended (${phase}): ${reason}`);
    this.show({ ...NOTHING, ended: CLIENT_COPY.ended(this.plugin, reason) });
    const told = `${phase} ${reason}`;
    if (!tell || told === this.told) return;
    this.told = told;
    void this.client.invoke('session.ui.clientFault', { appSessionId: this.site.appSessionId, ...this.address, phase, reason: reason.slice(0, 200) });
  }

  // ---- drawing it -------------------------------------------------------------------------------------------------------

  private happened(): void {
    this.loops = 0;
    this.sizes = 0;
  }

  private ask(): void {
    if (this.seat === null) return;
    if (this.asked) {
      this.owed = true;
      return;
    }
    if (this.due !== null) return;
    const go = () => {
      this.due = { frame: requestAnimationFrame(() => {
        this.due = null;
        this.asked = true;
        this.askedAt = tick();
        this.seat?.send({ type: 'render' });
      }) };
    };
    const rest = this.restUntil - performance.now();
    if (rest > 0) this.due = { timer: setTimeout(go, rest) };
    else go();
  }

  private hear(message: Parameters<Parameters<typeof takeSeat>[3]['onMessage']>[0]): void {
    switch (message.type) {
      case 'drawn': {
        if (!this.asked) return this.over('run', 'it drew what nobody asked for');
        this.asked = false;
        this.drawnAt = performance.now();
        const drawn = parseClientTree(message.tree, this.plugin);
        if (drawn === null) return this.over('render', CLIENT_COPY.undrawable);
        noteAsked(drawn.tree, this.askedAt);
        this.retire(drawn.handles);
        this.show({ tree: drawn.tree, keys: message.key, pointer: message.pointer });
        if (this.owed) {
          this.owed = false;
          this.ask();
        } else for (const go of this.idle.splice(0)) go();
        return;
      }
      case 'schedule':
        if (this.loops >= LOOPS_MAX) return this.over('run', 'it set its state again after every drawing');
        this.loops += 1;
        return this.ask();
      case 'post':
        // the engine's rule: past its size it is not sent, and a later one takes the place of one still waiting
        if (message.data.length > POST_MAX) return console.debug(`[mod] ${this.plugin}: a message of ${message.data.length} characters was not sent`);
        this.post = { data: message.data };
        return void this.deliver();
      case 'timer':
        if (this.timers.size >= TIMERS_MAX) return this.over('run', `it keeps more than ${TIMERS_MAX} timers`);
        this.timers.set(message.timer, { ms: Math.max(TICK_MIN_MS, message.ms), running: undefined, turn: 0 });
        return this.runClock();
      case 'untimer':
        clearInterval(this.timers.get(message.timer)?.running);
        this.timers.delete(message.timer);
        return;
      case 'fault':
        return this.over(message.during === 'mount' ? 'load' : message.during === 'render' ? 'render' : 'run', message.message);
    }
  }

  /** What it drew is on screen: the next drawing keeps a distance that leaves the window most of its time. */
  placed(): void {
    const took = performance.now() - this.drawnAt;
    this.restUntil = performance.now() + Math.min(REST_MAX_MS, took * REST);
  }

  /** Its place holds this many cells. `own`: seen as its own drawing was put there, so perhaps its own doing. */
  measured(columns: number, rows: number, own: boolean): void {
    if (columns === this.size.columns && rows === this.size.rows) return;
    if (own && this.shown.tree !== null) {
      if (this.sizes >= LOOPS_MAX) return; // it changes its size with every drawing: it keeps the last it was told
      this.sizes += 1;
    }
    this.size = { columns, rows };
    if (this.seat === null) return;
    this.seat.send({ type: 'size', columns, rows });
    this.ask();
  }

  // The handlers of a tree two drawings back go, unless a press may still name one.
  private retire(handles: number[]): void {
    if (this.retired.length > 0 && this.acts === 0) {
      this.seat?.send({ type: 'drop', handles: this.retired });
      this.retired = [];
    }
    this.retired.push(...this.handles);
    this.handles = handles;
  }

  // ---- its clock, and what it reads of the window -----------------------------------------------------------------------

  /** Where it stands: on screen, in a session at rest, and whether the person is at it. */
  stand(seen: Partial<ClientInstance['seen']>): void {
    const woke = this.seen.resting && seen.resting === false;
    this.seen = { ...this.seen, ...seen };
    if (woke && this.shown.ended === CLIENT_COPY.asleep(this.plugin)) return this.begin();
    if (woke) void this.deliver();
    this.runClock();
  }

  lookAtWindow(): void {
    const focused = isWindowActive();
    const still = less?.matches === true;
    if (focused !== this.focused) this.change('focused', (this.focused = focused));
    if (still !== this.still) this.change('still', (this.still = still));
    this.runClock();
  }

  private change(type: 'focused' | 'still', on: boolean): void {
    if (this.seat === null) return;
    this.happened();
    this.seat.send({ type, on });
    this.ask();
  }

  private runClock(): void {
    const { onScreen, resting, engaged } = this.seen;
    const runs = onScreen && !resting && !document.hidden && (!this.still || engaged);
    for (const [id, timer] of this.timers) {
      if (!runs) {
        clearInterval(timer.running);
        timer.running = undefined;
      } else
        timer.running ??= setInterval(() => {
          if (this.seat === null || !this.seat.handled(timer.turn)) return;
          this.happened();
          timer.turn = this.seat.send({ type: 'tick', timer: id });
        }, timer.ms);
    }
  }

  // ---- what the person does ---------------------------------------------------------------------------------------------

  pointer(event: PointerInput): void {
    if (!this.shown.pointer || this.seen.resting) return;
    if (event.type === 'move') {
      this.move = event;
      this.moving ??= requestAnimationFrame(this.sendMove);
      return;
    }
    if (this.move !== null) this.sendMove(0, true);
    this.happened();
    this.seat?.send({ type: 'pointer', event });
  }

  // One move a frame, the newest, and none while the last is still being handled.
  private sendMove = (_at: number, now = false): void => {
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    this.moving = undefined;
    if (this.move === null || this.seat === null) return;
    if (!now && !this.seat.handled(this.moved)) {
      this.moving = requestAnimationFrame(this.sendMove);
      return;
    }
    const event = this.move;
    this.move = null;
    this.happened();
    this.moved = this.seat.send({ type: 'pointer', event });
  };

  pressKey(event: KeyInput): void {
    if (!this.shown.keys || this.seen.resting) return;
    this.happened();
    this.seat?.send({ type: 'key', event });
  }

  /** A press, a typed text or a pick on one of its elements. Answers whether a handler ran. */
  async act({ handle }: Press, element: string, event: WithinEvent): Promise<boolean> {
    const start = this.start;
    this.acts += 1;
    try {
      const act = event.type === 'select' ? 'pick' : event.type === 'press' ? 'press' : 'submit';
      if (this.seen.resting && !(await wakePlace(this.client, this.site, act, () => start === this.start))) return false;
      const { seat } = this;
      if (start !== this.start || seat === null) return false;
      const answer = await this.client.invoke('session.ui.clientPress', { appSessionId: this.site.appSessionId, ...this.address, element, event });
      if (!answer.ok) console.warn(`[engine-surface] ${event.type} on ${element} not sent: ${answer.error.message}`);
      if (!answer.ok || !answer.value.handled) return false;
      if (answer.value.reached !== null && start === this.start) {
        this.happened();
        this.acted = seat.send({ type: 'held', handle, event: answer.value.reached });
      }
      return true;
    } finally {
      this.acts = start === this.start ? this.acts - 1 : this.acts;
    }
  }

  /** The tree it draws once the last act on it has run; for a field (./field.ts). */
  async probe(): Promise<SurfaceNode | null> {
    const { seat } = this;
    await seat?.settled(this.acted);
    if (this.asked || this.due !== null) await new Promise<void>((go) => this.idle.push(go));
    return this.seat === seat ? this.shown.tree : null;
  }

  resting = (): boolean => this.seen.resting;

  // What it tells its mod: one at a time, the newest of those that wait, answered perhaps with its next props.
  private async deliver(): Promise<void> {
    if (this.posting || this.post === null || this.seen.resting) return;
    const start = this.start;
    this.posting = true;
    await new Promise((go) => requestAnimationFrame(go));
    if (start !== this.start) return;
    const { data } = this.post;
    this.post = null;
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      return this.over('run', 'it posted what MAWS does not read');
    }
    const answer = await this.client.invoke('session.ui.clientMessage', { appSessionId: this.site.appSessionId, ...this.address, data: value });
    if (start !== this.start) return;
    this.posting = false;
    if (!answer.ok) console.warn(`[engine-surface] a message of ${this.plugin}’s not sent: ${answer.error.message}`);
    else if (answer.value.props !== undefined) {
      const propsKey = JSON.stringify(answer.value.props ?? null);
      if (propsKey !== this.propsKey) {
        this.propsKey = propsKey;
        this.give(answer.value.props);
      }
    }
    void this.deliver();
  }

  dispose(): void {
    this.stop();
    this.spec = null;
    this.shown = NOTHING;
  }
}

// ---- those this window keeps ---------------------------------------------------------------------------------------------

const PARKED_MAX = 8; // off every place, still as they were, for when their place is shown again
const instances = new Map<string, { instance: ClientInstance; site: string; holds: number }>(); // the last let go last

const clientKey = (site: SiteAddress, plugin: string, key: string): string => `${siteKey(site)}\u0000${plugin}\u0000${key}`;

function drop(name: string): void {
  const entry = instances.get(name);
  instances.delete(name);
  entry?.instance.dispose();
}

/** The live drawing `key` of `plugin` in a place: the one there, as it was left, or a new one. */
export function clientOf(client: MawsBridge, site: SiteAddress, plugin: string, key: string): ClientInstance {
  const name = clientKey(site, plugin, key);
  let entry = instances.get(name);
  if (!entry) instances.set(name, (entry = { instance: new ClientInstance(client, { appSessionId: site.appSessionId, component: site.component, instanceId: site.instanceId }, plugin, key), site: siteKey(site), holds: 0 }));
  return entry.instance;
}

/** A place shows it. The release leaves it as it is, its clock stopped, among the last PARKED_MAX. */
export function holdClient(instance: ClientInstance): () => void {
  const held = [...instances].find(([, entry]) => entry.instance === instance);
  if (!held) return () => {};
  const [name, entry] = held;
  entry.holds += 1;
  return () => {
    entry.holds -= 1;
    if (entry.holds > 0 || instances.get(name) !== entry) return;
    instance.stand({ onScreen: false, engaged: false });
    instances.delete(name);
    if (instance.snapshot().ended !== null) return instance.dispose(); // shown again, it starts again
    instances.set(name, entry);
    const parked = [...instances].filter(([, { holds }]) => holds === 0);
    for (const [oldest] of parked.slice(0, -PARKED_MAX)) drop(oldest);
  };
}

/** A place was drawn again: its live drawings that its mods no longer draw there end. */
export function keepClients(site: SiteAddress, drawn: ReadonlySet<string>): void {
  const place = siteKey(site);
  for (const [name, entry] of instances) if (entry.site === place && !drawn.has(name.slice(place.length + 1))) drop(name);
}
export const clientIn = (plugin: string, key: string): string => `${plugin}\u0000${key}`;

/** Their session was closed or archived, or their pane closed. */
export function dropClients(goes: (site: SiteAddress) => boolean): void {
  for (const [name, { instance }] of instances) if (goes(instance.site)) drop(name);
}
