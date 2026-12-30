// A connector of another machine changed from its page (RW10 G11, P3): what a row offers, which of its values go, and a
// sign-in while its page is out in the browser.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { beside } from '@shared/customized/beside';
import type { Changing, Listed } from '@shared/customized/list';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import { twoSetups } from '../../../../../test/support/customized';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import { resetShellStores } from '../../test-support/shell-stores';
import { lineOf, optionWords } from './change-words';
import { SetupPage } from './SetupPage';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const AT = new Date(NOW).toISOString();
const studio = (capabilities: string[]): MachineState => ({
  ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: AT, generation: 1, owner: true, mine: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities, build: '1.4.2+b',
  said: { heard: { at: AT, live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, claude: { is: 'ok', looked: AT } } } } },
});
const line = (over: Partial<Listed>): Listed => ({ do: 'connector-add', id: 'linear', at: 0, group: 'asked', ticked: true, from: 'mcp.linear.app/mcp', runs: null, needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null, ...over });
const changing = (over: Partial<Changing>): Changing => ({ op: 'sent-op', sent: AT, stands: 'going', over: null, things: [{ do: 'connector-signin', id: 'notes', end: null }], now: 0, stopping: false, also: [], ...over });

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
async function page(last: Changing | null = null, capabilities = [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CONNECTORS_CAPABILITY]) {
  useMachines.getState().applyRoster([studio(capabilities)]);
  render(<SetupPage machine={OTHER_MACHINE} />);
  await answers('customization.changing', last);
  const { here, there } = twoSetups(NOW);
  await answers('customization.beside', { is: 'read', at: AT, beside: beside(here, there) });
  while (fake.pending('customization.changing') > 0) await answers('customization.changing', last);
}
const row = (name: string) => within(screen.getByTitle(name).closest('li')!);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('says where a connector leads or what it starts there, and why one can’t go or start', () => {
  const says = (over: Partial<Listed>) => { const { words, runs } = lineOf(line(over), 'studio'); return runs === null ? words : `${words} [${runs}]`; };
  expect([
    says({}), says({ from: null, starts: 'npx -y @x/db', lacks: 'npx' }), says({ do: 'connector-put' }), says({ no: 'form' }), says({ do: 'connector-remove' }),
  ]).toEqual([
    'Connector at mcp.linear.app/mcp', 'Connector. studio has no npx, so it can’t start there yet. [npx -y @x/db]', 'mcp.linear.app/mcp in place of the address there',
    'It has something set that can’t be given to another machine. Add it on studio itself', 'Connector at mcp.linear.app/mcp',
  ]);
});

it('in the whole list a replacing says what it costs, and what stays is said by where the typed address leads', () => {
  const words = (over: Partial<Listed>) => lineOf(line({ group: 'otherwise', ...over }), 'studio').words;
  for (const act of ['connector-put', 'connector-set'] as const) expect(words({ do: act })).toContain('if it was signed in on studio, it has to be signed in again');
  expect(words({ do: 'connector-put', from: null, starts: 'npx' })).not.toContain('signed in');
  const kept = { name: 'header K', title: 'K', is: 'either', value: null, required: false, kept: true } as const;
  const says = (typed?: string) => optionWords(kept, 'studio', line({ do: 'connector-put', from: 'a.example' }), typed);
  expect([says(), says('https://a.example/other')]).toEqual(Array(2).fill('Else the one on studio stays'));
  for (const typed of ['https://b.example/', 'http://a.example/', 'https://a.ex']) expect(says(typed), typed).toBe('It may be a key. Left out, it stays to be filled in');
});

it('is offered where the machine takes connectors, each of its values on its own tick or as it is typed', async () => {
  await page(null, [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY]);
  expect(row('linear').queryByRole('button', { name: 'Add linear' })).toBeNull();
  cleanup();
  await page();
  fireEvent.click(row('linear').getByRole('button', { name: 'Add linear' }));
  expect(fake.invoked('customization.list').at(-1)).toMatchObject({ of: { do: 'connector-add', id: 'linear' } });
  const option = { is: 'either' as const, value: null };
  await answers('customization.list', { is: 'list', question: 'q1', things: [line({ options: [{ ...option, name: 'address', title: 'Its address', required: true }, { ...option, name: 'header X-Team', title: 'X-Team', required: false }, { ...option, name: 'header Authorization', title: 'Authorization', required: false }] })] });
  const sheet = within(screen.getByRole('dialog', { name: 'Add linear to studio' }));
  const add = sheet.getByRole<HTMLButtonElement>('button', { name: 'Add to studio' });
  expect(add.disabled, 'it can’t go without its address').toBe(true);
  fireEvent.click(sheet.getByRole('checkbox', { name: 'This Mac’s Its address' }));
  expect(sheet.queryByLabelText('Its address, for studio')).toBeNull();
  expect(add.disabled).toBe(false);
  fireEvent.change(sheet.getByLabelText('Authorization, for studio'), { target: { value: 'typed-here' } });
  fireEvent.click(add);
  expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q1', ticked: [0], options: [{ at: 0, name: 'address' }, { at: 0, name: 'header Authorization', value: 'typed-here' }] }]);
});

it('a sign-in says where its page is and opens it once more, and one that is added may still want one', async () => {
  await page();
  const more = row('notes').getByRole('button', { name: 'More for notes' });
  expect(row('notes').getByRole('button', { name: 'Its values notes' })).toBeTruthy();
  expect(more).toBeTruthy();
  cleanup();
  await page(changing({ visit: 'open' }));
  expect(screen.getByText('Its page is open in your browser')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('notes is being signed in on studio');
  press('Open it again');
  expect(fake.invoked('customization.changing').at(-1)).toEqual({ machine: OTHER_MACHINE, open: AT });
  cleanup();
  await page(changing({ visit: 'port' }));
  expect(screen.getByText(/^Another program on this Mac listens/)).toBeTruthy();
  cleanup();
  await page(changing({ stands: 'over', over: AT, now: null, things: [{ do: 'connector-signin', id: 'notes', end: { is: 'refused', why: 'denied' } }] }));
  expect(document.querySelector('[data-machine-part="undone"]')!.textContent).toBe('Not donenotesThe page said noSign in…');
  expect(screen.getByRole('button', { name: 'Sign in to notes' }), 'it is tried again from there').toBeTruthy();
});
