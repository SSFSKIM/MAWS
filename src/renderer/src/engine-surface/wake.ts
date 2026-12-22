// Acting on a resting drawing (mod client repair, U3): the engine that drew it has gone and its handles with it. A press,
// a submit or a pick starts the session with no message, so no model turn runs, waits for the place to be drawn afresh,
// and goes to the one element there that is still the same: its kind, plugin, key and visible words (a picked option
// still offered; a field's drawn value what it was, since a masked field's dots stand for text the old engine held), so a
// press on a toggle is never replayed onto the opposite act. Failing any of that nothing is sent, and one sentence says
// so; one that was sent and not answered says that instead. It belongs to one wake: 90 seconds, that one engine, and
// until the person acts elsewhere in the place or closes it. A wake under way already, whoever began it, is joined
// (main's `session.acquire`). What is typed into a resting field wakes nothing; it is sent, the last text of each field,
// once the place is drawn afresh, whatever started the session.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import { acquireSession, refusalWords } from '../sessions/acquire';
import { remoteUnavailableOf } from '../lane-b/remote-unavailable';
import { useSessions } from '../stores/sessions';
import { toast } from '../stores/notices';
import { pressNodes, type PressNode } from './kept';
import { usePaneRosters } from './pane-roster';
import { askResting, hookKey, siteKey, useSurfaceAnswers, writeTyped, type SiteAddress } from './registry';
import { WAKE_COPY } from './copy';
import type { Press } from './tree';

export const WAKE_MS = 90_000;
export const REDRAW_MS = 3_000; // a mod may draw once before it has read its own state, so the element may come a moment later
export const PANE_BACK_MS = 10_000; // how long an attached engine may take to open the pane again
const MOUNT_MS = 300; // a place on screen asks by itself; past this, nothing shows it and it is asked for here

export type Act = { kind: 'press'; href?: string } | { kind: 'submit'; value: string } | { kind: 'pick'; value: string };
// What became of an act: a handler ran; none did; it never reached the engine; or nobody knows.
export type Sent = 'ran' | 'none' | 'unsent' | 'unknown';
type Send = (press: Press) => Promise<Sent>; // to the engine, with the handle its own drawing carries

interface Waiting {
  node: PressNode;
  act: Act | { kind: 'type'; value: string };
  send: Send;
  done: (sent: boolean) => void;
}
interface Place {
  address: SiteAddress;
  client: MawsBridge;
  waiting: Waiting[]; // in the person's order; at most one act, and one text per field on each side of it
  timers: Map<'wake' | 'mount' | 'pane' | 'redraw', ReturnType<typeof setTimeout>>;
  release: (() => void) | null;
  seenLive: boolean;
  sending: boolean; // what waits is going, one at a time; each stays the person's to take back until its turn
}

const places = new Map<string, Place>();
export const useWaking = create<ReadonlySet<string>>(() => new Set()); // the places whose act waits on a wake, by siteKey

// The launch the session's attached engine is of, null with none attached: a handle is good within one launch alone.
const launchOf = ({ appSessionId }: SiteAddress): string | null => {
  const status = useSessions.getState().engine.get(appSessionId);
  return status?.process === 'ready' && status.uiSurface !== undefined ? status.launchId : null;
};
const isLive = (address: SiteAddress): boolean => launchOf(address) !== null;
const isAct = (waiting: Waiting): boolean => waiting.act.kind !== 'type';
const sameElement = (a: PressNode, b: PressNode): boolean => a.type === b.type && a.press!.plugin === b.press!.plugin && a.props.key === b.props.key;

const linkWords = (text: string, href: string): string[] => [...text.matchAll(/\[([^\]]*)\]\(\s*<?([^\s)>]+)>?[^)]*\)/g)].filter((link) => link[2] === href).map((link) => link[1]!);
// All a person can see inside a button drawn as a card: its words, and what its pictures are.
const seen = (node: unknown): unknown => {
  if (node === null || typeof node !== 'object') return node;
  const { props = {}, children = [] } = node as { props?: Record<string, unknown>; children?: unknown[] };
  return [props.label, props.text, props.alt, props.source, props.png, ...children.map(seen)];
};
// What the person read on the element; null where the act is not possible on it. `ours`: its text is now what was typed.
function wordsOf(node: PressNode, act: Waiting['act'], ours = false): string | null {
  switch (node.type) {
    case 'Input':
      return JSON.stringify([node.props.label ?? node.props.placeholder, node.props.submitLabel, ours ? null : (node.props.value ?? '')]);
    case 'Select': {
      const option = act.kind === 'pick' ? node.props.options.find((offered) => offered.value === act.value) : undefined;
      return option === undefined ? null : JSON.stringify([node.props.label, option.label ?? option.value]);
    }
    case 'Button':
      return JSON.stringify(seen(node));
    case 'Markdown': {
      const href = act.kind === 'press' ? act.href : undefined;
      if (href === undefined || !node.props.text.includes(href) || node.props.pressableLinks?.includes(href) === false) return null;
      return JSON.stringify(linkWords(node.props.text, href));
    }
  }
}

