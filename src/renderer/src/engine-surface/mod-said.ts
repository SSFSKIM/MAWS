// What each session's mods have said to the person outside their drawings (mod client repair, U3): the pinned status line
// (`plugin.status`) and the last log line, by plugin. Heard live for every session,
// shown or not, so a session that rests keeps the lines of the engine that has gone; the next engine's take their place
// once it is attached. A window opened later learns a running session's status lines from its transcript (`seedStatus`).
import { create } from 'zustand';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { useSessions } from '../stores/sessions';

interface Said<T> {
  value: T;
  past: boolean; // of an engine that has gone
}
export interface ModStatus {
  text: string;
  at: string;
}
interface SessionSaid {
  status: ReadonlyMap<string, Said<ModStatus>>; // the most recently set last
  log: ReadonlyMap<string, Said<string>>;
}
const NOTHING: SessionSaid = { status: new Map(), log: new Map() };
const TEXT_MAX = 300;
const cut = (text: string): string => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text);

export const useModSaid = create<ReadonlyMap<AppSessionId, SessionSaid>>(() => new Map());

const change = (appSessionId: AppSessionId, next: (said: SessionSaid) => SessionSaid): void =>
  useModSaid.setState((s) => {
    const before = s.get(appSessionId) ?? NOTHING;
    const after = next(before);
    return after === before ? s : new Map(s).set(appSessionId, after);
  }, true);
const put = <T>(map: ReadonlyMap<string, Said<T>>, plugin: string, value: T | null): ReadonlyMap<string, Said<T>> => {
  const next = new Map(map);
  next.delete(plugin);
  if (value !== null) next.set(plugin, { value, past: false });
  return next;
};
const each = (said: SessionSaid, of: <T>(map: ReadonlyMap<string, Said<T>>) => ReadonlyMap<string, Said<T>>): SessionSaid => ({ status: of(said.status), log: of(said.log) });

/** The session's engine has gone: what its mods said stays, as the past engine's. */
export const saidByPast = (appSessionId: AppSessionId): void => {
  if (useModSaid.getState().has(appSessionId)) change(appSessionId, (said) => each(said, (map) => new Map([...map].map(([plugin, { value }]) => [plugin, { value, past: true }]))));
};
/** An engine is attached: only its own mods' words count now, those said before it was attached among them. */
export const dropPast = (appSessionId: AppSessionId): void => {
  if (useModSaid.getState().has(appSessionId)) change(appSessionId, (said) => each(said, (map) => new Map([...map].filter(([, { past }]) => !past))));
};
export const forgetSaid = (appSessionId: AppSessionId): void => {
  if (useModSaid.getState().has(appSessionId)) useModSaid.setState((s) => new Map([...s].filter(([id]) => id !== appSessionId)), true);
};

/** The session's status lines as they are kept across a restart of the app, and as they are read back: a past engine's, or, of a session that ran on (`live`), its mods' own, each until its mod says another. */
export const savedStatus = (appSessionId: AppSessionId): { plugin: string; text: string; at: string }[] => [...(useModSaid.getState().get(appSessionId)?.status ?? [])].map(([plugin, { value }]) => ({ plugin, ...value }));
export function restoreStatus(appSessionId: AppSessionId, lines: readonly { plugin: string; text: string; at: string }[], live: boolean): void {
  if (lines.length === 0) return;
  change(appSessionId, (said) => ({ ...said, status: new Map([...lines.filter(({ plugin }) => !said.status.has(plugin)).map(({ plugin, text, at }) => [plugin, { value: { text, at }, past: !live }] as const), ...said.status]) }));
}

/** The status lines a running session's transcript holds, which it read whole: they stand for what was heard here. */
export function seedStatus(appSessionId: AppSessionId, status: ReadonlyMap<string, ModStatus>): void {
  if (status.size > 0) change(appSessionId, (said) => ({ ...said, status: new Map([...status].map(([plugin, value]) => [plugin, { value, past: false }])) }));
}

export function connectModSaid(client: MawsBridge): () => void {
  // a launch told tells what was said before this window heard the session; of one that is over, nothing is its mods' now
  const over = (id: AppSessionId) => [undefined, 'exited'].includes(useSessions.getState().engine.get(id)?.process);
  const hear = (id: AppSessionId, events: readonly SessionEvent[]) => {
    for (const event of events) {
      if (event.kind === 'plugin.status') change(id, (said) => ({ ...said, status: put(said.status, event.plugin, event.text === '' ? null : { text: event.text, at: event.at }) }));
      else if (event.kind === 'plugin.log') change(id, (said) => ({ ...said, log: put(said.log, event.plugin, cut(event.text)) }));
    }
  };
  return listenToLaunch(client, { kinds: ['plugin.status', 'plugin.log'] }, {
    events: ({ how, appSessionId, events }) => void ((how === 'whole' && over(appSessionId)) || hear(appSessionId, events)),
    part: ({ appSessionId, launch }) => void (over(appSessionId) || hear(appSessionId, launch.events)), // each mod's newest line is among what it has of before
    readAgain() {}, // the launch, told next, tells the lines that stand
  });
}

export interface ModLine {
  plugin: string;
  text: string;
}
/** A session's status lines, newest first. */
export const statusLines = (said: SessionSaid | undefined): ModLine[] => [...(said?.status ?? [])].map(([plugin, { value }]) => ({ plugin, text: value.text })).reverse();

export const lastLogOf = (said: SessionSaid | undefined, plugin: string): string | null => said?.log.get(plugin)?.value ?? null;
