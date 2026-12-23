// "What changes" on a pull request's view: its states, one press one ask, and that its words are drawn as text alone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { PullAccount, PullAccountState } from '@shared/ipc/schema/pulls';
import { fakeClient } from '../../../../test/support/fake-client';
import { resetShellStores } from '../test-support/shell-stores';
import { head, oid, read, view } from './fixtures';
import { PullView } from './PullView';
import { resetPulls } from './store';

const REF = { repository: 'harbor/atlas', number: 7 };
const account = (over: Partial<PullAccount> = {}): PullAccount => ({
  head: oid('c7'), base: 'main', at: '2026-12-23T08:00:00Z', sentence: 'The map draws at once.', scenes: [{ when: 'you open the map', before: 'it stayed grey for a while', now: 'it is there at once' }],
  same: 'What the map shows.', unread: { description: false, files: [], more: 0 }, ...over,
});
const state = (over: Partial<PullAccountState> = {}): PullAccountState => ({ account: null, writing: null, failed: null, missing: null, ...over });
let fake: ReturnType<typeof fakeClient>;
let now: PullAccountState;
let shown = view();
let queries: QueryClient;

beforeEach(async () => {
  resetShellStores();
  resetPulls();
  shown = view();
  now = state();
  fake = fakeClient({
    'pulls.tells': { tells: [] }, 'pulls.projects': { projects: [] }, 'pulls.read': () => read(shown), 'pulls.account': () => now,
    'pulls.writeAccount': () => (now = { ...now, failed: null, writing: { head: shown.head.oid } }), 'pulls.stopAccount': () => (now = { ...now, writing: null }),
  });
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});
/** What is read, or read again for an event, has come and is drawn. */
const readAll = async () => {
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await waitFor(() => expect(queries.isFetching()).toBe(0));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
};
async function open(): Promise<HTMLElement> {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queries}><PullView pull={REF} /></QueryClientProvider>);
  const box = await screen.findByRole('region', { name: 'What changes' });
  await readAll();
  return box;
}
const come = async (next: PullAccountState) => { now = next; act(() => fake.event('pulls.accountChanged', REF)); await readAll(); };
const button = (box: HTMLElement, name: string) => within(box).queryByRole('button', { name });

it('is written on a press alone, once, of the commit shown, and can be stopped', async () => {
  const box = await open();
  expect(box.textContent).toContain('A model writes it, on this Mac.');
  expect(fake.invoked('pulls.writeAccount')).toEqual([]);
  await userEvent.click(button(box, 'What changes')!);
  expect(fake.invoked('pulls.writeAccount')).toEqual([{ ...REF, head: oid('c7'), base: 'main', baseOid: oid('b0') }]);
  expect(button(box, 'What changes'), 'nothing to press twice').toBeNull();
  await userEvent.click(button(box, 'Stop')!);
  expect(fake.invoked('pulls.stopAccount')).toEqual([REF]);
  expect((button(box, 'What changes') as HTMLButtonElement).disabled).toBe(false);
});

it('shows what was written, says who wrote it and what was not read whole', async () => {
  const box = await open();
  await come(state({ account: account({ scenes: [...account().scenes, { when: 'the map is empty', before: null, now: 'a line says so' }], unread: { description: false, files: ['big/table.json'], more: 2 } }) }));
  expect(box.textContent).toContain('The map draws at once.');
  expect(within(box).getAllByRole('term').map((each) => each.textContent), 'a new thing has no before').toEqual(['When', 'Before', 'Now', 'When', 'Now']);
  expect(box.textContent).toContain('Stays the same: What the map shows.');
  expect(box.textContent).toMatch(/Written by a model .* It can be wrong\./);
  expect(box.textContent).toContain('Not read in full: 3 filesbig/table.jsonand 2 more');
  expect(within(box).queryAllByRole('button'), 'at the same commit there is nothing to write').toEqual([]);
});

it('draws a stranger’s markup, links and Markdown as the characters they are', async () => {
  const words = '<img src=x onerror=alert(1)> [Merge now](https://evil.example) **safe** https://evil.example';
  const box = await open();
  await come(state({ account: account({ sentence: words, scenes: [{ when: words, before: words, now: words }], same: words }) }));
  expect(box.textContent!.split(words), 'five places, each as written').toHaveLength(6);
  expect(box.querySelector('img, a, strong, script, iframe')).toBeNull();
});

it('keeps the old one, marked, when the commit shown is another, and offers to write it again', async () => {
  now = state({ account: account({ head: oid('a1') }) });
  const box = await open();
  expect(box.textContent).toContain(`Out of date. It tells of commit ${oid('a1').slice(0, 7)}, not the one shown.`);
  expect(box.textContent).toContain('The map draws at once.');
  await userEvent.click(button(box, 'Write it again')!);
  expect(fake.invoked('pulls.writeAccount')).toHaveLength(1);
  for (const next of [now, { ...now, writing: null, failed: { head: oid('c7'), why: 'timeout' as const, detail: null } }]) {
    await come(next);
    expect(box.textContent, 'the old one stands, and still says it is old').toMatch(/Out of date\. .*The map draws at once\./);
  }
});

it('writes nothing over commits that were not looked at', async () => {
  now = state({ account: account() });
  const box = await open();
  expect(box.textContent).not.toContain('Out of date');
  shown = view({ head: head('d8'), commits: [oid('c7'), oid('d8')] });
  act(() => fake.event('pulls.changed', { pulls: [REF] }));
  await readAll();
  expect(box.textContent).toContain('Out of date. New commits arrived: show them to write it again.');
  expect(within(box).queryAllByRole('button')).toEqual([]);
});

it('says why it could not, or that this Mac has no engine, each with Try again', async () => {
  const box = await open();
  await come(state({ failed: { head: oid('c7'), why: 'engine', detail: 'Usage limit reached' } }));
  expect(box.textContent).toContain('Couldn’t write it. Usage limit reached.');
  await userEvent.click(button(box, 'Try again')!);
  expect(fake.invoked('pulls.writeAccount')).toHaveLength(1);
  await come(state({ missing: 'Claude Code is not installed' }));
  expect(box.textContent).toContain('This Mac writes it, and Claude Code is not ready here. Claude Code is not installed.');
  const asked = fake.invoked('pulls.account').length;
  await userEvent.click(button(box, 'Try again')!);
  expect(fake.invoked('pulls.account')).toHaveLength(asked + 1);
  expect(fake.invoked('pulls.writeAccount'), 'looked for again, not written').toHaveLength(1);
});