// The one element of the place's drawing now that is still the one acted on.
function again({ address }: Place, { node, act }: Waiting, ours = false): PressNode | null {
  const same = pressNodes(useSurfaceAnswers.getState().answers.get(siteKey(address))?.tree).filter((other) => sameElement(other, node));
  const words = wordsOf(node, act, ours);
  return same.length === 1 && words !== null && wordsOf(same[0]!, act, ours) === words ? same[0]! : null;
}

const tell = (text: string): void => void toast({ id: 'mod-wake', level: 'warning', text, actions: [], dismissible: true, durationMs: 8000 });
const say = (waiting: Waiting, why: string): void => tell(WAKE_COPY.notDone(waiting.act.kind, why));

function setTimer(place: Place, name: 'wake' | 'mount' | 'pane' | 'redraw', ms: number, run: () => void): void {
  if (!place.timers.has(name)) place.timers.set(name, setTimeout(run, ms));
}
function clearTimer(place: Place, name: 'wake' | 'mount' | 'pane' | 'redraw'): void {
  clearTimeout(place.timers.get(name));
  place.timers.delete(name);
}

// Whoever waits no more leaves; an empty place is let go.
function leave(place: Place, leaving: readonly Waiting[]): void {
  place.waiting = place.waiting.filter((waiting) => !leaving.includes(waiting));
  const key = siteKey(place.address);
  if (!place.waiting.some(isAct) && useWaking.getState().has(key)) useWaking.setState((s) => new Set([...s].filter((other) => other !== key)), true);
  if (!place.waiting.some(isAct)) for (const name of ['wake', 'pane'] as const) clearTimer(place, name);
  if (place.waiting.length === 0 && !place.sending) {
    clearTimer(place, 'redraw');
    clearTimer(place, 'mount');
    place.release?.();
    place.release = null;
    if (places.get(key) === place) places.delete(key);
    if (places.size === 0) unfollow();
  }
  for (const waiting of leaving) waiting.done(false);
}

function fail(place: Place, why: string): void {
  const acts = place.waiting.filter(isAct);
  for (const act of acts) say(act, why);
  leave(place, acts);
}

const paneThere = ({ appSessionId, instanceId }: SiteAddress): boolean => usePaneRosters.getState().rosters.get(appSessionId)?.panes.some((pane) => pane.id === instanceId) === true;

// One look at the place as the stores now have it: what waits goes to the drawing of the engine that runs, in order.
function look(place: Place): void {
  if (place.sending) return;
  const { address, client } = place;
  const act = place.waiting.find(isAct);
  if (!isLive(address)) {
    clearTimer(place, 'redraw');
    if (act && place.seenLive) fail(place, WAKE_COPY.stopped); // never carried over to another start
    place.seenLive = false;
    return;
  }
  place.seenLive = true;
  const { answers, hooked } = useSurfaceAnswers.getState();
  const answer = answers.get(siteKey(address));
  const gone = act !== undefined && address.component === 'Pane' ? WAKE_COPY.paneGone(act.node.press!.plugin) : WAKE_COPY.gone;
  if (hooked.get(hookKey(address.appSessionId, address.component)) === false) {
    const first = act ?? place.waiting[0];
    if (first) say(first, gone);
    return leave(place, place.waiting);
  }
  if (answer === undefined) {
    if (address.component === 'Pane' && !paneThere(address)) {
      if (act) setTimer(place, 'pane', PANE_BACK_MS, () => { clearTimer(place, 'pane'); if (!paneThere(address)) fail(place, gone); });
      return;
    }
    return setTimer(place, 'mount', MOUNT_MS, () => { clearTimer(place, 'mount'); if (isLive(address)) place.release ??= askResting(client, address); });
  }
  if (answer.failed !== undefined) return fail(place, answer.failed); // what was typed waits for a drawing still
  if (place.waiting.some((waiting) => again(place, waiting) === null)) return setTimer(place, 'redraw', REDRAW_MS, () => { clearTimer(place, 'redraw'); void send(place); });
  void send(place);
}

