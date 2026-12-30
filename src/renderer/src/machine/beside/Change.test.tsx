// A change of another machine's setup from its page (RW10 G11, P2): what is asked before it, what of it goes, how it goes,
// and what is told of it after.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import { beside } from '@shared/customized/beside';
import type { End } from '@shared/customized/act';
import type { Changing, Listed } from '@shared/customized/list';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import { twoSetups } from '../../../../../test/support/customized';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { resetShellStores } from '../../test-support/shell-stores';
import { actsOf, askedOf, cameWords, endOf, lineOf } from './change-words';
import { settingName } from './setting-words';
import { SetupPage } from './SetupPage';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const AT = new Date(NOW).toISOString();
const studio = (more: Partial<MachineState> = {}): MachineState => ({
  ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: AT, generation: 1, owner: true, mine: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY], build: '1.4.2+b',
  said: { heard: { at: AT, live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, claude: { is: 'ok', looked: AT } } } } }, ...more,
});
const line = (over: Partial<Listed>): Listed => ({ do: 'plugin-add', id: 'map-review@cartographers', at: 0, group: 'added', ticked: true, from: null, runs: [], needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null, ...over });
const THINGS: Listed[] = [
  line({ from: 'github.com/cartographers/maps', runs: ['hooks', 'servers'], needs: ['tile-core@cartographers'], on: true }),
  line({ at: 1, id: 'kept-here@mine', ticked: false, no: 'folder' }),
  line({ at: 2, do: 'plugin-update', id: 'code-review@official', group: 'raised', versions: { here: '1.4.0', there: '1.2.0' } }),
  line({ at: 3, do: 'plugin-off', id: 'loud@official', group: 'otherwise', ticked: false }),
];
const changing = (over: Partial<Changing>): Changing => ({ op: 'sent-op', sent: AT, stands: 'going', over: null, things: [{ do: 'plugin-add', id: 'map-review@cartographers', end: null }, { do: 'plugin-update', id: 'code-review@official', end: null }], now: 0, stopping: false, also: [], ...over });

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
const head = () => screen.getByRole('heading', { level: 2 }).textContent;
const answers = (name: string, value: unknown) => act(() => fake.reply(name as never, value as never));
const reads = (at = AT) => { const { here, there } = twoSetups(NOW); return answers('customization.beside', { is: 'read', at, beside: beside(here, there) }); };
async function page(more: Partial<MachineState> = {}, last: Changing | null = null) {
  useMachines.getState().applyRoster([studio(more)]);
  render(<SetupPage machine={OTHER_MACHINE} />);
  await answers('customization.changing', last);
  await reads();
  while (fake.pending('customization.changing') > 0) await answers('customization.changing', last); // asked once more by the look
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const row = (name: string) => screen.getByTitle(name).closest('li')!;

describe('the words', () => {
  it('of a line: where it comes from, what of it runs there and what comes with it, or why it can’t go', () => {
    const says = (over: Partial<Listed>) => { const { words, runs } = lineOf(line(over), 'studio'); return runs === null ? words : `${words} [${runs}]`; };
    expect(THINGS.map((each) => says(each))).toEqual([
      'Plugin from github.com/cartographers/maps. Brings tile-core, which it needs. [hooks and a server]',
      'Its marketplace is a folder of this Mac, which studio doesn’t have',
      '1.2.0 to the newest in its marketplace, 1.4.0 or later',
      'On there, off here',
    ]);
    expect(says({ runs: null })).toBe('Plugin from cartographers. What of it runs by itself isn’t known');
    expect(says({ do: 'plugin-update', group: 'otherwise', versions: { here: '1.0', there: '2.0' }, on: true })).toBe('2.0 there, 1.0 here. It becomes the newest in its marketplace. Turned on');
    expect(askedOf('studio', null, 1).lead).toBe('1 thing goes to studio. What only studio has stays as it is.');
  });
  it('of what a row offers, by how the thing is there', () => {
    const { here, there } = twoSetups(NOW);
    const acts = actsOf(beside(here, there), { connectors: false, files: null });
    const of = (key: string) => acts.get(key)?.map(({ label }) => label);
    expect([of('plugin map-review@cartographers'), of('plugin code-review@claude-plugins-official'), of('plugin sketch-kit@tide-tools'), of('plugin sheet-export@tide-tools')]).toEqual([['Add…'], ['Update…', 'Turn off…', 'Remove…'], ['Turn on…', 'Update…', 'Remove…'], ['Turn off…', 'Update…', 'Remove…']]);
    expect(of('marketplace tide-tools'), 'plugins there are from it').toEqual(['Update…']);
  });
  it('of an end nobody knows, only once nobody is at it', () => {
    const thing = { do: 'plugin-add' as const, id: 'a@b', end: null };
    expect([endOf(thing, 'studio', 'going').words, endOf(thing, 'studio', 'lost')]).toEqual(['', { part: 'unknown', words: 'what became of it isn’t known' }]);
  });
  it('of one thing alone: never that it wasn’t done where that isn’t known, or part of it was', () => {
    const came = (end: End | null, more: Partial<Changing> = {}) => cameWords(changing({ stands: end === null ? 'lost' : 'over', over: AT, things: [{ do: 'plugin-update', id: 'maps@tools', end }], ...more }), 'studio', NOW);
    expect([came(null), came({ is: 'unknown' }), came({ is: 'stopped', part: true }), came({ is: 'stopped' }), came({ is: 'not-begun' }, { refused: 'busy' })]).toEqual([
      'Whether maps was updated isn’t known.', 'Whether maps was updated isn’t known.', 'maps was only partly updated.', 'maps wasn’t updated.', 'Another change of studio is under way. Nothing was done.',
    ]);
    const late = endOf({ do: 'setting-put', id: 'theme', end: { is: 'changed', part: true, kept: 'folder' } }, 'studio', 'over');
    expect(late.part).toBe('undone');
    expect(late.words).toContain('while MAWS was saving');
    expect(late.words).not.toContain('it was left');
    const said = (end: End) => endOf({ do: 'plugin-update', id: 'maps@tools', end }, 'studio', 'over').words;
    expect([said({ is: 'refused', why: 'no-newer', part: true }), said({ is: 'already', unset: true })]).toEqual(['Its marketplace on studio has nothing newer. Part of it was done before that', 'was there already, and its options were left as they are']);
    expect(lineOf(line({ do: 'plugin-update', group: 'otherwise', no: 'other-marketplace' }), 'studio').words).toBe('On studio it comes from another marketplace named cartographers');
  });
});

it('makes a less guarded mode an explicit choice, and offers each rule alone only where supported', async () => {
  await page();
  expect(within(row('Mode of new sessions')).queryByRole('button')).toBeNull();
  cleanup();
  await page({ capabilities: [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_SETTINGS_CAPABILITY] });
  press('3 rules that allow');
  expect(screen.getByRole('button', { name: 'Add Bash(git push *)' })).toBeTruthy();
  press('Use this Mac’s Mode of new sessions');
  await answers('customization.list', { is: 'list', question: 'q', things: [line({
    do: 'setting-put', id: 'permissions.defaultMode', ticked: false, group: 'asked',
    setting: { here: 'auto', there: 'plan', wider: true, private: false, script: null, replaces: false, event: null },
  })] });
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('Auto in place of Plan');
  expect(dialog.textContent).toContain('without asking');
  const submit = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Change studio' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(within(dialog).getByRole('checkbox'));
  fireEvent.click(submit);
  expect(fake.invoked('customization.change').at(-1)).toEqual({ machine: OTHER_MACHINE, question: 'q', ticked: [0] });
});

describe('the whole list', () => {
  it('goes with at most as many things as one act takes', async () => {
    await page();
    press('Make it like this Mac…');
    await answers('customization.list', { is: 'list', question: 'q1', things: Array.from({ length: 300 }, (_, at) => ({ ...THINGS[0]!, at, id: `p${at}@cartographers` })) });
    const sheet = within(screen.getByRole('dialog', { name: 'Make studio like this Mac' }));
    expect(sheet.getByText('256 things go to studio. What only studio has stays as it is. At most 256 go at once.')).toBeTruthy();
    fireEvent.click(sheet.getAllByRole('checkbox').at(-1)!);
    expect(sheet.getByRole<HTMLButtonElement>('button', { name: 'Change studio' }).disabled).toBe(true);
  });

  it('is looked over, goes with what is ticked, is told as it goes, and the machine is looked at again after it', async () => {
    await page();
    expect(screen.getByText('Shows the list first. Nothing on studio is removed.')).toBeTruthy();
    press('Make it like this Mac…');
    expect(fake.invoked('customization.list')).toEqual([{ machine: OTHER_MACHINE, look: AT }]);
    await answers('customization.list', { is: 'list', question: 'q1', things: THINGS });
    const sheet = within(screen.getByRole('dialog', { name: 'Make studio like this Mac' }));
    expect(sheet.getByText('2 things go to studio. What only studio has stays as it is.')).toBeTruthy();
    expect(sheet.getByText('Chats that run on studio may take this on while they run, other people’s too.')).toBeTruthy();
    const boxes = sheet.getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([[true, false], [false, true], [true, false], [false, false]]);
    fireEvent.click(boxes[2]!);
    fireEvent.click(boxes[3]!);
    fireEvent.click(sheet.getByRole('button', { name: 'Change studio' }));
    expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q1', ticked: [0, 3] }]);
    await answers('customization.change', { is: 'sent', op: 'sent-op' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await answers('customization.changing', changing({}));
    expect(head()).toBe('studio is being changed');
    expect(document.querySelector('[data-machine-part="plugins"]')).toBeNull();
    await answers('customization.changing', changing({}));
    press('Stop');
    expect(fake.invoked('customization.changing').at(-1)).toEqual({ machine: OTHER_MACHINE, stop: changing({}).sent });
    const looks = fake.invoked('customization.beside').length;
    await answers('customization.changing', changing({ stands: 'over', over: AT, now: null, things: [{ do: 'plugin-add', id: 'map-review@cartographers', end: { is: 'refused', why: 'no-access' } }, { do: 'plugin-update', id: 'code-review@official', end: { is: 'done' } }], also: ['tile-core@cartographers'] }));
    expect(fake.invoked('customization.beside')).toHaveLength(looks + 1);
    await reads();
    expect(head()).toBe('studio differs from this Mac in 13 things');
    expect(screen.getByText(/^1 of 2 things were done at/)).toBeTruthy();
    expect(screen.getByText('studio can’t read its repository. It needs access of its own')).toBeTruthy();
    expect(document.querySelector('[data-machine-part="done"]')!.textContent).toBe('Donecode-review. tile-core came along');
  });

  it('that isn’t confirmed sends nothing and stays open; one that is refused is told on the page', async () => {
    await page();
    press('Make it like this Mac…');
    await answers('customization.list', { is: 'list', question: 'q1', things: THINGS });
    press('Change studio');
    await answers('customization.change', { is: 'refused', why: 'step-up-cancelled' });
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('You didn’t confirm it, so nothing was sent.');
    press('Change studio');
    await answers('customization.change', { is: 'refused', why: 'busy' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Another change of studio is under way. Nothing was done.');
  });

  it('of a look that another window has replaced is made anew from a look of its own', async () => {
    await page();
    press('Make it like this Mac…');
    await answers('customization.list', { is: 'none', why: 'look' });
    const later = new Date(NOW + 5_000).toISOString();
    await reads(later);
    expect(fake.invoked('customization.list').at(-1)).toEqual({ machine: OTHER_MACHINE, look: later });
    await answers('customization.list', { is: 'none', why: 'look' });
    expect(fake.invoked('customization.list')).toHaveLength(2);
    expect(screen.getByRole('alert').textContent).toBe('What is on studio was looked at again since. Try it once more.');
  });
});

describe('one thing', () => {
  it('is asked for from its row, says the machine, and its removal isn’t Enter’s', async () => {
    await page();
    const user = userEvent.setup({ advanceTimers: () => {} });
    fireEvent.click(within(row('sheet-export')).getByRole('button', { name: 'Turn off sheet-export' }));
    expect(fake.invoked('customization.list').at(-1)).toEqual({ machine: OTHER_MACHINE, look: AT, of: { do: 'plugin-off', id: 'sheet-export@tide-tools' } });
    await answers('customization.list', { is: 'none', why: 'offline' });
    await user.click(within(row('sheet-export')).getByRole('button', { name: 'More for sheet-export' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove…' }));
    await answers('customization.list', { is: 'list', question: 'q2', things: [line({ do: 'plugin-remove', id: 'sheet-export@tide-tools', group: 'asked' })] });
    const sheet = within(screen.getByRole('dialog', { name: 'Remove sheet-export from studio' }));
    expect(sheet.queryByRole('checkbox')).toBeNull();
    expect(sheet.getByRole('button', { name: 'Remove from studio' })).not.toBe(document.activeElement);
    fireEvent.click(sheet.getByRole('button', { name: 'Remove from studio' }));
    expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q2', ticked: [0] }]);
  });

  it('whose marketplace asks to run a command goes only once that is read', async () => {
    const sha256 = 'c'.repeat(64);
    await page({}, changing({ stands: 'over', over: AT, now: null, things: [{ do: 'plugin-add', id: 'map-review@cartographers', end: { is: 'asks', command: { sha256, text: 'npm ci' } } }] }));
    press('Read the command of map-review');
    expect(fake.invoked('customization.list').at(-1)).toEqual({ machine: OTHER_MACHINE, look: AT, of: { do: 'plugin-add', id: 'map-review@cartographers' }, agreed: sha256 });
    await answers('customization.list', { is: 'list', question: 'q3', things: [line({ group: 'asked', command: 'npm ci' })] });
    const sheet = within(screen.getByRole('dialog', { name: 'Add map-review to studio' }));
    expect(sheet.getByLabelText('Its marketplace asks to run this on studio:').textContent).toBe('npm ci');
    expect(sheet.getByRole('button', { name: 'Add to studio' })).not.toBe(document.activeElement);
  });
});

it('has a plugin’s secret typed and its own tick for what may be a key, and tells what is left to fill in', async () => {
  await page();
  fireEvent.click(within(row('map-review')).getByRole('button', { name: 'Add map-review' }));
  const option = { required: false, value: null };
  await answers('customization.list', { is: 'list', question: 'q4', things: [line({ group: 'asked', options: [{ ...option, name: 'region', title: 'Region', is: 'copied', value: 'eu' }, { ...option, name: 'hook', title: 'Hook', is: 'chosen' }, { ...option, name: 'key', title: 'API key', is: 'typed' }, { ...option, name: 'tags', title: 'Tags', is: 'there' }] })] });
  const sheet = within(screen.getByRole('dialog', { name: 'Add map-review to studio' }));
  expect(sheet.getByText('Plugin from cartographers. With Region eu. Tags is set on studio itself')).toBeTruthy();
  const field = sheet.getByLabelText<HTMLInputElement>('API key, for studio');
  expect(field.type).toBe('password');
  fireEvent.change(field, { target: { value: 'typed-here' } });
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Hook' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Add to studio' }));
  expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q4', ticked: [0], options: [{ at: 0, name: 'key', value: 'typed-here' }, { at: 0, name: 'hook' }] }]);
  await answers('customization.change', { is: 'sent', op: 'sent-op' });
  await answers('customization.changing', changing({ stands: 'over', over: AT, now: null, things: [{ do: 'plugin-add', id: 'map-review@cartographers', asks: true, end: { is: 'done' } }] }));
  expect(document.querySelector('[data-machine-part="yours"]')!.textContent).toBe('Left to youmap-reviewadded, and has options to fill in');
  expect(screen.getByText(/^map-review was added at/)).toBeTruthy();
});

it('a machine whose MAWS is older, or that doesn’t answer, offers nothing', async () => {
  await page({ capabilities: [MACHINE_SAYS_CAPABILITY] });
  expect(screen.getByText('To change it from here, studio needs a newer MAWS.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Make it like|^Add |^Turn |More for/ })).toBeNull();
  cleanup();
  await page({}, changing({}));
  act(() => useMachines.getState().applyRoster([studio({ state: 'down', capabilities: undefined })]));
  expect(screen.getByText(/studio doesn’t answer now\. What came of it is said once it is back\./)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

it('looks once more at a machine whose change ended after the look that is shown, also where nobody saw it go', async () => {
  const over = (at: number) => changing({ stands: 'over', sent: new Date(at).toISOString(), over: new Date(at).toISOString(), now: null });
  await page({}, over(NOW + 1_000));
  const looks = fake.invoked('customization.beside').length;
  expect(looks).toBe(2);
  await reads();
  while (fake.pending('customization.changing') > 0) await answers('customization.changing', over(NOW + 1_000));
  expect(fake.invoked('customization.beside'), 'once of each').toHaveLength(looks);
});

it('names a hook replacement even when the script itself stays, and offers removal of settings.json overrides only', () => {
  const setting = { here: 'sh', there: 'sh', event: 'PreToolUse', private: false, wider: true, script: null, replaces: false, replacesHook: true as const };
  const { words } = lineOf(line({ id: 'hooks 0', do: 'run-put', setting }), 'studio');
  expect(words).toMatch(/replace.*hook/i);
  const { here, there } = twoSetups(NOW);
  const view = beside(here, there);
  view.settings.values = [
    { id: 'respectGitignore', is: 'extra', here: null, there: true, inSettings: true },
    { id: 'workflowSizeGuideline', is: 'extra', here: null, there: 'small' },
  ];
  const acts = actsOf(view, { connectors: false, settings: true, files: null });
  expect(acts.get('setting value respectGitignore')).toMatchObject([{ thing: { do: 'setting-remove' } }]);
  expect(acts.has('setting value workflowSizeGuideline')).toBe(false);
});

it('explains what is no longer checked when hooks are disabled or messages are accepted', () => {
  const words = (id: string, here: boolean | string, what: 'maws-set' | 'setting-put' = 'setting-put') =>
    lineOf(line({ id, do: what, setting: { here, there: null, event: null, private: false, wider: true, script: null, replaces: false } }), 'studio').words;
  expect(words('disableAllHooks', true)).toMatch(/hooks.*(block|stop|ask)/i);
  expect(words('hooks', false, 'maws-set')).toMatch(/hooks.*(block|stop|ask)/i);
  expect(words('crossSessionInbound', 'accept')).toMatch(/messages from .*sessions/i);
});

describe('what a setting can change on the other machine', () => {
  const say = (id: string, what: Listed['do'], choice: Partial<NonNullable<Listed['setting']>>) => lineOf(line({
    do: what, id, setting: { here: null, there: null, wider: false, private: false, script: null, replaces: false, event: null, ...choice },
  }), 'studio').words;

  it('is one line like the others: no full stop of its own, and a rule is called by what it does', () => {
    expect(say('theme', 'setting-put', { here: 'light', there: 'dark' })).toBe('light in place of dark');
    expect(settingName({ do: 'entry-add', id: 'permissions.deny 2' })).toBe('Deny');
  });

  it('names the conversations that will be deleted, including a return to the default', () => {
    expect(say('cleanupPeriodDays', 'setting-put', { here: 7 })).toMatch(/deletes conversations on studio.*7 days/i);
    expect(say('cleanupPeriodDays', 'setting-remove', { there: 60 })).toMatch(/deletes conversations on studio.*30 days/i);
    expect(say('cleanupPeriodDays', 'setting-put', { here: 60 })).not.toMatch(/deletes/i);
    expect(say('syncClaudeAiSkills', 'setting-put', { here: false })).toMatch(/trash/i);
  });

  it('describes what each permission hook can decide, without implying an old hook goes', () => {
    expect(say('hooks 0', 'run-put', { event: 'PermissionRequest', wider: true })).toMatch(/approve actions without asking you/i);
    const words = say('hooks 0', 'run-put', { event: 'PreToolUse', wider: true });
    expect(words).toMatch(/allow or block actions/i);
    expect(words).not.toMatch(/old hook/i);
  });

  it('names the sign-in change when adding or removing a credential helper', () => {
    expect(say('apiKeyHelper 0', 'run-put', {})).toMatch(/how Claude signs in on studio/i);
    expect(say('awsAuthRefresh 1', 'run-remove', {})).toMatch(/how Claude signs in on studio/i);
  });

  it('warns about other uses of a replaced status line script, not approval prompts', () => {
    const words = say('statusLine 0', 'run-put', { script: 'line.sh', replaces: true, wider: true });
    expect(words).toMatch(/other commands.*use/i);
    expect(words).not.toMatch(/without asking/i);
  });
});

it('has a way to Discover for the machine, beside the whole list', async () => {
  await page();
  press('Add…');
  expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE, view: 'customize', add: 'all' });
});
