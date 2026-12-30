// "studio, beside this Mac" (RW10 G11): what each line says, when the machine is looked at, what stays when it falls silent
// and what goes with the right to it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beside, type Beside } from '@shared/customized/beside';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import { twoSetups } from '../../../../../test/support/customized';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { holdPage, letPageGo, PagePlaceContext } from '../../pages/place';
import { resetShellStores } from '../../test-support/shell-stores';
import { LOOK_AGAIN_MS } from '../look-again';
import { MachinePage } from '../MachinePage';
import { SetupPage } from './SetupPage';
import { headOf, sectionsOf } from './words';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const iso = (ago = 0) => new Date(NOW - ago).toISOString();
const MAY = { chat: true, terminal: true, folder: true, manage: true };
const FACTS = { platform: 'darwin' as const, needs: NEEDS, parts: { maws: { is: 'ok' as const, version: '1.4.2' }, chats: { is: 'ok' as const }, claude: { is: 'ok' as const, looked: iso(1_000) } } };
const studio = (more: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: iso(3_600_000), generation: 1, owner: true, mine: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: [MACHINE_SAYS_CAPABILITY, 'rl2.folders'], build: '1.4.2+b', said: { heard: { at: iso(), live: true, may: MAY, facts: FACTS } }, ...more });
const DOWN: Partial<MachineState> = { state: 'down', since: iso(3_600_000), capabilities: undefined, rights: undefined, build: undefined };
const HERE: MachineState = { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: iso(3_600_000), generation: 0 };
const roster = (machine: MachineState) => useMachines.getState().applyRoster([HERE, machine]);
const drawn = (): Beside => { const { here, there } = twoSetups(NOW); return beside(here, there); };

let fake: ReturnType<typeof fakeClient>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetShellStores();
  fake = fakeClient({});
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useMachines.setState({ roster: 'unread', whole: false, machines: new Map(), loaded: new Set(), left: new Map() });
  delete (window as { maws?: PreloadBridge }).maws;
});
const page = () => render(<SetupPage machine={OTHER_MACHINE} />);
const head = () => screen.getByRole('heading', { level: 2 }).textContent;
const looks = () => fake.invoked('customization.beside').length;
const reads = () => act(() => fake.reply('customization.beside', { is: 'read', at: iso(), beside: drawn() }));
const fails = (why: string) => act(() => fake.reply('customization.beside', { is: 'unread', why }));
const part = (name: string) => document.querySelector<HTMLElement>(`[data-machine-part="${name}"]`)!;

