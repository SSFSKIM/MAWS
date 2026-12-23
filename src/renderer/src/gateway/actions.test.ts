import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandName, CommandResult, MawsBridge } from '@shared/ipc/schema';
import { validateCommandInput } from '@shared/ipc/validate';
import { isActionEnabled, runAction } from '../keymap/actions-runtime';
import { useNotices } from '../stores/notices';
import { resetShellStores } from '../test-support/shell-stores';
import { registerGatewayActions } from './actions';

// A bridge whose every invoke is parsed by the real command validator (the object C1's router parses with), so an
// action cannot drift from the schema; a refused input answers as main's router would, and never reaches `answer`.
function validatingBridge(answer: (name: CommandName, input: unknown) => unknown) {
  const calls: { name: CommandName; input: unknown }[] = [];
  const bridge = {
    invoke: vi.fn(async (name: CommandName, input: unknown): Promise<CommandResult<CommandName>> => {
      const checked = validateCommandInput(name, input);
      if (!checked.ok) return checked;
      calls.push({ name, input: checked.value });
      return { ok: true, value: answer(name, checked.value) as never };
    }),
    on: () => () => {},
    pathForFile: () => '',
  } as unknown as MawsBridge;
  return { bridge, calls };
}

const OPENED = { opened: true, reason: null, instruction: 'ClaudeUsage is in the menu bar · click its icon' };
let off: () => void = () => {};
beforeEach(() => {
  resetShellStores();
  useNotices.setState({ notices: [] });
});
afterEach(() => off());

describe('gateway actions pass the command validator', () => {
  it("registers gateway.openClaudeUsage, whose call is the union's account-free arm, and toasts the instruction", async () => {
    const { bridge, calls } = validatingBridge(() => OPENED);
    off = registerGatewayActions(bridge);
    expect(isActionEnabled('gateway.openClaudeUsage')).toBe(true);
    runAction('gateway.openClaudeUsage');
    await vi.waitFor(() => expect(useNotices.getState().notices).toHaveLength(1));
    expect(calls).toEqual([{ name: 'settings.claudeUsage.open', input: { intent: 'panel' } }]);
    expect(useNotices.getState().notices[0]).toMatchObject({ kind: 'toast', level: 'info', text: OPENED.instruction, durationMs: 8000 }); // M4: read for 8 s
  });

  it('warns with the instruction when ClaudeUsage did not open; not installed, it offers Install ClaudeUsage, which opens the README', async () => {
    const { bridge, calls } = validatingBridge((name) => (name === 'layout.openExternal' ? undefined : { opened: false, reason: 'not_installed', instruction: 'ClaudeUsage is not installed · …' }));
    off = registerGatewayActions(bridge);
    runAction('gateway.openClaudeUsage');
    await vi.waitFor(() => expect(useNotices.getState().notices[0]).toMatchObject({ level: 'warning', text: 'ClaudeUsage is not installed · …' }));
    const [install] = useNotices.getState().notices[0]!.actions;
    expect(install?.label).toBe('Install ClaudeUsage');
    install!.run();
    await vi.waitFor(() => expect(calls.at(-1)).toEqual({ name: 'layout.openExternal', input: { url: 'https://github.com/SSFSKIM/claude-usage-menubar#readme' } }));
  });
});
