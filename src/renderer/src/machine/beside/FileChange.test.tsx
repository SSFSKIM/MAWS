// Skills and instructions in a change of another machine's setup, from its page (RW10 G11, P4): what a row offers, what a
// line says and asks for, both texts before one takes the other's place, and what is told after.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CUSTOMIZE_FILES_CAPABILITY } from '@shared/customized/act-files';
import { beside } from '@shared/customized/beside';
import type { Changing, Listed } from '@shared/customized/list';
import type { ListedFile } from '@shared/customized/list-files';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import { twoSetups } from '../../../../../test/support/customized';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import { resetShellStores } from '../../test-support/shell-stores';
import { actsOf, endOf, keptOf, lineOf } from './change-words';
import { SetupPage } from './SetupPage';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const DAY = 86_400_000;
const AT = new Date(NOW).toISOString();
const studio = (platform: 'darwin' | 'linux' = 'darwin'): MachineState => ({
  ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: AT, generation: 1, owner: true, mine: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY], build: '1.4.2+b',
  said: { heard: { at: AT, live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform, needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, claude: { is: 'ok', looked: AT } } } } },
});
const line = (over: Partial<Listed>, file: Partial<ListedFile> = {}): Listed => ({
  do: 'skill-put', id: 'label-placement', at: 0, group: 'added', ticked: true, from: null, runs: null, needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null, ...over,
  file: { files: 6, bytes: 900, goes: 6, must: null, programs: [], differ: 0, newer: null, stay: [], both: false, kind: 'skill', ...file },
});
const KEY = { name: '.env', title: '.env', is: 'chosen' as const, value: null, required: false };
const THINGS = [
  line({ options: [KEY] }, { files: 7, programs: ['place.py'] }),
  line({ at: 1, do: 'text-put', id: 'agents/reviewer.md' }, { kind: 'agent', files: 1, goes: 1 }),
  line({ at: 2, id: 'survey-import', group: 'otherwise', ticked: false }, { differ: 2, goes: 2, newer: { files: 1, at: NOW - 2 * DAY }, stay: ['notes.md'] }),
  line({ at: 3, do: 'text-put', id: 'CLAUDE.md', group: 'otherwise', ticked: false }, { kind: 'memory', files: 1, goes: 1, differ: 1, both: true, newer: { files: 1, at: NOW - 2 * DAY } }),
  line({ at: 4, id: 'maps', ticked: false, no: 'large' }, { files: 12, bytes: 23 * 1024 * 1024 }),
];
const over = (things: Changing['things']): Changing => ({ op: 'sent-op', sent: AT, stands: 'over', over: AT, things, now: null, stopping: false, also: [] });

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
const answers = (name: string, value: unknown) => act(() => fake.reply(name as never, value as never));
const setups = () => { const { here, there } = twoSetups(NOW); return beside(here, there); };
async function page(last: Changing | null = null) {
  useMachines.getState().applyRoster([studio()]);
  render(<SetupPage machine={OTHER_MACHINE} />);
  await answers('customization.changing', last);
  await answers('customization.beside', { is: 'read', at: AT, beside: setups() });
  while (fake.pending('customization.changing') > 0) await answers('customization.changing', last);
}
const row = (name: string) => screen.getByTitle(name).closest('li')!;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('a row offers what fits how the thing is there, and only on a machine that takes it', () => {
  const of = (key: string, files: string | null = 'studio') => actsOf(setups(), { connectors: false, files }).get(key)?.map(({ label }) => label);
  expect([of('skill label-placement'), of('skill survey-import'), of('skill tide-tables'), of('instruction CLAUDE.md'), of('instruction agents/reviewer.md'), of('instruction rules/units.md')]).toEqual([
    ['Add to studio…'], ['Use this Mac’s…', 'Remove…'], ['Remove…'], ['Use this Mac’s…', 'Remove…'], ['Add to studio…'], ['Remove…'],
  ]);
  expect(of('skill label-placement', null)).toBeUndefined();
});

