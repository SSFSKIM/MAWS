// The look each session's mods set (mod client repair, U6), as the engine holds it: MAWS asks `Theme` of every session
// attached here, so the look of the one brought to the front is already known and changes with the session. The engine
// answers in parts (2.1.337): `theme` has the colours, the mode, a still ground and the hashes of a sound and a style;
// `backdrop` has a live scene's drawing, and stands alone where a look sets nothing else; `sound:<hash>` and
// `style:<hash>` never change, so each is read once. All of a session's look lands together.
//
// A session at rest keeps its look, and so does one whose engine has just started and whose mods have not set it again
// yet: for `GRACE_MS` after an attach or a reload an engine that says "none" is not believed.
import { create } from 'zustand';
import { placesRefused, SURFACE_SUPPORT } from '@shared/engine/surface';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { remoteUnavailableOf } from '../lane-b/remote-unavailable';
import { useSessions } from '../stores/sessions';
import type { Mode } from './colours';

export interface Glass {
  blur?: number;
  tint?: string;
  opacity?: number;
}
export interface Look {
  mod: string; // the mod that set it, by the name the engine knows it by
  mode: Mode | null; // the mode it asks the window for
  colors?: unknown; // `ThemeColors`
  ground?: unknown; // a still backdrop, `ThemeGround`
  scene?: { tree: unknown; glass: Glass | false }; // a live one's drawing, as the engine answered it
  sound?: unknown; // `ThemeSound`
  style?: unknown; // `ThemeStyle`
}

interface Looks {
  looks: ReadonlyMap<AppSessionId, Look>;
}
export const useLooks = create<Looks>()(() => ({ looks: new Map() }));

const ASK_MS = 500; // at most one ask of a session's look in this time, however often its mod sets it
const UNNAMED_MS = 2_000;
const GRACE_MS = 10_000;
const PARTS_KEPT = 64;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const modeOf = (props: Record<string, unknown>): Mode | null => (props.overrideColorScheme === 'light' || props.overrideColorScheme === 'dark' ? props.overrideColorScheme : null);
const nameOf = (props: Record<string, unknown>): string | null => (typeof props.plugin === 'string' && props.plugin !== '' ? props.plugin : null);
const hashOf = (value: unknown): string | null => (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : null);

interface Watch {
  since: number; // when its engine attached, or last loaded its plugins
  observedAt: string | null;
  askedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  due: number;
  asking: boolean;
  again: boolean;
}

