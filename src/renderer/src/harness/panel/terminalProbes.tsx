// C9's `#panel` probes, carried into C8a's panel harness by the stand-in fold (C8a ruling O2): the debug rows (PTY host
// state, each terminal, `pty.list` with byte counters), the input guard and the ptys re-adopted after a reload. The
// stand-in's own host and tab strip are gone: the Terminal tool runs in the product host, so `e2e/terminal.spec.ts`
// drives the real strip. Written by C9 (M4); moved here unchanged in intent.
import { instanceOf } from '../../panel/host';
import { useTerminals } from '../../stores/terminals';
import type { TerminalId } from '../../terminal/registry';
import { adoptTerminals as adoptPtys, TERMINAL_TOOL_ID, type TerminalTabState } from '../../tools/terminal';
import { counterText, countersOf, tap, useSamples, wasPausedSeen } from '../terminal/debug-tap';
import { armInputGuard, type InputGuard } from '../terminal/input-guard';

// The registry terminal a panel tab holds, when the tab is a Terminal with an instance.
export function terminalOf(tabId: string): TerminalId | null {
  const instance = instanceOf(tabId);
  return instance?.tool.id === TERMINAL_TOOL_ID ? (instance.state as TerminalTabState).terminalId : null;
}

// After a reload, the host's ptys for the page's sessions are re-adopted, through the Terminal tool's one adoption (which
// a restored tab waits for), before the layout hydrates.
export function adoptTerminals(accept: (appSessionId: string) => boolean): Promise<TerminalId[]> {
  tap();
  return adoptPtys((info) => accept(info.appSessionId));
}

let guard: InputGuard | null = null;
export const inputGuard = {
  arm() {
    guard ??= armInputGuard(window);
  },
  disarm() {
    const blocked = guard?.disarm() ?? 0;
    guard = null;
    return blocked;
  },
};

// The debug strip's C9 rows: the PTY host, each registry terminal, and the host's `pty.list` with byte counters.
export function TerminalDebugRows() {
  const infos = useTerminals((s) => s.terminals);
  const host = useTerminals((s) => s.host);
  const rows = useSamples((s) => s.rows);
  return (
    <>
      <p aria-label="pty host state">
        host {host?.state ?? '…'} pid {host?.pid ?? '—'} restarts {host?.restarts ?? 0}
      </p>
      {infos.map((info) => (
        <p key={info.id} data-terminal={info.id}>
          terminal {info.label} · {info.status}
          {info.exit ? ` (code ${info.exit.exitCode ?? 'null'}, signal ${info.exit.signal ?? 'null'})` : ''} · {info.acceleration} ·{' '}
          {info.visible ? 'visible' : 'hidden'} · reattach: {info.reconnect ?? '—'} · pid {info.pid ?? '—'}
          {info.error ? <span className="text-danger"> · {info.error}</span> : null}
        </p>
      ))}
      {rows.map((pty) => (
        <p key={pty.ptyId} data-pty={pty.ptyId}>
          pty.list {pty.appSessionId}/{pty.label} · pid {pty.pid} · {pty.alive ? 'alive' : 'dead'} · paused {String(pty.paused)}
          {wasPausedSeen(pty.ptyId) ? ' (paused seen)' : ''} · offset {pty.offset} · {counterText(countersOf(pty.ptyId))}
        </p>
      ))}
    </>
  );
}
