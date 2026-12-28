// The Messages part over the window's own stores and a client the test answers: members of teams behind their line, and what
// "Mark all read" marks.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { FiledMessage, MessagesMark, MessagesWithin } from '@shared/messages/model';
import { bareOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { digest, project, record } from '../../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { connectInboxMessages } from '../../inbox/messages-store';
import { connectInboxWaiting } from '../../inbox/waiting';
import { useSessions } from '../../stores/sessions';
import { preloadOf } from '../../test-support/preload-of';
import { resetShellStores } from '../../test-support/shell-stores';
import { useTriage } from '../../triage/store';
import { FleetPage } from '../FleetPage';
import { useFleetLeft } from '../left';
import { useFleet } from '../store';

vi.mock('../../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div>{markdown}</div> }));

const [LEAD, MEMBER] = [at('lead' as AppSessionId), at('member' as AppSessionId)];
const ORCHARD = at('p-orchard' as ProjectId);
const when = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
let told: { id: number; app: AppSessionId; unread: boolean; text: string; minutes: number }[];
let marks: MessagesMark[];
let fake: FakeClient;
let offs: (() => void)[];

const isIn = (within_: MessagesWithin | undefined, app: string) => within_ === undefined || within_.sessions.includes(bareOf(app)) === within_.listed;
const message = ({ id, app, unread, text, minutes }: (typeof told)[number]): FiledMessage => ({ id: String(id), project: 'sm-orchard', kind: 'message', session: { id: `eng-${id}`, app: bareOf(app), title: bareOf(app) }, at: when(minutes), text, choices: [], unread, answer: null, open: null });
const overview = () => {
  const unread = told.filter((one) => one.unread);
  const by = [LEAD, MEMBER].flatMap((app) => {
    const n = unread.filter((one) => one.app === app).length;
    return n === 0 ? [] : [{ app: bareOf(app), project: 'sm-orchard', unread: n, through: when(0) }];
  });
  return { projects: [{ id: 'sm-orchard', name: 'orchard', folder: null, unread: unread.length, lastAt: when(1), stamp: JSON.stringify(told) }], sessions: by };
};
const team = (lead: boolean) =>
  act(() => useFleet.setState({ known: true, sessions: new Map([LEAD, MEMBER].map((session) => [session, { session, spawner: lead && session === MEMBER ? LEAD : null, former: [], channels: [], joins: 'yes', words: null } as never])) }));
const drawn = () => [...document.querySelectorAll('[data-message]')].map((line) => Number(line.getAttribute('data-message')));
const settle = (ms = 50) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

beforeEach(async () => {
  resetShellStores();
  useFleetLeft.setState(useFleetLeft.getInitialState(), true);
  useFleetLeft.setState({ part: 'messages' });
  useSessions.setState({
    loaded: true,
    projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/code/orchard', org: { key: 'remote:example.org/orchard' as OrgKey, name: 'orchard', source: 'remote', smnsId: 'sm-orchard' } })]]),
    records: new Map([LEAD, MEMBER].map((id) => [id, record(id, { projectId: ORCHARD })])),
    digests: new Map([LEAD, MEMBER].map((id) => [id, digest(id, { lastTurnEndedAt: when(5) })])),
  });
  told = [
    { id: 1, app: LEAD, unread: false, text: 'An old word.', minutes: 90 },
    { id: 2, app: LEAD, unread: true, text: 'The crop is in.', minutes: 60 },
    { id: 3, app: MEMBER, unread: true, text: 'Row one is done.', minutes: 10 },
    { id: 4, app: MEMBER, unread: true, text: 'Row two is done.', minutes: 5 },
  ];
  marks = [];
  fake = fakeClient({
    'messages.overview': overview,
    'messages.list': ({ of, within: part }: { of: string; within?: MessagesWithin }) => ({ messages: told.filter((one) => one.unread === (of === 'unread') && isIn(part, one.app)).sort((a, b) => b.id - a.id).map(message), more: false }),
    'messages.read': (mark: MessagesMark) => {
      marks.push(mark);
      if ('projects' in mark) for (const one of told) if (isIn(mark.within, one.app)) one.unread = false;
      return overview();
    },
  });
  window.maws = preloadOf(fake);
  offs = [connectInboxWaiting(TEST_MACHINE), connectInboxMessages(fake.client, () => true)];
  team(true);
  render(<FleetPage task={null} />);
  await settle();
});
afterEach(() => {
  cleanup();
  for (const off of offs) off();
});

const inside = () => screen.queryByRole('button', { name: /inside teams/ });
const readAll = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Mark all read' });
const unread = () => [...document.querySelectorAll('[data-messages-unread]')].map((pill) => pill.textContent);

it('has the lead’s before the members’ line, counts what it shows, and marks no more than that', async () => {
  expect(drawn()).toEqual([2, 1]);
  expect(inside()!.textContent).toBe('2 more from inside teams');
  expect(unread(), 'all, and the project').toEqual(['1', '1']);
  fireEvent.click(readAll());
  await settle();
  expect(marks).toMatchObject([{ within: { sessions: ['member'], listed: false } }]);
  expect(readAll().disabled).toBe(true);
  fireEvent.click(inside()!);
  await settle();
  expect(drawn(), 'in its place, over the read').toEqual([2, 4, 3, 1]);
  fireEvent.click(readAll());
  await settle();
  expect(marks[1]).not.toHaveProperty('within');
  expect(told.some((one) => one.unread)).toBe(false);
});

it('takes a member’s messages up as its team ends, but not from under a reply that is being written', async () => {
  fireEvent.click(within(document.querySelector<HTMLElement>('[data-message="2"]')!).getByRole('button', { name: 'Reply' }));
  expect(document.activeElement?.tagName).toBe('TEXTAREA');
  team(false);
  await settle(400);
  expect(inside()!.textContent).toBe('2 more from inside teams');
  act(() => (document.activeElement as HTMLElement).blur());
  await waitFor(() => expect(drawn()).toEqual([4, 3, 2, 1]));
  expect(inside()).toBeNull();
  expect(unread()).toEqual(['3', '3']);
});

it('lists a member the person put away among their own, as it counts it', async () => {
  act(() => useTriage.setState({ entries: new Map([[MEMBER, { state: 'snoozed', until: null, at: when(0), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true } as never]]) }));
  await waitFor(() => expect(drawn()).toEqual([4, 3, 2, 1]));
  expect(inside()).toBeNull();
  expect(unread()).toEqual(['3', '3']);
});

it('opens at the message it was opened for, a member’s too', async () => {
  const into = vi.fn();
  Element.prototype.scrollIntoView = into;
  act(() => useFleetLeft.setState({ message: '3' }));
  await waitFor(() => expect(into.mock.contexts[0]).toBe(document.querySelector('[data-message="3"]')));
});

it('says that the messages could not be read', async () => {
  for (const off of offs.splice(1)) off();
  act(() => void offs.push(connectInboxMessages({ ...fake.client, invoke: () => Promise.reject(new Error('no such command')) }, () => true)));
  await settle();
  expect(document.body.textContent).toContain('Messages could not be read');
});