// Everything that waits goes, one at a time, each matched to the drawing as it is at its own turn. What has no element is
// given up. An act goes only with the words typed before it: a Save without the name it was to save is another act.
async function send(place: Place): Promise<void> {
  const { address } = place;
  const launch = launchOf(address);
  if (place.sending || launch === null) return;
  place.sending = true;
  const act = place.waiting.find(isAct);
  const lost = place.waiting.filter((waiting) => again(place, waiting) === null);
  const field = lost.find((waiting) => waiting.node.type === 'Input');
  const actStays = act !== undefined && (field !== undefined || lost.includes(act));
  if (actStays || field) say(actStays ? act : field!, field ? WAKE_COPY.retype : WAKE_COPY.gone);
  leave(place, actStays ? [...lost, act] : lost);
  const typed: PressNode[] = []; // the fields whose text is now what was sent here, or what the mod made of it
  for (let waiting = place.waiting[0]; waiting !== undefined; waiting = place.waiting[0]) {
    if (launchOf(address) !== launch) {
      fail(place, WAKE_COPY.stopped); // what was typed waits for the next engine
      break;
    }
    const ours = typed.some((node) => sameElement(node, waiting!.node));
    let node = again(place, waiting, ours);
    if (node === null) {
      say(waiting, waiting.node.type === 'Input' ? WAKE_COPY.retype : WAKE_COPY.gone);
      leave(place, [waiting]);
      continue;
    }
    // on its way: no longer anyone's to take back, nor to call unsent
    const { done } = waiting;
    waiting.done = () => {};
    leave(place, [waiting]);
    let sent = await waiting.send(node.press!);
    if (sent === 'none' && launchOf(address) === launch) {
      // redrawn meanwhile, so that handle was already another drawing's
      const handle = node.press!.handle;
      node = again(place, waiting, ours);
      if (node !== null && node.press!.handle !== handle) sent = await waiting.send(node.press!);
    }
    if (sent === 'ran') {
      if (waiting.act.kind === 'type' || waiting.act.kind === 'submit') typed.push(waiting.node);
    } else {
      if (sent === 'unknown') tell(WAKE_COPY.unknown(waiting.act.kind));
      else say(waiting, launchOf(address) !== launch ? WAKE_COPY.stopped : sent === 'unsent' ? WAKE_COPY.unreached : waiting.node.type === 'Input' ? WAKE_COPY.retype : WAKE_COPY.gone);
      if (!isAct(waiting)) fail(place, WAKE_COPY.first);
    }
    done(sent === 'ran');
  }
  place.sending = false;
  leave(place, []);
  if (place.waiting.length > 0) look(place);
}

let follows: (() => void)[] = [];
function follow(): void {
  if (follows.length > 0) return;
  const lookAll = () => { for (const place of [...places.values()]) look(place); };
  follows = [useSurfaceAnswers.subscribe(lookAll), useSessions.subscribe((s, prev) => { if (s.engine !== prev.engine) lookAll(); }), usePaneRosters.subscribe(lookAll)];
}
function unfollow(): void {
  for (const off of follows) off();
  follows = [];
}

function wait(client: MawsBridge, address: SiteAddress, waiting: Omit<Waiting, 'done'>, drop: (other: Waiting) => boolean): { place: Place; sent: Promise<boolean> } {
  const key = siteKey(address);
  let place = places.get(key);
  if (!place) places.set(key, (place = { address, client, waiting: [], timers: new Map(), release: null, seenLive: false, sending: false }));
  const dropped = place.waiting.filter(drop);
  let done!: (sent: boolean) => void;
  const sent = new Promise<boolean>((resolve) => (done = resolve));
  place.waiting = [...place.waiting, { ...waiting, done }];
  if (dropped.length > 0) leave(place, dropped);
  follow();
  return { place, sent };
}

/** An act on an element of a resting drawing. Answers whether an engine took it. */
export function actResting(client: MawsBridge, address: SiteAddress, node: PressNode, act: Act, send: Send): Promise<boolean> {
  const key = siteKey(address);
  const held = places.get(key)?.waiting.find(isAct);
  if (held && sameElement(held.node, node) && JSON.stringify(held.act) === JSON.stringify(act)) return Promise.resolve(false); // pressed twice: once is on its way
  const { place, sent } = wait(client, address, { node, act, send }, isAct);
  const mine = place.waiting.at(-1)!;
  const failMine = (why: string) => { if (place.waiting.includes(mine)) fail(place, why); };
  clearTimer(place, 'wake');
  setTimer(place, 'wake', WAKE_MS, () => failMine(WAKE_COPY.late));
  useWaking.setState((s) => new Set([...s, key]), true);
  if (isLive(address)) look(place);
  else void start(client, address).then((why) => { if (why !== null) failMine(why); });
  return sent;
}