describe('its words', () => {
  it('say each thing in one line, and the heading counts the lines that differ', () => {
    const said = drawn();
    const sections = sectionsOf(said, 'studio', NOW);
    const lines = (name: string) => { const { rows, same } = sections.find((each) => each.name === name)!; return [...rows.map((row) => [row.name, row.what, row.end].filter(Boolean).join(' · ')), `${same.length} the same`]; };
    expect(lines('plugins')).toEqual(['code-review · claude-plugins-official · 1.2.0, here 1.4.0', 'map-review · cartographers · not on studio', 'sketch-kit · tide-tools · off there', 'sheet-export · tide-tools · only on studio', '8 the same']);
    expect(lines('skills')).toEqual(['label-placement · not on studio', 'survey-import · differs in 2 files', '3 the same']);
    expect(lines('instructions')).toEqual(['reviewer · an agent · not on studio', expect.stringMatching(/^CLAUDE\.md · newer on studio, Dec 28$/), '1 the same']);
    expect(lines('connectors')).toEqual(['linear · mcp.linear.app · not on studio', 'notes · notes.example · X-Space differs', 'tiles · runs uvx, which studio lacks · not on studio', '0 the same']);
    expect(lines('settings')).toEqual(['Mode of new sessions · Plan, here Auto', '3 rules that allow · not on studio', '1 rule that allows · only on studio', '9 the same']);
    expect(lines('maws')).toEqual(['Archive after · 7 days, here 14 days', '4 the same']);
    const counted = sections.flatMap(({ rows }) => rows.filter(({ is }) => is === 'counted')).length;
    expect(headOf('studio', said).words).toBe(`studio differs from this Mac in ${counted} things`);
    expect(counted).toBe(13);
    const survey = sections[1]!.rows[1]!;
    expect(survey.details.map(({ name, says }) => `${name} ${says}`)).toEqual(['scripts/convert.py newer here, 5 hours ago', expect.stringMatching(/^SKILL\.md newer on studio, Dec 28$/), '2 more files are the same ']);
    expect(survey.open).toBe('/Users/dev/.claude/skills/survey-import');
    // and what each is, once it is opened
    const details = (name: string, id: string) => { const { rows, same } = sections.find((each) => each.name === name)!; return [...rows, ...same].find((row) => row.name === id)!.details.map((each) => [each.name, each.says].filter(Boolean).join(' ')); };
    expect(details('plugins', 'map-review')).toEqual(['Version 0.4.0', 'Runs by itself hooks and a server']);
    expect(details('plugins', 'sketch-kit')).toEqual(['Version 2.1.0', 'Off']);
    expect(details('skills', 'label-placement')).toEqual(['.env has its own keys, so it isn’t compared', 'SKILL.md', 'place.py']);
    expect(details('instructions', 'units')).toEqual([expect.stringMatching(/^1 B changed Oct 1$/)]);
    expect(details('connectors', 'notes')).toEqual(['X-Space differs']);
    expect(sections.find(({ name }) => name === 'skills')!.same[0]!.what).toBe('About chart-legend');
  });

  it('name what runs there, and what of a thing isn’t known', () => {
    const { here, there } = twoSetups(NOW);
    const swap = (side: typeof here, program: string, found: boolean) => ({ ...side.look.connectors.rows[0]!, id: 'charts', transport: 'stdio' as const, host: null, program, found, headers: [], mark: program });
    const [mine, theirs] = [{ ...here, look: { ...here.look, connectors: { read: true, rows: [swap(here, 'node', true)] } } }, { ...there, look: { ...there.look, connectors: { read: true, rows: [swap(there, 'uvx', false)] }, plugins: { read: true, rows: here.look.plugins.rows.map((row) => ({ ...row, set: null })) } } }];
    const sections = sectionsOf(beside(mine, theirs), 'studio', NOW);
    const row = (name: string, id: string) => sections.find((each) => each.name === name)!.rows.find((each) => each.name === id)!;
    expect(row('connectors', 'charts')).toMatchObject({ what: 'runs uvx, which studio lacks', end: 'started otherwise there', details: [{ name: 'Here', says: 'runs node' }] });
    expect(row('plugins', 'map-review')).toMatchObject({ is: 'unknown', end: 'its values aren’t known on studio' });
    const only = beside({ ...here, look: { ...here.look, skills: { read: true, rows: [{ id: 'far', files: null, why: 'elsewhere' }] } } }, { ...here, look: { ...here.look, skills: { read: true, rows: [] } } });
    expect(sectionsOf(only, 'studio', NOW).find(({ name }) => name === 'skills')!.rows[0]).toMatchObject({ is: 'unknown', end: 'leads outside the home folder here, so it isn’t read', open: null });
    expect(headOf('studio', only).words).toBe('studio is set up like this Mac, as far as it could be read');
  });
  it('claim no more than was read', () => {
    const { here, there } = twoSetups(NOW);
    const same = beside(here, here);
    expect(headOf('studio', same)).toEqual({ words: 'studio is set up like this Mac', more: [] });
    const blind = beside(here, { ...here, look: { ...here.look, plugins: { read: false, rows: [] } } });
    expect(headOf('studio', blind).words).toBe('studio is set up like this Mac, as far as it could be read');
    expect(sectionsOf(blind, 'studio', NOW).find(({ name }) => name === 'plugins')!.notes).toEqual(['Not all of these could be read on studio, so what is missing isn’t said.']);
    const elsewhere = beside(here, { ...there, look: { ...there.look, skills: { read: true, rows: [{ id: 'survey-import', files: null, why: 'elsewhere' }] } } });
    const only = { ...here, look: { ...here.look, skills: { read: true, rows: [{ id: 'survey-import', files: null, why: 'elsewhere' as const }] } } };
    expect(headOf('studio', beside(only, only)).words, 'a thing that couldn’t be compared').toBe('studio is set up like this Mac, as far as it could be read');
    expect(sectionsOf(elsewhere, 'studio', NOW).find(({ name }) => name === 'skills')!.rows.find(({ name }) => name === 'survey-import')).toMatchObject({ is: 'unknown', end: 'leads outside the home folder on studio, so it isn’t read', open: null });
  });
});

