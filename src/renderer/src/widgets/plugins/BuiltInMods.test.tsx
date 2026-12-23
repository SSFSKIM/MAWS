// "Built in" (X20; the P2-C document, §9 and G7), the last group of the plugin library's My items: a row per built-in
// mod from `mods.list` with the session, its version, the app's switch, the session's override behind opening the row,
// the pending and mismatch lines; no overflow and no Uninstall; an unreadable registry says so; the library's search
// filters; a change of the switch, the override or the session's channel reads the rows again. The word cut (G223 to
// G226, N149): the head reads "Built in", the description and the summaries' sentence are row notes, no source line.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { ModRow } from '@shared/mods/registry';
import { fakeClient } from '../../../../../test/support/fake-client';
import { remoteRow } from '../../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';
import { useSessions } from '../../stores/sessions';
import { accessibleDescription, accessibleText } from '../../test-support/accessible-text';
import { BuiltInMods } from './BuiltInMods';

const hold = vi.hoisted(() => ({ client: null as ReturnType<typeof import('../../../../../test/support/fake-client').fakeClient>['client'] | null }));
vi.mock('../../ipc/client', () => ({ ipc: { invoke: (...args: unknown[]) => (hold.client!.invoke as (...a: unknown[]) => unknown)(...args), on: (...args: unknown[]) => (hold.client!.on as (...a: unknown[]) => unknown)(...args) } }));

const APP = 'app-mods' as AppSessionId;
const ROW: ModRow = { id: 'maws.to-human', name: 'To-human', description: 'Agents mark what is for you.', version: 1, enabled: true, source: 'maws-contract', perSession: 'inherit' };
let fake: ReturnType<typeof fakeClient>;
beforeEach(() => {
  fake = fakeClient({ 'settings.set': {} });
  hold.client = fake.client;
});
afterEach(cleanup);

const section = () => screen.getByRole('region', { name: 'Built in' });
// The row opened: this session's override (the word cut, G225).
const openRow = () => fireEvent.click(within(section()).getByRole('button', { name: 'To-human' }));

