// The "+" › Plugins submenu's rows and the line it shows when it has none: a started session's loaded plugins once its
// process is ready; before the first message on this Mac, the installed plugins the chat would load, those turned on in its
// folder that the launch profile does not leave out. The list is the engine's own (`plugin list`), so it is read while the
// submenu is open and not with the "+" menu. A tab set to another machine, a session not running and one a terminal runs,
// whose bridge does not say its plugins, each say so.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../app/shown';
import { PLUS_MENU } from '../composer/copy';
import { useLaneAState } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { usePluginsOff } from './connector-menu';
import { BEFORE_START, CONNECTOR_MENU } from './copy';
import { identitiesOf } from './plugins/library';
import { usePluginsEnv, usePluginsRead } from './plugins/read';
import { useTabPlace } from './tab-place';

const sessionsStore = readable(useSessions);

export interface PluginMenu {
  rows: { name: string }[];
  empty: string | null; // the line in the rows' place when there are none
}

export function usePluginMenu(appSessionId: AppSessionId | undefined, { enabled }: { enabled: boolean }): PluginMenu {
  const place = useTabPlace(appSessionId);
  const status = useWhileShown(sessionsStore, (s) => (appSessionId ? s.engine.get(appSessionId) : undefined));
  const driven = useLaneAState(appSessionId ?? null)?.bridge === 'live';
  const env = usePluginsEnv(enabled && place.kind === 'local' && place.folder === null);
  const folder = place.kind === 'local' ? (place.folder ?? env.data?.configHome ?? null) : null; // no folder chosen: the user's configuration
  const { data, error } = usePluginsRead('plugins.list', folder, enabled);
  const pluginsOff = usePluginsOff();
  return useMemo((): PluginMenu => {
    const listed = (names: string[]): PluginMenu => ({ rows: names.map((name) => ({ name })), empty: names.length === 0 ? PLUS_MENU.noPlugins : null });
    if (place.kind === 'remote') return { rows: [], empty: BEFORE_START.remote(place.machine) };
    if (place.kind === 'local') {
      if (data) return listed(identitiesOf(data.plugins, [], new Map(), null).filter((p) => p.enabledHere && !pluginsOff?.has(p.id)).map((p) => p.name));
      return { rows: [], empty: error ?? (folder === null ? env.error : null) ?? PLUS_MENU.readingPlugins };
    }
    if (status?.process === 'ready') return listed(status.plugins.map((plugin) => plugin.name));
    return { rows: [], empty: driven ? PLUS_MENU.terminalPlugins : CONNECTOR_MENU.notRunning };
  }, [place, data, error, folder, env.error, pluginsOff, status, driven]);
}