describe('the page', () => {
  it('is reached from the machine’s page, by those whose machine it is', () => {
    roster(studio());
    render(<MachinePage machine={OTHER_MACHINE} />);
    fireEvent.click(within(part('customize')).getByRole('button'));
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE, view: 'customize' });
    act(() => roster(studio({ said: { heard: { at: iso(), live: true, may: { ...MAY, folder: false }, facts: FACTS } } })));
    expect(part('customize'), 'the machine knows better').toBeNull();
    act(() => roster(studio({ mine: undefined, said: undefined })));
    expect(part('customize'), 'an administrator of a machine the org owns').toBeNull();
    act(() => roster(studio({ ...DOWN, refusal: 'removed' })));
    expect(part('customize'), 'it shut this Mac out').toBeNull();
    act(() => roster(studio({ said: undefined })));
    expect(part('customize')).not.toBeNull();
  });

  it('looks once as it opens, folds what is the same, and opens a skill’s folder there', async () => {
    roster(studio());
    page();
    expect(screen.getByRole('status').textContent).toBe('Looking at both…');
    expect(fake.invoked('customization.beside')).toEqual([{ machine: OTHER_MACHINE }]);
    await reads();
    expect(head()).toBe('studio differs from this Mac in 13 things');
    expect(document.body.textContent).toContain('Looked just now');
    expect(part('plugins').textContent).not.toContain('hookify');
    fireEvent.click(within(part('plugins')).getByRole('button', { name: '8 the same' }));
    expect(part('plugins').textContent).toContain('hookify');
    fireEvent.click(within(part('skills')).getByRole('button', { name: 'survey-import' }));
    expect(part('skills').textContent).toContain('scripts/convert.py');
    expect(within(part('skills')).getByRole('button', { name: 'Open survey-import on studio' })).toBeTruthy();
    expect(within(part('skills')).queryByRole('button', { name: /label-placement on studio/ }), 'which isn’t there').toBeNull();
    expect(looks()).toBe(1);
  });

  it('looks again for who comes back after a minute, or asks', async () => {
    roster(studio());
    page();
    await reads();
    const to = (event: 'blur' | 'focus') => act(() => void window.dispatchEvent(new Event(event)));
    to('blur');
    vi.setSystemTime(NOW + LOOK_AGAIN_MS);
    to('focus');
    expect(looks()).toBe(2);
    expect(head(), 'what is on screen stays meanwhile').toContain('13 things');
    await reads();
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    expect(looks()).toBe(3);
  });

  it('keeps what it read when the machine falls silent, with its time and without its presses, and looks once it is back', async () => {
    roster(studio());
    page();
    await reads();
    act(() => roster(studio(DOWN)));
    expect(head()).toBe('studio doesn’t answer');
    expect(document.body.textContent).toMatch(/What is below is from \d/);
    expect(part('plugins').textContent).toContain('map-review');
    expect(screen.queryByRole('button', { name: /on studio$/ })).toBeNull();
    vi.setSystemTime(NOW + LOOK_AGAIN_MS);
    act(() => roster(studio()));
    expect(looks()).toBe(2);
  });

  it('says why it knows nothing', async () => {
    roster(studio());
    for (const [why, words] of [['not-offered', 'How studio is set up isn’t known here'], ['gone', 'How studio is set up is for its owners alone'], ['here', 'This Mac’s own setup couldn’t be read'], ['there', 'How studio is set up couldn’t be read'], ['offline', 'studio doesn’t answer']] as const) {
      page();
      await fails(why);
      expect(head()).toBe(words);
      expect(document.querySelector('[data-machine-part]')).toBeNull();
      cleanup();
    }
  });

  it('shows nothing of it once the machine is enrolled anew or another person is signed in, also where a tab kept it', async () => {
    holdPage('tab-1', 'machine', null, () => {});
    const tab = () => render(<PagePlaceContext.Provider value={{ tab: 'tab-1', go: () => {} }}><SetupPage machine={OTHER_MACHINE} /></PagePlaceContext.Provider>);
    roster(studio({ bound: 'first' }));
    tab();
    await reads();
    cleanup();
    tab();
    expect([looks(), document.body.textContent!.includes('map-review')], 'as it was left').toEqual([1, true]);
    cleanup();
    roster(studio({ ...DOWN, bound: 'second' }));
    tab();
    expect(document.body.textContent).not.toContain('map-review');
    act(() => roster(studio({ bound: 'second' })));
    expect(looks(), 'and it is looked at anew').toBe(2);
    act(() => roster(studio({ bound: 'third' }))); // while that look is out
    await reads();
    expect(document.body.textContent).not.toContain('map-review');
    await reads();
    expect([looks(), document.body.textContent!.includes('map-review')]).toEqual([3, true]);
    letPageGo('tab-1');
  });

  it('shows nothing of it any more to one who stops being an owner', async () => {
    roster(studio());
    page();
    await reads();
    act(() => roster(studio({ ...DOWN, owner: false, mine: undefined, said: { heard: { at: iso(), live: false, may: MAY } } }))); // the machine is away, and what it said last is from before
    expect(document.body.textContent).not.toContain('map-review');
    expect(head()).toBe('How studio is set up is for its owners alone');
    act(() => roster(studio()));
    await reads();
    expect(document.body.textContent).toContain('map-review');
    act(() => roster(studio({ ...DOWN, refusal: 'removed' }))); // it shut this Mac out, and the org doesn’t know
    expect(document.body.textContent).not.toContain('map-review');
    act(() => roster(studio()));
    expect(document.body.textContent, 'nor when they are one again, before a new look').not.toContain('map-review');
  });
});
