// A remote choice over what the spine's own store just re-read, never a patch
// from the caller. The schema of that store checks the result before it persists.
import type { SettingsEnd } from '@shared/customized/act';
import type { MawsItem } from '@shared/customized/act-settings';
import { marksUnder } from '@shared/customized/marks';
import { mawsOf } from '@shared/customized/maws';
import { plainAddress } from '@shared/customized/plain';
import type { MachineSessionDefaults, MachineSettings } from '@shared/ipc/schema/settings';
import { MawsToolSetSchema } from '@shared/maws/tool-set';
import { resolveMawsTools } from '@shared/settings/defaults';
import type { SettingsFileStore } from '@shared/settings/file-store';

class Leave extends Error { constructor(readonly end: SettingsEnd) { super(end.is); } }
const refuse = () => new Leave({ is: 'refused', why: 'invalid' });
export function customize(key: string, item: MawsItem, store: SettingsFileStore<MachineSettings>, defaults: SettingsFileStore<MachineSessionDefaults | null>): SettingsEnd {
  const mark = marksUnder(key);
  const { id, was } = item;
  const guard = (now: string, wanted: string) => {
    if (now === wanted) throw new Leave({ is: 'already' });
    if (was !== now) throw new Leave({ is: 'changed' });
  };
  try {
    if (item.do === 'maws-set' && id.startsWith('tools.')) {
      defaults.update((current) => {
        const tools = resolveMawsTools(current);
        const group = id.slice(6);
        if (!Object.hasOwn(tools, group)) throw refuse();
        guard(mark(['maws', id], tools[group as keyof typeof tools]), mark(['maws', id], item.value));
        const next = MawsToolSetSchema.safeParse({ ...tools, [group]: item.value });
        if (!next.success) throw new Leave({ is: 'refused', why: 'needs-tools' });
        return { ...current, version: 1, mawsTools: next.data };
      });
    } else store.update((current) => {
      const read = (settings: MachineSettings) => mawsOf({ settings, version: 0 }, mark);
      const now = read(current);
      const next = structuredClone(current);
      const { engine } = next;
      if (item.do !== 'maws-set') {
        const server = engine.mcpServers.find((each) => each.name === id);
        if ((server && !plainAddress(server.url)) || (item.do === 'chat-put' && !plainAddress(item.url))) throw refuse();
        if (item.do === 'chat-remove') engine.mcpServers = engine.mcpServers.filter((each) => each.name !== id);
        else if (server) server.url = item.url;
        else engine.mcpServers.push({ name: id, type: 'http', url: item.url });
        const word = (view: typeof now) => view.connectors.find((each) => each.id === id)?.mark ?? 'absent';
        guard(word(now), word(read(next)));
        return next;
      }
      const { value } = item;
      const row = now.rows.find((each) => each.key === id && each.compared);
      if (!row) throw refuse();
      guard(row.mark, mark(['maws', id], value));
      switch (id) {
        case 'agentModel': if (typeof value !== 'string') throw refuse(); engine.subagentModel = value || null; break;
        case 'autoFallback': next.permissions.autoFallback = value as typeof next.permissions.autoFallback; break;
        case 'archiveDays': next.sessions.archiveInactiveDays = value === 0 ? null : value as 7 | 14 | 30; break;
        case 'idleMinutes': if (typeof value !== 'number') throw refuse(); next.supervisor.idleExitMinutes = value || null; break;
        case 'hooks': if (typeof value !== 'boolean') throw refuse(); engine.launchProfile.hooks = value ? 'user' : 'none'; break;
        case 'pluginsOff': if (typeof value !== 'string') throw refuse(); engine.launchProfile.plugins.off = value === '' ? [] : value.split(' '); break;
        case 'toHuman': if (typeof value !== 'boolean') throw refuse(); next.mods.toHuman.enabled = value; break;
        default: throw refuse();
      }
      return next;
    });
    return { is: 'done' };
  } catch (error) {
    return error instanceof Leave ? error.end : { is: 'refused', why: 'invalid' };
  }
}
