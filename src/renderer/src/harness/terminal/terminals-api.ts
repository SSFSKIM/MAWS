// `window.__maws_harness.terminals`, the same names on the `#probe` registry pane and the `#panel` page: what
// Playwright reads and drives of the registry's terminals.
import { ipc } from '../../ipc/client';
import { terminals, type TerminalId, type TerminalInfo } from '../../terminal/registry';
import type { TerminalProbe } from '../../terminal/renderer';

export interface TerminalsHarnessApi {
  list(): TerminalInfo[];
  probe(id: TerminalId): TerminalProbe | null;
  type(id: TerminalId, data: string): Promise<void>; // written to the pty as keystrokes would be
  simulateContextLoss(id: TerminalId): void;
  selection(id: TerminalId): string;
}

const handle = (id: TerminalId) => terminals.get(id);

export const terminalsApi: TerminalsHarnessApi = {
  list: () => terminals.list(),
  probe: (id) => handle(id)?.renderer?.probe() ?? null,
  async type(id, data) {
    const ptyId = handle(id)?.info.ptyId;
    if (!ptyId) throw new Error(`${id} has no pty`);
    const result = await ipc.invoke('pty.write', { ptyId, data });
    if (!result.ok) throw new Error(`pty.write failed: ${result.error.message}`);
  },
  simulateContextLoss: (id) => handle(id)?.renderer?.simulateContextLoss?.(),
  selection: (id) => handle(id)?.renderer?.getSelection() ?? '',
};