export function connectLooks(client: MawsBridge): () => void {
  if (!SURFACE_SUPPORT.draws.Theme) return () => {};
  const watched = new Map<AppSessionId, Watch>();
  const parts = new Map<string, unknown>(); // sounds and styles, by their hash

  const put = (id: AppSessionId, look: Look | null) =>
    useLooks.setState(({ looks }) => {
      if (look === null && !looks.has(id)) return {};
      const before = looks.get(id);
      if (look !== null && before !== undefined && JSON.stringify(before) === JSON.stringify(look)) return {}; // set again as it was
      const next = new Map(looks);
      if (look === null) next.delete(id);
      else next.set(id, look);
      return { looks: next };
    });

  // null: the host asks no `Theme`; undefined: no answer this time
  const ask = async (id: AppSessionId, instanceId: string) => {
    const result = await client.invoke('session.ui.renderSite', { appSessionId: id, component: 'Theme', instanceId, props: {} });
    if (result.ok) return result.value;
    if (placesRefused('Theme', result.error).length > 0) return null;
    console.warn(`[look] Theme ${instanceId.slice(0, 16)} not read: ${result.error.message}`);
    return undefined;
  };
  const part = async (id: AppSessionId, kind: 'sound' | 'style', hash: string | null): Promise<unknown> => {
    if (hash === null) return undefined;
    const key = `${kind}:${hash}`;
    if (parts.has(key)) return parts.get(key);
    const value = (await ask(id, key))?.props[kind];
    if (value === undefined) return undefined;
    parts.set(key, value);
    if (parts.size > PARTS_KEPT) parts.delete(parts.keys().next().value!);
    return value;
  };

  /** The session's look now; undefined where the engine did not say. */
  const read = async (id: AppSessionId): Promise<Look | null | undefined> => {
    const [theme, backdrop] = await Promise.all([ask(id, 'theme'), ask(id, 'backdrop')]);
    if (theme === null || backdrop === null) return null;
    if (theme === undefined || backdrop === undefined) return undefined;
    const mod = nameOf(theme.props) ?? nameOf(backdrop.props);
    if (mod === null) return null;
    const scene = typeof backdrop.props.scene === 'string';
    const [sound, style] = await Promise.all([part(id, 'sound', hashOf(theme.props.soundHash)), part(id, 'style', hashOf(theme.props.styleHash))]);
    return {
      mod,
      mode: modeOf(theme.props) ?? modeOf(backdrop.props),
      ...(isRecord(theme.props.colors) && { colors: theme.props.colors }),
      ...(!scene && isRecord(theme.props.backdrop) && { ground: theme.props.backdrop }),
      ...(scene && { scene: { tree: backdrop.tree, glass: backdrop.props.glass === false ? false : isRecord(backdrop.props.glass) ? (backdrop.props.glass as Glass) : {} } }),
      ...(sound !== undefined && { sound }),
      ...(style !== undefined && { style }),
    };
  };

  const run = async (id: AppSessionId, watch: Watch) => {
    if (watched.get(id) !== watch) return;
    if (watch.asking) {
      watch.again = true;
      return;
    }
    if (remoteUnavailableOf(id, 'session.ui.renderSite') !== null) return;
    watch.asking = true;
    watch.again = false;
    watch.askedAt = Date.now();
    const since = watch.since;
    const look = await read(id);
    watch.asking = false;
    if (watched.get(id) !== watch) return;
    if (watch.since !== since) return soon(id, watch); // another engine's, or before a reload
    if (watch.again) soon(id, watch); // what was read still stands meanwhile: a scene redrawn all the time is never waited out
    if (look === undefined) return;
    const left = watch.since + GRACE_MS - Date.now();
    if (look === null && left > 0 && useLooks.getState().looks.has(id)) return soon(id, watch, left);
    put(id, look);
  };
  const soon = (id: AppSessionId, watch: Watch, wait = 0) => {
    const now = Date.now();
    const due = Math.max(now + wait, watch.askedAt + ASK_MS);
    if (watch.timer !== null) {
      if (watch.due <= due) return;
      clearTimeout(watch.timer);
    }
    watch.due = due;
    watch.timer = setTimeout(() => {
      watch.timer = null;
      void run(id, watch);
    }, Math.max(due - now, 0));
  };
  const drop = (id: AppSessionId) => {
    const watch = watched.get(id);
    if (watch && watch.timer !== null) clearTimeout(watch.timer);
    watched.delete(id);
  };

  const follow = (engine: ReadonlyMap<AppSessionId, EngineSessionStatus>) => {
    for (const [id, status] of engine) {
      const attached = status.process === 'ready' && status.uiSurface !== undefined;
      const watch = watched.get(id);
      if (!attached) drop(id);
      else if (!watch || watch.observedAt !== status.pluginsObservedAt) {
        const next = watch ?? { since: 0, observedAt: null, askedAt: 0, timer: null, due: 0, asking: false, again: false };
        next.since = Date.now();
        next.observedAt = status.pluginsObservedAt;
        watched.set(id, next);
        soon(id, next);
      }
    }
    for (const id of [...watched.keys()]) if (!engine.has(id)) drop(id);
  };
  follow(useSessions.getState().engine);
  const offSessions = useSessions.subscribe((s, before) => {
    if (s.engine !== before.engine) follow(s.engine);
    if (s.records !== before.records) for (const id of useLooks.getState().looks.keys()) if (s.records.get(id)?.archived && !watched.has(id)) put(id, null);
  });
  const offRemoved = client.on('session.removed', ({ appSessionId }) => {
    drop(appSessionId as AppSessionId);
    put(appSessionId as AppSessionId, null);
  });
  const offEvents = listenToLaunch(client, { kinds: ['plugin.invalidate'] }, { events({ how, appSessionId, events }) {
    const watch = watched.get(appSessionId as AppSessionId);
    if (!watch || how === 'whole') return; // a look is read as its session is first watched
    const stale = events.filter((event) => event.kind === 'plugin.invalidate');
    if (stale.some((event) => event.instances?.some(({ component }) => component === 'Theme'))) soon(appSessionId as AppSessionId, watch);
    // one that names no instance may be about the look, and is mostly about a drawing that moves
    else if (stale.some((event) => event.instances === undefined)) soon(appSessionId as AppSessionId, watch, UNNAMED_MS);
  }, part() {} /* as the whole */, readAgain(appSessionId) {
    const watch = watched.get(appSessionId);
    if (watch) soon(appSessionId, watch);
  } });
  return () => {
    for (const id of [...watched.keys()]) drop(id);
    offSessions();
    offRemoved();
    offEvents();
  };
}
