// One live drawing of a mod (`Client`; U5 of the mod client repair), kept outside React so that it outlives the place
// that shows it: a pane read again, a tab come back to, a session at rest. MAWS holds its address, its size, its clock,
// what the person does to it and what it last drew; its code runs in its mod's frame (./client-frames.ts) and answers with
// trees, which ./client-tree.ts checks. What ends one ends it alone, with one sentence in its place and the engine told
// (`session.ui.clientFault`), so that its mod can draw something else.
//
// - It is drawn again when it asks (its state changed), for new props, a new size, or a change of what it can read of the
//   window, never while a drawing is on its way, and in its mod's turns (./client-frames.ts).
//   One that asks again after each of three drawings, with nothing happening between, is ended, as the engine says.
// - Its clock (`surface.every`) runs only while it can be seen: not in a hidden window, off screen or at rest. Seen again
//   it draws at once, a tick that fell due meanwhile first, so that nothing out of date stands. It runs on for a person
//   who asked for less motion: the drawing is told, and knows a countdown from an animation. A tick waits for the last
//   one's end.
// - Its presses go to the engine first (`session.ui.clientPress`), which may refuse one; its own handler then runs in the
//   frame. One made while the session rests waits as on any drawing at rest (./wake.ts).
import type { KeyInput, PointerInput } from '@shared/client-frame/protocol';
import type { ClientAddress } from '@shared/engine/surface';
import type { MawsBridge } from '@shared/ipc/schema';
import { isWindowActive, onWindowActivity } from '../app/window-active';
import { fateOf, type Within, type WithinEvent } from './actions';
import { codeOf, holdsCode, takeSeat, type Seat, type SeatHandlers } from './client-frames';
import { parseClientTree } from './client-tree';
import { CLIENT_COPY } from './copy';
import { noteAsked, tick } from './order';
import { pressNodes } from './kept';
import { siteKey, useSurfaceAnswers, type SiteAddress } from './registry';
import type { Press, SurfaceNode } from './tree';
import { actResting, supersede, typeResting, type Own, type Sent } from './wake';

