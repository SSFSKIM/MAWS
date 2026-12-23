// What speaks only when something is wrong (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 2): a usage
// limit of the session's account that is near, and a connector of a running session that is broken, with the one act that
// may mend it. While neither is, nothing is drawn; both are read from what the window already holds.
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { UsageWindow } from '@shared/usage/types';
import { formatClock, formatWeekdayClock } from '@shared/app/date-format';
import { isAddress, machineOf } from '@shared/machine/address';
import { readable, useWhileShown } from '../../app/shown';
import { throughClaudeUsage } from '../../gateway/observed-route';
import { ipc } from '../../ipc/client';
import { openComposerWidget, useComposerStore } from '../../stores/composer';
import { useSessions } from '../../stores/sessions';
import { useSessionWindows, type SessionWindows } from '../../stores/usage';
import { windowShown } from '../../statusline/format';
import { SLOW_TICK_MS, useTicker } from '../../tools/agents/subagents/shared';
import { connectorStatusWords } from '../../widgets/connector-status';
import { operationLine, useOperation } from '../../widgets/operation';
import { UnavailableButton } from '../../ui/tip';
import { CARDS_COPY } from '../copy';
import { CardFrame, SMALL_BUTTON } from './parts';

export const LIMIT_NEAR = 80; // percent used from which a limit is said
const sessions = readable(useSessions);

export interface NearLimit { title: string; percent: number; resetsAt: string }
/** The windows that are near, by what is left of the account's own; one that has reset since it was read is none. */
export function nearLimits(windows: SessionWindows['windows'], now: number): NearLimit[] {
  if (windows === null) return [];
  const near = (title: string, window: UsageWindow | null): NearLimit[] => {
    if (window === null) return [];
    const { percent, reset } = windowShown(window, now);
    return !reset && percent >= LIMIT_NEAR ? [{ title, percent: Math.round(percent), resetsAt: window.resetsAt }] : [];
  };
  return [
    ...near(CARDS_COPY.limits.session, windows.fiveHour),
    ...near(CARDS_COPY.limits.weekly, windows.sevenDay),
    ...windows.scoped.flatMap(({ model, window }) => near(CARDS_COPY.limits.model(model), window)),
  ];
}

// Whether those windows are known to be the ones the session spends: its own direct account's, or, of a session on this
// Mac, the account it is pinned to or the relay's next one where it is known to go through the relay. The pins and the
// accounts of another machine's relay are not in this window.
export function spends(source: SessionWindows['source'], record: SessionRecord, status: EngineSessionStatus | null): boolean {
  if (source === 'direct') return true;
  if (isAddress(record.appId) && machineOf(record.appId) !== ipc.localMachine) return false;
  return source === 'pinned' || throughClaudeUsage(status, record) === true;
}

export function LimitCards({ record }: { record: SessionRecord }) {
  const status = useWhileShown(sessions, (s) => s.engine.get(record.appId) ?? null);
  const of = useSessionWindows(record, status);
  const windows = spends(of.source, record, status) ? of.windows : null;
  const now = useTicker(windows !== null, SLOW_TICK_MS);
  return nearLimits(windows, now).map(({ title, percent, resetsAt }) => {
    const at = Date.parse(resetsAt);
    const when = new Date(at).toDateString() === new Date(now).toDateString() ? formatClock(at) : formatWeekdayClock(at);
    return <CardFrame key={title} title={title} right={<span className="text-warning">{CARDS_COPY.limits.used(percent, when)}</span>} />;
  });
}

type Server = EngineSessionStatus['mcpServers'][number];
export const brokenConnectors = (status: EngineSessionStatus | null): Server[] => (status?.process === 'ready' ? status.mcpServers.filter(({ status: state }) => state === 'failed' || state === 'needs-auth') : []);

export function ConnectorCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const status = useWhileShown(sessions, (s) => s.engine.get(appSessionId) ?? null);
  const broken = brokenConnectors(status);
  if (broken.length === 0) return null;
  return (
    <CardFrame title="Connectors">
      {broken.map((server) => <Broken key={server.name} appSessionId={appSessionId} server={server} />)}
    </CardFrame>
  );
}

function Broken({ appSessionId, server }: { appSessionId: AppSessionId; server: Server }) {
  const copy = CARDS_COPY.connectors;
  const reconnect = useOperation(appSessionId, 'session.mcpReconnect');
  const hasComposer = useComposerStore((s) => !!s.focusTargets.get(appSessionId)?.openWidget);
  const working = reconnect.state.phase === 'working';
  const line = working ? null : operationLine(reconnect.state, () => null);
  const signIn = server.status === 'needs-auth';
  return (
    <div data-connector={server.name} className="flex min-w-0 flex-col px-1.5 py-1">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 wrap-anywhere">{copy.broken(server.name, connectorStatusWords(server.status))}</span>
        {signIn
          ? hasComposer && <button type="button" className={SMALL_BUTTON} onClick={() => openComposerWidget(appSessionId, 'mcp', '')}>{copy.signIn}</button>
          : <UnavailableButton reason={reconnect.unavailable}><button type="button" disabled={reconnect.unavailable === null && working} className={SMALL_BUTTON} onClick={() => void reconnect.run({ serverName: server.name })}>{working ? copy.reconnecting : copy.reconnect}</button></UnavailableButton>}
      </div>
      {line !== null && <p role="status" className="m-0 text-ui-sm wrap-anywhere text-fg-muted">{line}</p>}
    </div>
  );
}