// Starts the session with no message; the sentence of what kept it from starting, or null.
async function start(client: MawsBridge, { appSessionId }: SiteAddress): Promise<string | null> {
  const elsewhere = remoteUnavailableOf(appSessionId, 'session.acquire', 'session.ui.render');
  if (elsewhere !== null) return elsewhere;
  try {
    return refusalWords(await acquireSession(appSessionId, 'read', { requireEmptyMessage: true }, client));
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** An act on a mod's live drawing (U5; client-instance.ts) in a resting place: the drawing is still the one pressed, so only its engine is waited for. Answers whether that one draws the place now; `wanted` says whether the act still stands. */
export async function wakePlace(client: MawsBridge, address: SiteAddress, act: Act['kind'], wanted: () => boolean): Promise<boolean> {
  const key = siteKey(address);
  useWaking.setState((s) => new Set([...s, key]), true);
  const give = (why: string | null): boolean => {
    if (!places.get(key)?.waiting.some(isAct)) useWaking.setState((s) => new Set([...s].filter((other) => other !== key)), true);
    if (why !== null && wanted()) tell(WAKE_COPY.notDone(act, why));
    return why === null;
  };
  const why = isLive(address) ? null : await start(client, address);
  if (why !== null) return give(why);
  return give(await new Promise<string | null>((settle) => {
    let seenLive = false;
    const lookAgain = () => {
      if (!wanted()) return end(WAKE_COPY.gone);
      if (!isLive(address)) return seenLive ? end(WAKE_COPY.stopped) : undefined;
      seenLive = true;
      const { answers, hooked } = useSurfaceAnswers.getState();
      if (hooked.get(hookKey(address.appSessionId, address.component)) === false) return end(WAKE_COPY.gone);
      const answer = answers.get(key);
      if (answer !== undefined) end(answer.failed ?? null);
    };
    const offs = [useSurfaceAnswers.subscribe(lookAgain), useSessions.subscribe(lookAgain)];
    const late = setTimeout(() => end(WAKE_COPY.late), WAKE_MS);
    const end = (reason: string | null) => {
      clearTimeout(late);
      for (const off of offs) off();
      settle(reason);
    };
    lookAgain();
  }));
}

/** Words typed into a field of a resting drawing: kept, the field's last text, until an engine draws the field again. */
export function typeResting(client: MawsBridge, address: SiteAddress, node: PressNode, value: string, send: Send): Promise<boolean> {
  const held = places.get(siteKey(address));
  const act = held?.waiting.find(isAct);
  const elsewhere = act !== undefined && !sameElement(act.node, node);
  if (elsewhere) say(act, WAKE_COPY.wentOn);
  const after = act === undefined ? 0 : held!.waiting.indexOf(act) + 1;
  const { place, sent } = wait(client, address, { node, act: { kind: 'type', value }, send }, (other) =>
    isAct(other) ? elsewhere : sameElement(other.node, node) && (elsewhere || held === undefined || held.waiting.indexOf(other) >= after));
  if (isLive(address)) look(place);
  return sent;
}

/** The person acts on the place as the new engine draws it: an act still waiting there is no longer what they want. Words typed (`into`) leave a submit of the same field be. */
export function supersede(address: SiteAddress, into?: { plugin: string; key: string }): void {
  const place = places.get(siteKey(address));
  const act = place?.waiting.find(isAct);
  if (!place || !act || (into && act.node.press!.plugin === into.plugin && act.node.props.key === into.key)) return;
  if (into) say(act, WAKE_COPY.wentOn);
  leave(place, [act]);
}

/** The place is off screen: words typed there and not sent yet stay in its drawing, for when it is shown again. */
export function restTyped(address: SiteAddress): void {
  const typed = places.get(siteKey(address))?.waiting.filter((waiting) => waiting.act.kind === 'type') ?? [];
  if (typed.length > 0) writeTyped(address, typed.map(({ node, act }) => ({ node, value: (act as { value: string }).value })));
}

/** The place was closed, or its session was: nothing waits for it any more. */
export function dropWaiting(goes: (address: SiteAddress) => boolean): void {
  for (const place of [...places.values()]) if (goes(place.address)) leave(place, place.waiting);
}