const LOOPS_MAX = 3; // the engine's: three drawings in a row it asked for itself
const TICK_MIN_MS = 16;
const TICK_MAX_MS = 2 ** 31 - 1; // past it the page's own timer runs at once
const TIMERS_MAX = 32; // Desktop's
const RETRIES = 3; // new drawings of its mod's that start it again after a fault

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
  due: number; // when it next ticks
  running: ReturnType<typeof setTimeout> | undefined;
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
  private seen = { onScreen: false, resting: false };
  private runs = false; // its clock

  private asked = false; // a drawing is on its way
  private owed = false; // and another is wanted after it
  private waits = false; // for its turn
  private due: number | undefined; // the frame it draws in
  private askedAt = 0;
  private drawnAt: number | null = null; // when what is not yet on screen came; none while no place shows it
  private loops = 0; // drawings it asked for itself since something last happened to it
  private sizes = 0; // changes of its own size since the person, or its mod, last did something to it
  private refused = { columns: -1, rows: -1 }; // the size of its own it was not told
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
    readonly plugin: string,
    readonly key: string,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.drawnAt = null;
    };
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
    this.happened(true);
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
      const take = () => takeSeat(this.client, appSessionId, this.plugin, code, {
        onTurn: () => {
          if (start !== this.start) return;
          this.due = requestAnimationFrame(() => {
            this.due = undefined;
            this.waits = false;
            this.asked = true;
            this.askedAt = tick();
            this.seat?.send({ type: 'render' });
          });
        },
        onMessage: (message) => start === this.start && this.hear(message),
        onEnd: ({ during, reason }) => start === this.start && this.over(during === 'load' ? 'load' : 'run', reason),
      });
      let seat = take();
      while (seat === null && dropParked()) seat = take(); // one no longer shown makes room
      if (seat === null) return this.over('load', CLIENT_COPY.tooMany, false);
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
    if (this.due !== undefined) cancelAnimationFrame(this.due);
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    for (const timer of this.timers.values()) clearTimeout(timer.running);
    this.timers.clear();
    Object.assign(this, { drawnAt: null, waits: false, due: undefined, asked: false, owed: false, loops: 0, sizes: 0, move: null, moving: undefined, moved: 0, post: null, posting: false, handles: [], retired: [], acts: 0, acted: 0 });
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

  // A tick is the drawing's own doing, so it may draw again and still not grow without end.
  private happened(fromOutside: boolean): void {
    this.loops = 0;
    if (fromOutside) this.sizes = 0;
  }

  private ask(): void {
    if (this.seat === null) return;
    if (this.asked) {
      this.owed = true;
      return;
    }
    if (this.waits) return;
    this.waits = true;
    this.seat.ask();
  }

  private hear(message: Parameters<SeatHandlers['onMessage']>[0]): void {
    switch (message.type) {
      case 'drawn': {
        if (!this.asked) return this.over('run', 'it drew what nobody asked for');
        this.asked = false;
        this.drawnAt = this.listeners.size > 0 ? performance.now() : null;
        this.seat!.drawn();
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
        this.post = { data: message.data };
        return void this.deliver();
      case 'timer':
        if (this.timers.size >= TIMERS_MAX) return this.over('run', `it keeps more than ${TIMERS_MAX} timers`);
        this.timers.set(message.timer, { ms: Math.min(TICK_MAX_MS, Math.max(TICK_MIN_MS, message.ms)), due: 0, running: undefined, turn: 0 });
        this.seat?.clock(this.runs);
        this.wind(message.timer, true);
        return;
      case 'untimer':
        clearTimeout(this.timers.get(message.timer)?.running);
        this.timers.delete(message.timer);
        if (this.timers.size === 0) this.seat?.clock(false);
        return;
      case 'fault':
        return this.over(message.during === 'mount' ? 'load' : message.during === 'render' ? 'render' : 'run', message.message);
    }
  }

  /** What it drew is on screen; its cost counts once, not again as its place is shown again. */
  placed(): void {
    if (this.drawnAt === null) return;
    this.seat?.placed(performance.now() - this.drawnAt);
    this.drawnAt = null;
  }

  /** Its place holds this many cells. `own`: seen as its own drawing was put there, so perhaps its own doing. */
  measured(columns: number, rows: number, own: boolean): void {
    if (columns === this.size.columns && rows === this.size.rows) return;
    if (own && this.shown.tree !== null) {
      if (this.sizes >= LOOPS_MAX) return void (this.refused = { columns, rows }); // it changes its size with every drawing: it keeps the last it was told
      this.sizes += 1;
    } else if (columns === this.refused.columns && rows === this.refused.rows) return; // the same, seen again by the page
    this.refused = { columns: -1, rows: -1 };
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

  /** Where it stands: on screen, and in a session at rest. */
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
    this.happened(true);
    this.seat.send({ type, on });
    this.ask();
  }

  private runClock(): void {
    const runs = this.seen.onScreen && !this.seen.resting && !document.hidden;
    if (runs === this.runs) return;
    this.runs = runs;
    if (this.timers.size > 0) this.seat?.clock(runs);
    if (runs && this.seat !== null) {
      this.happened(true);
      this.ask();
    }
    for (const id of this.timers.keys()) this.wind(id);
  }

  // Sets a timer for its next tick, which may have fallen due while the clock stood.
  private wind(id: number, fresh = false): void {
    const timer = this.timers.get(id);
    if (!timer) return;
    clearTimeout(timer.running);
    const now = performance.now();
    if (fresh) timer.due = now + timer.ms;
    timer.running = !this.runs
      ? undefined
      : setTimeout(() => {
        if (this.seat?.handled(timer.turn)) {
          this.happened(false);
          timer.turn = this.seat.send({ type: 'tick', timer: id });
        }
        timer.due += timer.ms;
        this.wind(id, timer.due <= performance.now()); // ticks missed are not made up for
      }, Math.max(0, timer.due - now));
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
    this.happened(true);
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
    this.happened(true);
    this.moved = this.seat.send({ type: 'pointer', event });
  };

  pressKey(event: KeyInput): void {
    if (!this.shown.keys || this.seen.resting) return;
    this.happened(true);
    this.seat?.send({ type: 'key', event });
  }

  /** A press, a typed text or a pick on one of its elements. Answers whether a handler ran. */
  async act(press: Press, element: string, event: WithinEvent): Promise<boolean> {
    const { client, site, start } = this;
    this.acts += 1;
    try {
      const send = ({ handle }: Press) => this.send(start, handle, element, event);
      const typed = event.type === 'input' && event.kind === 'change' ? event.value : null;
      if (!this.seen.resting) {
        supersede(site, typed === null ? undefined : { plugin: this.plugin, key: element });
        return (await send(press)) === 'ran';
      }
      const node = pressNodes(this.shown.tree).find((held) => held.press!.handle === press.handle);
      if (node === undefined) return false;
      if (typed !== null) return await typeResting(client, site, node, typed, send, this.own);
      const act = event.type === 'press' ? ({ kind: 'press' } as const) : ({ kind: event.type === 'select' ? 'pick' : 'submit', value: event.value } as const);
      return await actResting(client, site, node, act, send, this.own);
    } finally {
      if (start === this.start) this.acts -= 1;
    }
  }

  // To the engine, which may refuse it, and then to its handler in the frame.
  private async send(start: number, handle: number, element: string, event: WithinEvent): Promise<Sent> {
    if (start !== this.start || this.seat === null) return 'unsent';
    const answer = await this.client.invoke('session.ui.clientPress', { appSessionId: this.site.appSessionId, ...this.address, element, event });
    const fate = fateOf(`${event.type} on ${element}`, answer);
    if (fate === 'ran' && answer.ok && answer.value.reached !== null && start === this.start) {
      this.happened(true);
      this.acted = this.seat!.send({ type: 'held', handle, event: answer.value.reached });
    }
    return fate;
  }

  // What waits on a wake: whether the place, drawn afresh, still draws this one with the code it runs.
  private readonly own: Own = {
    holds: () => {
      const answer = useSurfaceAnswers.getState().answers.get(siteKey(this.site));
      return answer?.clientModules?.[this.plugin] === this.spec?.hash && clientsIn(answer?.tree ?? '').includes(clientIn(this.plugin, this.key));
    },
    write: (node, value) => {
      const written = (at: SurfaceNode): SurfaceNode =>
        at === node ? ({ ...node, props: { ...node.props, value } } as SurfaceNode) : typeof at !== 'string' && 'children' in at && at.children ? ({ ...at, children: at.children.map(written) } as SurfaceNode) : at;
      if (this.shown.tree !== null) this.show({ tree: written(this.shown.tree) });
    },
  };

  /** The tree it draws once the last act on it has run; for a field (./field.ts). */
  async probe(): Promise<SurfaceNode | null> {
    const { seat } = this;
    await seat?.settled(this.acted);
    if (this.asked || this.waits) await new Promise<void>((go) => this.idle.push(go));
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
interface Entry {
  instance: ClientInstance;
  holds: number;
}
const instances = new Map<string, Entry>(); // the last let go last

export const clientIn = (plugin: string, key: string): string => `${plugin}\u0000${key}`;
const clientKey = (site: SiteAddress, plugin: string, key: string): string => `${siteKey(site)}\u0000${clientIn(plugin, key)}`;

/** Every live drawing a tree holds, by its mod and key. */
export function clientsIn(tree: SurfaceNode, found: string[] = []): string[] {
  if (typeof tree === 'string') return found;
  if (tree.type === 'Client') found.push(clientIn(tree.client.plugin, tree.props.key));
  else if ('children' in tree) for (const child of tree.children ?? []) clientsIn(child, found);
  return found;
}

function drop(name: string): void {
  const entry = instances.get(name);
  instances.delete(name);
  entry?.instance.dispose();
}
const parked = (): string[] => [...instances].filter(([, { holds }]) => holds === 0).map(([name]) => name);
function dropParked(): boolean {
  const [oldest] = parked();
  if (oldest !== undefined) drop(oldest);
  return oldest !== undefined;
}

/** The live drawing `key` of `plugin` in a place: the one there, as it was left, or a new one. */
export function clientOf(client: MawsBridge, site: SiteAddress, plugin: string, key: string): ClientInstance {
  const name = clientKey(site, plugin, key);
  let entry = instances.get(name);
  if (!entry) instances.set(name, (entry = { instance: new ClientInstance(client, { appSessionId: site.appSessionId, component: site.component, instanceId: site.instanceId }, plugin, key), holds: 0 }));
  return entry.instance;
}

/** A place shows it. The release leaves it as it is, its clock stopped, among the last PARKED_MAX. */
export function holdClient(instance: ClientInstance): () => void {
  const name = clientKey(instance.site, instance.plugin, instance.key);
  const known = instances.get(name);
  const entry = known?.instance === instance ? known : { instance, holds: 0 }; // dropped since it was found
  if (known === undefined) instances.set(name, entry);
  entry.holds += 1;
  const letGo = () => {
    if (entry.holds > 0) return;
    if (instances.get(name) !== entry) return instance.dispose();
    instance.stand({ onScreen: false });
    instances.delete(name);
    if (instance.snapshot().ended !== null) return instance.dispose(); // shown again, it starts again
    instances.set(name, entry);
    for (const oldest of parked().slice(0, -PARKED_MAX)) drop(oldest);
  };
  return () => {
    entry.holds -= 1;
    queueMicrotask(letGo); // it may stand elsewhere in the same drawing, whose region takes hold after this one lets go
  };
}

/** A place was drawn again: its live drawings that its mods no longer draw there end. */
export function keepClients(site: SiteAddress, drawn: ReadonlySet<string>): void {
  const place = siteKey(site);
  for (const [name, { instance }] of instances) if (siteKey(instance.site) === place && !drawn.has(clientIn(instance.plugin, instance.key))) drop(name);
}

/** Their session was closed or archived, or their pane closed. */
export function dropClients(goes: (site: SiteAddress) => boolean): void {
  for (const [name, { instance }] of instances) if (goes(instance.site)) drop(name);
}
