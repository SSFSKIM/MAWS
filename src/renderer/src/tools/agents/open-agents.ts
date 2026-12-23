// How the person left each session's tree of agents, one state for its card and its panel (the UX wave's U8b document, M5
// decision 4; docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): the branches they opened, by task id, and the
// card's own fold and its earlier agents, null where they never chose. A pinned panel that follows another session reads
// that session's. Kept across restarts under `agents.tree`: read once at the first use, written 250 ms after the last act
// and at once when the page unloads. An act before the read answered is drawn at once and applied over what it brings.
import { create } from 'zustand';
import type { AppSessionId, TaskId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { AGENTS_TREE_BRANCHES_MAX, AGENTS_TREE_SESSIONS_MAX, AgentsTreeSchema, type AgentsTree } from '@shared/ipc/schema/layout';
import { ipc } from '../../ipc/client';

export const AGENTS_TREE_KEY = 'agents.tree';
export const AGENTS_TREE_WRITE_DELAY_MS = 250;

export interface CardFolds {
  card: boolean | null;
  earlier: boolean | null;
}
export interface OpenAgents {
  open: ReadonlyMap<AppSessionId, ReadonlySet<TaskId>>; // the session changed last is last, as is the branch opened last
  folds: ReadonlyMap<AppSessionId, CardFolds>;
  load(): Promise<void>; // the first call reads; later calls share it
  toggle(appSessionId: AppSessionId, taskId: TaskId): void;
  setAll(appSessionId: AppSessionId, branches: readonly TaskId[]): void; // these open and no other
  fold(appSessionId: AppSessionId, folds: Partial<CardFolds>): void;
}

type Held = Pick<OpenAgents, 'open' | 'folds'>;
const NONE: ReadonlySet<TaskId> = new Set();
const NEVER: CardFolds = { card: null, earlier: null };
/** A session's open parents; one empty set for a session with none, so a selector's answer stays the same object. */
export const openOf = (state: Pick<OpenAgents, 'open'>, appSessionId: AppSessionId): ReadonlySet<TaskId> => state.open.get(appSessionId) ?? NONE;
export const foldsOf = (state: Pick<OpenAgents, 'folds'>, appSessionId: AppSessionId): CardFolds => state.folds.get(appSessionId) ?? NEVER;

function withLast<V>(map: ReadonlyMap<AppSessionId, V>, id: AppSessionId, value: V): ReadonlyMap<AppSessionId, V> {
  const next = new Map(map);
  next.delete(id);
  return next.set(id, value);
}

// The session's folds go last with its branches: the order the sessions are written in, and dropped by, is that of the folds
const opened = (held: Held, id: AppSessionId, open: ReadonlySet<TaskId>): Held => ({ open: withLast(held.open, id, open), folds: withLast(held.folds, id, foldsOf(held, id)) });

function toStored({ open, folds }: Held): AgentsTree {
  const ids = [...new Set([...folds.keys(), ...open.keys()])];
  const sessions = ids.map((session) => ({ session, open: [...openOf({ open }, session)].slice(-AGENTS_TREE_BRANCHES_MAX), ...foldsOf({ folds }, session) }));
  return { version: 1, sessions: sessions.filter((one) => one.open.length > 0 || one.card !== null || one.earlier !== null).slice(-AGENTS_TREE_SESSIONS_MAX) };
}

function fromStored(value: unknown): Held {
  const read = AgentsTreeSchema.safeParse(value);
  const sessions = read.success ? read.data.sessions : [];
  return {
    open: new Map(sessions.map((one) => [one.session as AppSessionId, new Set(one.open as TaskId[])])),
    folds: new Map(sessions.map(({ session, card, earlier }) => [session as AppSessionId, { card, earlier }])),
  };
}

export function createOpenAgents(client: Pick<MawsBridge, 'invoke'>, delay = AGENTS_TREE_WRITE_DELAY_MS) {
  let reading: Promise<void> | null = null;
  let loaded = false;
  let early: ((held: Held) => Partial<Held>)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unloadHooked = false;
  return create<OpenAgents>()((set, get) => {
    const failed = (what: string, error: unknown) => console.error(`[agents] ${what} ${AGENTS_TREE_KEY} failed`, error);
    const write = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      void client.invoke('layout.set', { key: AGENTS_TREE_KEY, value: toStored(get()) }).then(
        (result) => void (!result.ok && failed('layout.set', result.error)),
        (error: unknown) => failed('layout.set', error),
      );
    };
    const schedule = () => {
      if (!unloadHooked && typeof window !== 'undefined') {
        unloadHooked = true;
        window.addEventListener('beforeunload', () => timer !== null && write());
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(write, delay);
    };
    const act = (change: (held: Held) => Partial<Held>) => {
      set(change(get()));
      if (loaded) return schedule();
      early.push(change);
      void get().load();
    };
    const answered = (value: unknown) => {
      let held = fromStored(value);
      for (const change of early) held = { ...held, ...change(held) };
      const acted = early.length > 0;
      early = [];
      loaded = true;
      set(held);
      if (acted) schedule();
    };
    return {
      open: new Map(),
      folds: new Map(),
      load() {
        reading ??= (async () => {
          try {
            const result = await client.invoke('layout.get', { key: AGENTS_TREE_KEY });
            if (!result.ok) failed('layout.get', result.error);
            answered(result.ok ? result.value.value : null);
          } catch (error) {
            failed('layout.get', error);
            answered(null);
          }
        })();
        return reading;
      },
      toggle(id, taskId) {
        const opens = !openOf(get(), id).has(taskId); // the state the person saw it reach
        act((held) => {
          const next = new Set(openOf(held, id));
          next.delete(taskId);
          if (opens) next.add(taskId);
          return opened(held, id, next);
        });
      },
      setAll: (id, branches) => act((held) => opened(held, id, new Set(branches))),
      fold: (id, folds) => act((held) => ({ folds: withLast(held.folds, id, { ...foldsOf(held, id), ...folds }) })),
    };
  });
}

export const useOpenAgents = createOpenAgents(ipc);