it('a line says what goes, what of it is a program, what is newer there and what stays', () => {
  const says = (thing: Listed, linux = false) => { const { words, runs, label } = lineOf(thing, 'studio', linux, NOW); return runs === null ? words : `${words} ${label} ${runs}`; };
  expect(THINGS.map((each) => says(each))).toEqual([
    'Skill, 6 files. Has a program: place.py', 'Agent', '2 files differ, one is newer on studio. notes.md is only there and stays', 'Newer on studio, Dec 28', '23.0 MB in 12 files, which is too much to send. A skill goes up to 20 MB and 500 files',
  ]);
  expect(says(line({ group: 'raised' }, { files: 5, goes: 2, programs: ['a', 'b', 'c', 'd'] }))).toBe('2 files it doesn’t have. Has programs: a, b and 2 more');
  const gone = line({ do: 'skill-remove', group: 'asked' });
  expect([says(gone), says(gone, true)]).toEqual(['Skill, 6 files. It goes to the Trash there', 'Skill, 6 files. It is kept in ~/.local/share/maws/replaced there for 30 days']);
});

it('an instruction can be ticked once both were seen, and a key goes by its own tick', async () => {
  await page();
  press('Make it like this Mac…');
  await answers('customization.list', { is: 'list', question: 'q1', things: THINGS });
  const sheet = within(screen.getByRole('dialog', { name: 'Make studio like this Mac' }));
  const box = (name: RegExp) => sheet.getByRole<HTMLInputElement>('checkbox', { name });
  expect([box(/^CLAUDE\.md/).disabled, box(/^maps/).disabled, box(/^survey-import/).disabled]).toEqual([true, true, false]);
  expect(box(/^CLAUDE\.md/).closest('li')!.textContent).toContain('See both first');
  expect(fake.invoked('customization.both')).toEqual([]);
  fireEvent.click(sheet.getByRole('button', { name: 'See both: CLAUDE.md' }));
  expect(fake.invoked('customization.both')).toEqual([{ machine: OTHER_MACHINE, question: 'q1', at: 3 }]);
  await answers('customization.both', { is: 'both', here: 'Be brief.\nUse metric.\n', there: 'Be thorough.\nUse metric.\n' });
  const texts = await sheet.findByRole('region', { name: 'CLAUDE.md on both' }).then((region) => vi.waitFor(() => { const lines = [...region.querySelectorAll('[data-diff]')]; if (lines.length === 0) throw new Error('not drawn'); return lines.map((each) => [each.getAttribute('data-diff'), each.lastChild!.textContent]); }));
  expect(texts).toEqual([['del', 'Be thorough.'], ['add', 'Be brief.'], ['context', 'Use metric.']]);
  expect(box(/^CLAUDE\.md/).closest('li')!.textContent).not.toContain('See both first');
  fireEvent.click(box(/^CLAUDE\.md/));
  fireEvent.click(sheet.getByRole('checkbox', { name: '.env' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Change studio' }));
  expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q1', ticked: [0, 1, 3], options: [{ at: 0, name: '.env' }] }]);
  expect([box(/^CLAUDE\.md/), box(/^survey-import/), box(/^\.env/)].map((input) => input.matches(':disabled'))).toEqual([true, true, true]);
  // closed while its files are on their way: nothing is to come of them
  fireEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
  expect(fake.invoked('customization.changing').at(-1)).toEqual({ machine: OTHER_MACHINE, question: 'q1' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('from its row an instruction’s two texts are there at once, and it goes only after them, or after why one isn’t shown', async () => {
  await page();
  fireEvent.click(within(row('CLAUDE.md')).getByRole('button', { name: 'Use this Mac’s CLAUDE.md' }));
  await answers('customization.list', { is: 'list', question: 'q2', things: [{ ...THINGS[3]!, at: 0, group: 'asked', ticked: true }] });
  const sheet = within(screen.getByRole('dialog', { name: 'Use this Mac’s CLAUDE.md on studio' }));
  const go = sheet.getByRole<HTMLButtonElement>('button', { name: 'Use on studio' });
  expect(go.disabled).toBe(true);
  await answers('customization.both', { is: 'none', why: 'key' });
  expect(sheet.getByText('What studio has holds a key, so it isn’t shown here. It is kept there if you replace it.')).toBeTruthy();
  expect(go.disabled).toBe(false);
});

it('a skill that has nothing but what may be a key goes with one of them ticked', async () => {
  await page();
  fireEvent.click(within(row('label-placement')).getByRole('button', { name: 'Add to studio label-placement' }));
  await answers('customization.list', { is: 'list', question: 'q3', things: [line({ group: 'asked', options: [{ ...KEY, name: 'SKILL.md', title: 'SKILL.md' }] }, { must: ['SKILL.md'] })] });
  const sheet = within(screen.getByRole('dialog', { name: 'Add label-placement to studio' }));
  const go = sheet.getByRole<HTMLButtonElement>('button', { name: 'Add to studio' });
  expect(go.disabled).toBe(true);
  fireEvent.click(sheet.getByRole('checkbox', { name: 'SKILL.md' }));
  expect(go.disabled).toBe(false);
});

it('tells what stayed here, where what was there is, and why something wasn’t done', async () => {
  const done = { is: 'done' as const };
  await page(over([
    { do: 'skill-put', id: 'label-placement', without: ['.env'], end: done }, { do: 'text-put', id: 'CLAUDE.md', end: { ...done, kept: 'trash' } }, { do: 'text-put', id: 'agents/reviewer.md', here: true, end: { is: 'refused', why: 'here' } },
  ]));
  expect(document.querySelector('[data-machine-part="yours"]')!.textContent).toBe('Left to youlabel-placementwent without its .envOpen on studio');
  expect(document.querySelector('[data-machine-part="done"]')!.textContent).toBe('DoneCLAUDE.md. What was replaced is in the Trash on studio');
  expect(document.querySelector('[data-machine-part="undone"]')!.textContent).toBe('Not donereviewerIt changed on this Mac since you looked it over, so it wasn’t sent');
  const of = (why: string) => endOf({ do: 'skill-put', id: 'x', end: { is: 'refused', why: why as never } }, 'studio', 'over').words;
  expect([of('elsewhere'), of('linked'), of('taken')]).toEqual(['A link on studio leads to where MAWS doesn’t write, so it was left', 'A part of it is a link on studio, so it was left', 'studio has something else of that name there']);
  expect(keptOf(over([{ do: 'text-remove', id: 'CLAUDE.md', end: { ...done, kept: 'folder' } }]), 'mini')).toBe('What was removed is in ~/.local/share/maws/replaced on mini for 30 days');
});
it('offers to add a missing key file from an otherwise matching skill’s own row', () => {
  const seen = setups();
  const skill = seen.skills.rows.find(({ id }) => id === 'tide-tables')!;
  skill.files.push({ path: '.env', key: true, is: 'absent', newer: null });
  expect(actsOf(seen, { connectors: false, files: 'studio' }).get('skill tide-tables')?.map(({ thing }) => thing.do)).toEqual(['skill-put', 'skill-remove']);
});

it('says why the text here is withheld and lets the person choose again after cancelling the touch', async () => {
  await page();
  fireEvent.click(within(row('CLAUDE.md')).getByRole('button', { name: 'Use this Mac’s CLAUDE.md' }));
  await answers('customization.list', { is: 'list', question: 'q4', things: [{ ...THINGS[3]!, at: 0, group: 'asked', ticked: true, options: [{ ...KEY, title: 'CLAUDE.md', name: 'CLAUDE.md' }] }] });
  await answers('customization.both', { is: 'none', why: 'key-here' });
  expect(screen.getByText(/this Mac.*key/i)).toBeTruthy();
  const tick = screen.getByRole('checkbox', { name: 'CLAUDE.md' });
  fireEvent.click(tick);
  press('Use on studio');
  expect(tick.matches(':disabled')).toBe(true);
  await answers('customization.change', { is: 'refused', why: 'step-up-cancelled' });
  expect(tick.matches(':disabled')).toBe(false);
});