describe('the built-in mods section', () => {
  it('draws a row per mod as a library group, with its version and, opened, the session’s override, and no Uninstall', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    expect(fake.invoked('mods.list')).toEqual([{ appSessionId: APP }]);
    await act(() => fake.reply('mods.list', [ROW]));
    expect(section().getAttribute('data-plugins-group')).toBe('builtIn');
    expect(within(section()).getByRole('heading').textContent).toBe('Built in1');
    const row = within(section()).getByRole('listitem');
    expect(row.getAttribute('data-mod-row')).toBe('maws.to-human');
    // UX wave U11c M1: its image is the mod's letter tile, by its registry name
    const image = row.querySelector('[data-item-image]')!;
    expect([image.getAttribute('data-item-image'), image.getAttribute('data-item-kind'), image.getAttribute('data-tile-colour'), image.textContent]).toEqual(['tile', 'mod', '5', 'T']);
    expect(row.textContent).toContain('To-human');
    expect(row.textContent).toContain('Built in');
    expect(row.textContent).toContain('Version 1');
    expect(row.textContent).not.toContain('gives the agent its instructions');
    expect(within(row).getByRole('switch', { name: 'To-human in every session' }).getAttribute('aria-checked')).toBe('true');
    expect(within(row).queryByRole('radiogroup')).toBeNull(); // the override waits behind opening the row
    openRow();
    expect(within(row).getByRole('button', { name: 'To-human' }).getAttribute('aria-expanded')).toBe('true');
    const override = within(row).getByRole('radiogroup', { name: 'To-human in this session' });
    expect(within(override).getAllByRole('radio').map((radio) => radio.closest('label')!.textContent)).toEqual(['Default (On)', 'On', 'Off']);
    expect((within(override).getByRole('radio', { name: 'Default (On)' }) as HTMLInputElement).checked).toBe(true);
    expect(within(row).queryByRole('button', { name: /Uninstall|More actions/ })).toBeNull();
    expect(row.textContent).not.toContain('Uninstall');
  });

  // G225 (the word cut's fix wave for M4): a row's opened state is its session's and its mod's together. Rows read for
  // another session start from that session's own rule (open where it overrides the default), whatever the last
  // session's row was; the last session's rows are not drawn as the next one's while its read is out
  it('starts each session’s rows from that session’s own rule', async () => {
    const OTHER = 'app-mods-other' as AppSessionId;
    const expanded = () => within(section()).getByRole('button', { name: 'To-human' }).getAttribute('aria-expanded');
    const { rerender } = render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [ROW]));
    expect(expanded()).toBe('false');
    rerender(<BuiltInMods appSessionId={OTHER} search="" />);
    expect(screen.queryByRole('region', { name: 'Built in' }), 'the last session’s rows are not the next one’s').toBeNull();
    await act(() => fake.reply('mods.list', [{ ...ROW, perSession: 'on' }]));
    expect(expanded()).toBe('true');
    rerender(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [ROW]));
    expect(expanded()).toBe('false');
  });

  it('the override writes the session’s and reads again, showing what it waits for', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [ROW]));
    openRow();
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    expect(fake.invoked('mods.setSessionOverride')).toEqual([{ appSessionId: APP, id: 'maws.to-human', value: 'off' }]);
    await act(() => fake.reply('mods.setSessionOverride', undefined));
    await act(() => fake.reply('mods.list', [{ ...ROW, perSession: 'off', pending: 'next-launch' }]));
    expect(section().textContent).toContain('Applies the next time this session starts');
    expect((screen.getByRole('radio', { name: 'Off' }) as HTMLInputElement).checked).toBe(true);
  });

  it.each([
    ['next-launch', 'Applies the next time this session starts'],
    ['next-compaction', 'Applies after this session’s next compaction'],
  ] as const)('keeps the timing (%s) visible and described even when the override is folded', async (pending, timing) => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [{ ...ROW, pending }]));
    const row = within(section()).getByRole('listitem');
    const toggle = within(row).getByRole('button', { name: ROW.name });
    const appSwitch = within(row).getByRole('switch');
    expect(within(row).queryByRole('radiogroup')).toBeNull();
    expect(accessibleText(row)).toContain(timing);
    expect(accessibleDescription(toggle)).toContain(timing);
    expect(accessibleDescription(appSwitch)).toBe(ROW.description + ' ' + timing);
    openRow();
    expect(within(row).getByRole('radiogroup', { name: 'To-human in this session' })).toBeTruthy();
    expect(within(row).getByText(timing)).toBeTruthy();
    openRow();
    expect(within(row).queryByRole('radiogroup')).toBeNull();
    expect(accessibleText(row)).toContain(timing);

    act(() => fake.event('ownerChannel.changed', { appSessionId: APP, state: {} }));
    await act(() => fake.reply('mods.list', [ROW]));
    expect(accessibleText(row)).not.toContain(timing);
    expect(accessibleDescription(appSwitch)).toBe(ROW.description);
  });

  it('the app’s switch is the settings write; a settings or channel change reads the rows again', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [{ ...ROW, source: 'external-compatible-style', pending: 'next-compaction', mismatch: { resolved: 'default', observed: 'doperpowers:to-human' } }]));
    openRow(); // what the session's lane waits for is the override's caption
    expect(section().textContent).toContain('Applies after this session’s next compaction');
    expect(within(section()).getByRole('note').textContent).toContain('“doperpowers:to-human”');
    await act(async () => fireEvent.click(screen.getByRole('switch', { name: 'To-human in every session' })));
    expect(fake.invoked('settings.set')).toEqual([{ mods: { toHuman: { enabled: false } } }]);
    expect(fake.invoked('mods.list')).toHaveLength(2); // read again after the write
    await act(() => fake.reply('mods.list', [ROW]));
    act(() => fake.event('ownerChannel.changed', { appSessionId: 'another', state: {} }));
    expect(fake.invoked('mods.list')).toHaveLength(2); // another session's channel: nothing to read
    act(() => fake.event('settings.changed', {}));
    expect(fake.invoked('mods.list')).toHaveLength(3);
    await act(() => fake.reply('mods.list', [ROW]));
    act(() => fake.event('ownerChannel.changed', { appSessionId: APP, state: {} }));
    expect(fake.invoked('mods.list')).toHaveLength(4);
    await act(() => fake.reply('mods.list', [{ ...ROW, enabled: false }]));
    expect(screen.getByRole('radio', { name: 'Default (Off)' })).toBeTruthy(); // the row opened above stays open
  });

  it('a refused write says so in main’s words, and the rows read again show what holds', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [ROW]));
    openRow();
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    await act(() => fake.fail('mods.setSessionOverride', 'unknown session: app-mods'));
    await act(() => fake.reply('mods.list', [ROW]));
    expect(within(section()).getByRole('alert').textContent).toBe('Not saved: unknown session: app-mods');
    expect((screen.getByRole('radio', { name: 'Default (On)' }) as HTMLInputElement).checked).toBe(true);
  });

  it('a registry main cannot read says so; an empty one, or a search matching nothing, draws nothing', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.fail('mods.list', 'index unavailable: locked by another build'));
    expect(within(section()).getByRole('status').textContent).toBe('MAWS mods can’t be read right now: index unavailable: locked by another build');
    expect(section().getAttribute('data-plugins-group')).toBe('builtIn');
    cleanup();
    const empty = render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', []));
    expect(empty.container.textContent).toBe('');
    cleanup();
    const searched = render(<BuiltInMods appSessionId={APP} search="sandbox" />);
    await act(() => fake.reply('mods.list', [ROW]));
    expect(searched.container.textContent).toBe('');
  });

  // P5 O7 M8: `mods.list` is declared not offered on another machine (REMOTE_UNAVAILABLE): nothing is asked, and the
  // section says why in the declared words
  it('for a session on another machine asks nothing and says why, in the declared words', async () => {
    const remote = addressOf(OTHER_MACHINE, 'app-mods' as AppSessionId);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'app-mods'), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
    try {
      render(<BuiltInMods appSessionId={remote} search="" />);
      expect(within(section()).getByRole('status').textContent).toBe(REMOTE_UNAVAILABLE['mods.list']);
      await act(() => Promise.resolve());
      expect(fake.invoked('mods.list')).toEqual([]);
    } finally {
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    }
  });
  // UX wave U2b, M7 (the execution document, Interfaces §M, "The switch"; cards 10 and 11; the rulings on the drawing):
  // under the to-human entry's own switch, a second line: the words `Summaries on fold lines`, its sentence under
  // them, and its switch, the words being the switch's label; no pending line of its own.
  describe('the summaries’ switch', () => {
    const SENTENCE = 'Each summary is one small model call by the to-human mod, on the session’s own account. Off: sessions MAWS starts make no new summaries from their next start, and summaries already made stay. A session started in a terminal follows the mod’s own setting.';
    const WITH = { ...ROW, summaries: true };
    const summaries = () => screen.getByRole('switch', { name: 'Summaries on fold lines' });

    it('draws the words and its switch on a second line of the row, its sentence the line’s note; its accessible name is its words', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [WITH]));
      const line = summaries().closest('label')!;
      expect(line.getAttribute('data-mod-summaries')).toBe('');
      expect(line.textContent).toBe('Summaries on fold lines');
      // the word cut (N149): the sentence is the line's note, its switch's description, shown on focus
      expect(accessibleDescription(summaries())).toBe(SENTENCE);
      const note = line.parentElement!.querySelector<HTMLElement>('[data-row-note]')!;
      expect(note.hidden).toBe(true);
      act(() => summaries().focus());
      expect(note.hidden).toBe(false);
      expect(summaries().getAttribute('aria-checked')).toBe('true');
      expect(within(screen.getByRole('listitem')).getAllByRole('switch')).toHaveLength(2);
    });

    it('a press on the words toggles it: the write, then the rows read again', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [WITH]));
      await act(async () => fireEvent.click(screen.getByText('Summaries on fold lines')));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: false }]);
      expect(fake.invoked('mods.list')).toHaveLength(1); // the write is awaited first
      await act(() => fake.reply('mods.setFoldSummaries', undefined));
      expect(fake.invoked('mods.list')).toHaveLength(2);
      await act(() => fake.reply('mods.list', [{ ...WITH, summaries: false }]));
      expect(summaries().getAttribute('aria-checked')).toBe('false');
      await act(async () => fireEvent.click(summaries()));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: false }, { on: true }]);
    });

    it('a second press while the first is out does nothing', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [WITH]));
      await act(async () => fireEvent.click(summaries()));
      await act(async () => fireEvent.click(summaries()));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: false }]);
      await act(() => fake.reply('mods.setFoldSummaries', undefined));
      await act(() => fake.reply('mods.list', [{ ...WITH, summaries: false }]));
      await act(async () => fireEvent.click(summaries()));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: false }, { on: true }]);
    });

    it('a failure leaves the row as it was, under the widget’s own notice', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [WITH]));
      await act(async () => fireEvent.click(summaries()));
      await act(() => fake.fail('mods.setFoldSummaries', 'index unavailable: locked by another build'));
      await act(() => fake.reply('mods.list', [WITH]));
      expect(within(section()).getByRole('alert').textContent).toBe('Not saved: index unavailable: locked by another build');
      expect(summaries().getAttribute('aria-checked')).toBe('true');
    });

    it('the entry’s own switch keeps its name and has no visible words', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [WITH]));
      const own = screen.getByRole('switch', { name: 'To-human in every session' });
      expect(own.textContent).toBe('');
      expect(own.closest('label')).toBeNull();
    });

    it.each([undefined, 'next-launch', 'next-compaction'] as const)('draws no pending line for it whatever the row’s pending (%s)', async (pending) => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [{ ...WITH, ...(pending !== undefined && { pending }) }]));
      openRow(); // the row's own pending line stands with the override
      const line = summaries().closest('label')!;
      expect(line.querySelector('[data-mod-pending]')).toBeNull();
      expect(screen.getByRole('listitem').querySelectorAll('[data-mod-pending]')).toHaveLength(pending === undefined ? 0 : 1);
    });

    // Panel finding 3 (the coordinator's ruling): the switch is this machine's, so a write through one mounted list is
    // main's word to every other (`mods.foldSummariesChanged`), each reading `mods.list` again; a list with no session
    // (Customize with none attached) among them. Its next press writes the opposite of what the first wrote.
    it('two mounted lists: one writes on, the other shows on, and that other’s next press writes off', async () => {
      const first = render(<BuiltInMods appSessionId={APP} search="" />);
      const other = render(<BuiltInMods appSessionId={null} search="" />);
      const switchIn = (view: ReturnType<typeof render>) => within(view.container).getByRole('switch', { name: 'Summaries on fold lines' });
      await act(() => fake.reply('mods.list', [{ ...WITH, summaries: false }]));
      await act(() => fake.reply('mods.list', [{ ...WITH, summaries: false }]));
      expect([switchIn(first).getAttribute('aria-checked'), switchIn(other).getAttribute('aria-checked')]).toEqual(['false', 'false']);
      await act(async () => fireEvent.click(switchIn(first)));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: true }]);
      await act(() => fake.reply('mods.setFoldSummaries', undefined));
      await act(() => fake.reply('mods.list', [WITH])); // the writer's own read
      act(() => fake.event('mods.foldSummariesChanged', {})); // main's word after the write
      expect(fake.pending('mods.list')).toBe(2); // every mounted list reads again
      await act(() => fake.reply('mods.list', [WITH]));
      await act(() => fake.reply('mods.list', [WITH]));
      expect([switchIn(first).getAttribute('aria-checked'), switchIn(other).getAttribute('aria-checked')]).toEqual(['true', 'true']);
      await act(async () => fireEvent.click(switchIn(other)));
      expect(fake.invoked('mods.setFoldSummaries')).toEqual([{ on: true }, { on: false }]);
    });

    it('is drawn only where the row carries summaries (an earlier daemon’s row does not)', async () => {
      render(<BuiltInMods appSessionId={APP} search="" />);
      await act(() => fake.reply('mods.list', [ROW]));
      expect(screen.queryByRole('switch', { name: 'Summaries on fold lines' })).toBeNull();
      expect(screen.getByRole('listitem').textContent).not.toContain('Summaries on fold lines');
    });
  });
});

