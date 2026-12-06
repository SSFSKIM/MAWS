// U11a M9 (l8-settings-06): Settings › Supervisor, out of Engine: the background supervisor's group (E10; its rows keep
// their group, named "Background supervisor", and the section's heading stands where its own heading was drawn), then the
// memory budget's switch and, while it is on, its limit (C12; W7: settings version 7). Perf-under-load M14
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, DL-21): the stateful servers are drawn while
// either the budget or the idle time (`supervisor.idleExitMinutes` not never) can release a session, and always on a
// server, whose 24 hours release sessions whatever the idle time (board 951's review).
import type { Settings } from '@shared/ipc/schema';
import { BudgetSwitch, MemoryBudget, StatefulServers } from './BudgetSettings';
import { useHosts } from '../stores/hosts';
import { onServer, SupervisorSettings } from './SupervisorSettings';

export function SupervisorSection({ settings }: { settings: Settings }) {
  const server = useHosts((s) => onServer(s.supervisor)); // board 951's review: a server's 24 hours always release
  return (
    <>
      <SupervisorSettings settings={settings} />
      <BudgetSwitch settings={settings} />
      {settings.engine.memoryBudget.enabled && <MemoryBudget settings={settings} />}
      {(settings.engine.memoryBudget.enabled || settings.supervisor.idleExitMinutes !== null || server) && <StatefulServers settings={settings} />}
    </>
  );
}
