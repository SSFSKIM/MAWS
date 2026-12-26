// The "+" › Connectors submenu's rows and the line it shows when it has none (UX wave U11a; §C's status words, §D):
// a started session's connectors in the dialog's words once its process is ready, a terminal session's as its bridge
// lists them; before the first message on this Mac,
// the folder's configured connectors, one per name with its scope in Customize's words in place of a status (the
// inventory read while the "+" menu is open, `enabled`); a tab set to another machine says the list shows once the chat
// starts there. A menu drawn with no session id reads nothing. UX wave U11h
// (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, M3): after them, the folder's plugins' connectors
// the chat may load, each "from <plugin>" (the "+" menu runs no plugin CLI, so the key's own name).
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useCustomizationInventory } from '../customize/inventory';
import { INVENTORY_READING } from '../customize/InventoryState';
import { CONNECTORS } from '../customize/connectors/copy';
import { keyNameOf, pluginConnectorsBeforeStart } from '../customize/connectors/plugin-row';
import { usedEntries } from '../customize/connectors/present';
import { useTerminalServers } from '../lane-a/bridge-facts';
import { useLaneAState } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';
import { connectorStatusWords } from './connector-status';
import { BEFORE_START, CONNECTOR_MENU, MCP } from './copy';
import { useTabPlace } from './tab-place';

export interface ConnectorMenu {
  rows: { name: string; detail: string }[];
  empty: string | null; // the line in the rows' place when there are none
}

export function useConnectorMenu(appSessionId: AppSessionId | undefined, { enabled }: { enabled: boolean }): ConnectorMenu {
  const place = useTabPlace(appSessionId);
  const status = useSessions((s) => (appSessionId ? s.engine.get(appSessionId) : undefined));
  const inventory = useCustomizationInventory(place.kind === 'local' ? place.folder : null, { enabled: enabled && place.kind === 'local' });
  const { data, error, isPending } = inventory;
  const pluginsOff = usePluginsOff();
  // a session a terminal runs has no engine of MAWS's: its connectors are its bridge's to say
  const driven = useLaneAState(appSessionId ?? null)?.bridge === 'live' && status?.process !== 'ready';
  const { servers, error: unread } = useTerminalServers(appSessionId ?? ('' as AppSessionId), enabled && driven);
  return useMemo((): ConnectorMenu => {
    if (place.kind === 'remote') return { rows: [], empty: BEFORE_START.remote(place.machine) };
    if (place.kind === 'local') {
      if (data) {
        const rows = [
          ...usedEntries(data.servers).map((server) => ({ name: server.name, detail: CONNECTORS.scopeOf(server.scope) })),
          ...pluginConnectorsBeforeStart(data.pluginServers, pluginsOff).map((server) => ({ name: server.server, detail: CONNECTORS.fromPlugin(keyNameOf(server.plugin)) })),
        ];
        return { rows, empty: rows.length === 0 ? MCP.none : null };
      }
      return { rows: [], empty: error ? error.message : isPending ? INVENTORY_READING : null };
    }
    if (driven) {
      const rows = (servers ?? []).map((server) => ({ name: server.name, detail: connectorStatusWords(server.status) }));
      return { rows, empty: servers === null ? (unread ?? INVENTORY_READING) : rows.length === 0 ? CONNECTOR_MENU.noneReported : null };
    }
    if (status?.process !== 'ready') return { rows: [], empty: CONNECTOR_MENU.notRunning };
    const rows = status.mcpServers.map((server) => ({ name: server.name, detail: connectorStatusWords(server.status) }));
    return { rows, empty: rows.length === 0 ? CONNECTOR_MENU.noneReported : null };
  }, [place, data, error, isPending, status, pluginsOff, driven, servers, unread]);
}

/** The installed plugins a chat started here goes without: the launch profile's `plugins.off`, as `SkillsOnDisk` reads it;
 * null until the settings are read. */
export function usePluginsOff(): ReadonlySet<string> | null {
  const off = useSettings((s) => s.state?.settings.engine.launchProfile.plugins.off);
  return useMemo(() => (off === undefined ? null : new Set(off)), [off]);
}
