// The "+" menu's Connectors and Plugins submenus for a started session: a ready one's plugins, one whose process is not
// ready, and one a terminal runs. ../../widgets/before-start.test.tsx has them for a chat not yet started.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { record, status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { applyLaneAState, resetLaneAStore } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import type { ChipBinding } from '../frame/bindings';
import { PlusMenu } from './PlusMenu';

const BARE = 'app-plus' as AppSessionId;
const ID = at(BARE);

function started(over: Partial<EngineSessionStatus>) {
  const engine = { ...status(BARE), appSessionId: ID, ...over } as EngineSessionStatus;
  useSessions.setState({ records: new Map([[ID, { ...record(BARE), appId: ID }]]), engine: new Map([[ID, engine]]) });
}

async function openSubmenu(name: 'Connectors' | 'Plugins') {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlusMenu appSessionId={ID} cwd="/work/atlas" editor={{ current: null }} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Add files, photos or commands' }));
  act(() => screen.getByRole('menuitem', { name }).focus());
  await user.keyboard('{ArrowRight}');
  const chat = await screen.findByRole('menuitem', { name: /^In this chat…/ });
  return within(chat.closest<HTMLElement>('[role="menu"]')!).getAllByRole('menuitem').map((item) => item.textContent);
}

beforeEach(() => {
  window.maws = fakeClient().client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  resetLaneAStore();
  useSessions.setState({ records: new Map(), engine: new Map() });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the "+" menu’s submenus', () => {
  it('lists a ready session’s plugins by name alone, then In this chat… and Manage…', async () => {
    started({ plugins: [{ name: 'kit', path: '/p/kit', source: 'kit@market', version: null }, { name: 'fx', path: '/p/fx', source: 'fx@market', version: null }] } as Partial<EngineSessionStatus>);
    expect(await openSubmenu('Plugins')).toEqual(['kit', 'fx', expect.stringMatching(/^In this chat…/), 'Manage…']);
  });

  it('says Session not running for a session whose process is not ready', async () => {
    started({ process: 'exited' } as Partial<EngineSessionStatus>);
    await openSubmenu('Connectors');
    expect(screen.getByText('Session not running')).toBeTruthy();
  });

  it('lists the connectors a terminal session’s bridge names, and its words where it gives none', async () => {
    const answers = { 'laneA.watch': { watch: 'w-1' }, 'laneA.read': { ok: true, result: { exact: false, servers: [{ name: 'notes', status: 'connected', tools: 2 }] } } };
    window.maws = fakeClient(answers).client as unknown as PreloadBridge;
    started({ process: 'exited' } as Partial<EngineSessionStatus>);
    applyLaneAState(ID, laneAState(ID));
    const rows = await openSubmenu('Connectors');
    expect(screen.queryByText('Session not running')).toBeNull();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^notes/ }).textContent).toBe('notesConnected'));
    expect(rows.slice(-2)).toEqual([expect.stringMatching(/^In this chat…/), 'Manage…']);
    cleanup();
    window.maws = fakeClient({ ...answers, 'laneA.read': { ok: false, code: 'unsupported', message: 'Not in this sminos' } }).client as unknown as PreloadBridge;
    await openSubmenu('Connectors');
    await waitFor(() => expect(screen.getByText('Not in this sminos')).toBeTruthy());
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D11 and §H): the Tools submenu of a chat not yet
// started: each choice is made over the newest set chosen, and Documents and Dashboards need Artifacts.
describe('the "+" menu’s Tools submenu', () => {
  const NO_ARTIFACTS: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' };
  const binding = (value: MawsToolSet = FULL_MAWS_TOOL_SET, disabled: string | null = null) => ({
    value,
    options: [],
    disabled,
    set: vi.fn<ChipBinding<MawsToolSet>['set']>(async () => ({ ok: true })),
  });

  async function openTools(tools: ChipBinding<MawsToolSet>) {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlusMenu cwd="/work/atlas" editor={{ current: null }} tools={tools} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Add files, photos or commands' }));
    return user;
  }
  // A binding over an intent as C10's store holds it: a write's set reaches the value when its answer arrives, before the
  // write resolves (sessions/setup-actions.ts `patchIntent`), withheld until `answer(i)`.
  function intentBinding(initial: MawsToolSet) {
    const writes: MawsToolSet[] = [];
    const answers: (() => void)[] = [];
    function Menu() {
      const [value, setValue] = useState(initial);
      const tools: ChipBinding<MawsToolSet> = {
        value,
        options: [],
        disabled: null,
        set: (next) => {
          writes.push(next);
          return new Promise((resolve) => {
            answers.push(() => {
              setValue(next);
              resolve({ ok: true });
            });
          });
        },
      };
      return <PlusMenu cwd="/work/atlas" editor={{ current: null }} tools={tools} />;
    }
    return { writes, Menu, answer: (i: number) => act(async () => answers[i]!()) };
  }
  async function openLive(Menu: () => ReturnType<typeof PlusMenu>) {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Menu />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Add files, photos or commands' }));
    await enterTools(user);
    return user;
  }
  const checked = (name: string) => screen.getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked');
  async function enterTools(user: ReturnType<typeof userEvent.setup>) {
    act(() => screen.getByRole('menuitem', { name: 'Tools' }).focus());
    await user.keyboard('{ArrowRight}');
    await screen.findByRole('menuitemcheckbox', { name: 'Artifacts' });
  }
  const descriptionOf = (item: HTMLElement) => document.getElementById(item.getAttribute('aria-describedby') ?? '');

  // The review of M5: the menu stays open for one edit after another, and the intent takes a write's set only when its
  // answer arrives, so each edit is made over the newest set chosen, never the one last drawn from the intent.
  it('makes a second choice over the first while the first’s answer is still out, and both survive', async () => {
    const intent = intentBinding(FULL_MAWS_TOOL_SET);
    const user = await openLive(intent.Menu);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Auxiliary' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Documents' }));
    const both = { ...FULL_MAWS_TOOL_SET, auxiliary: false, documents: false };
    expect(intent.writes).toEqual([{ ...FULL_MAWS_TOOL_SET, auxiliary: false }, both]);
    expect([checked('Auxiliary'), checked('Documents')]).toEqual(['false', 'false']);
    await intent.answer(0); // the first answer: the intent holds the first set alone, the menu still the newest choice
    expect([checked('Auxiliary'), checked('Documents')]).toEqual(['false', 'false']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Dashboards' })); // a third, still over the newest
    expect(intent.writes.at(-1)).toEqual({ ...both, dashboards: false });
    await intent.answer(1);
    await intent.answer(2);
    expect([checked('Auxiliary'), checked('Documents'), checked('Dashboards')]).toEqual(['false', 'false', 'false']);
  });

  it('shows the intent’s set again when the newest write is refused', async () => {
    const tools = binding();
    tools.set.mockResolvedValueOnce({ ok: false, error: 'refused' });
    const user = await openTools(tools);
    await enterTools(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Auxiliary' }));
    await waitFor(() => expect(checked('Auxiliary')).toBe('true'));
  });

  it('refuses Documents and Dashboards while Artifacts is off, saying it needs Artifacts, and turns them on with it', async () => {
    const tools = binding(NO_ARTIFACTS);
    const user = await openTools(tools);
    await enterTools(user);
    for (const name of ['Documents', 'Dashboards']) {
      const item = screen.getByRole('menuitem', { name });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(descriptionOf(item)?.textContent).toBe('Needs Artifacts');
      await user.click(item);
    }
    expect(tools.set).not.toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: 'Documents' })).toBeTruthy(); // still open
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Artifacts' }));
    expect(tools.set.mock.calls.map(([set]) => set)).toEqual([{ ...NO_ARTIFACTS, artifacts: true, documents: true, dashboards: true }]);
  });

  it('greys the submenu with the frame’s reason while the first send is starting', async () => {
    await openTools(binding(FULL_MAWS_TOOL_SET, 'Session is starting…'));
    const tools = screen.getByRole('menuitem', { name: 'Tools' });
    expect(tools.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(tools)?.textContent).toBe('Session is starting…');
  });
});