// The word cut (G225, G227, G229; Decision Log 2026-11-20, "The owner's answers on the 41 rows"): a mod row rests as its
// name, its Built in mark, its version and its switch; its description is its row note, shown on pointing or focus and
// its switch's description at all times; opening the row shows this session's override, open from the start where the
// session overrides the default.
describe('the word cut: a mod row', () => {
  it('rests as its name, Built in, its version and its switch; its description is its note, shown on focus', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [ROW]));
    const row = within(section()).getByRole('listitem');
    expect(accessibleText(row)).toBe('To-humanBuilt inVersion 1');
    const own = within(row).getByRole('switch', { name: 'To-human in every session' });
    expect(accessibleDescription(own)).toBe('Agents mark what is for you.');
    const note = row.querySelector<HTMLElement>('[data-row-note]')!;
    expect(note.hidden).toBe(true);
    act(() => own.focus());
    expect(note.hidden).toBe(false);
  });

  it('opens on its override where the session overrides the default, and has nothing to open without a session', async () => {
    render(<BuiltInMods appSessionId={APP} search="" />);
    await act(() => fake.reply('mods.list', [{ ...ROW, perSession: 'off' }]));
    expect((screen.getByRole('radio', { name: 'Off' }) as HTMLInputElement).checked).toBe(true);
    cleanup();
    render(<BuiltInMods appSessionId={null} search="" />);
    await act(() => fake.reply('mods.list', [{ ...ROW, perSession: undefined }]));
    expect(within(section()).queryByRole('button', { name: 'To-human' })).toBeNull();
  });
});
