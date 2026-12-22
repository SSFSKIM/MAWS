// The field under a project's list (start.ts, NewSessionField.tsx): what it starts, where the person is left, and that no
// way a start can end loses the words.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { project } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { registerSessionCreator } from '../keymap/actions-runtime';
import { useSetup } from '../sessions/store';
import { useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { ID, intent, putIntent, resetSetupStore, resources, trustState } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { CHATS, selectFiling, type GroupKey } from '../triage/places';
import { useTriage } from '../triage/store';
import { NewSessionField } from './NewSessionField';
import { clearStartWords } from './start';

const ORCHARD = at('orchard' as ProjectId);
const CHAT = at(ID);
let fake: ReturnType<typeof fakeClient>;
let made: (ProjectId | null)[];
let answer: () => AppSessionId | null;
let off: () => void;

beforeEach(() => {
  resetShellStores();
  resetSetupStore();
  clearStartWords();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  made = [];
  answer = () => {
    putIntent(intent({ appSessionId: CHAT, projectId: ORCHARD }));
    return CHAT;
  };
  off = registerSessionCreator((of) => {
    made.push(of);
    return Promise.resolve(answer());
  });
  act(() => useSessions.setState({ loaded: true, projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/Users/me/code/orchard' })]]) }));
});
afterEach(() => {
  cleanup();
  off();
  delete (window as { maws?: PreloadBridge }).maws;
});

const orchard = () => selectFiling(useSessions.getState(), useTriage.getState().gone).index.keyOf(useSessions.getState().projects.get(ORCHARD)!) as GroupKey;
const field = (name = 'Start a session in orchard') => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
const type = async (words: string, group: GroupKey = orchard(), name?: string) => {
  act(() => useLayout.getState().openDestination({ kind: 'projects', project: group }));
  render(<NewSessionField project={group} />);
  await userEvent.type(field(name), words);
};
const onList = () => useLayout.getState().destination?.kind === 'projects';
const tabs = () => useLayout.getState().main.panes.flatMap((pane) => pane.tabs).length;
const words = () => useComposerStore.getState().prefills.get(CHAT)?.text;
const starting = () => fake.reply('session.start', { status: 'starting', appSessionId: ID });

it('Enter starts the session in the project and leaves the person on the list', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.invoked('session.start')).toHaveLength(1));
  expect(made).toEqual([ORCHARD]);
  expect(fake.invoked('session.start')[0]).toMatchObject({ appSessionId: ID, message: { content: 'Fix the header', display: 'Fix the header' }, options: {} });
  await act(starting);
  expect(field().value).toBe('');
  expect([onList(), tabs(), words()]).toEqual([true, 0, undefined]);
});

it('starts a chat with no project from the list of those', async () => {
  await type('What is a monad?', CHATS, 'Start a chat with no project');
  await userEvent.click(screen.getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(made).toEqual([null]));
  await waitFor(() => expect(fake.invoked('session.start')).toHaveLength(1));
});

it('two Enters start one session', async () => {
  await type('Fix the header{Enter}{Enter}');
  await waitFor(() => expect(fake.invoked('session.start')).toHaveLength(1));
  expect(made).toHaveLength(1);
});

it('a start that needs trust opens the chat, whose card holds the words', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.pending('session.start')).toBe(1));
  await act(() => fake.reply('session.start', { status: 'needs_trust', appSessionId: ID, trust: trustState() }));
  await waitFor(() => expect([onList(), tabs()]).toEqual([false, 1]));
  expect(useSetup.getState().cards.get(CHAT)?.message).toMatchObject({ content: 'Fix the header' });
});

it('a refused start opens the chat with the words in its composer, and says why', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.pending('session.start')).toBe(1));
  await act(() => fake.reply('session.start', { status: 'missing_directory', appSessionId: ID, directory: '/Users/me/code/orchard' }));
  await waitFor(() => expect([onList(), tabs(), words()]).toEqual([false, 1, 'Fix the header']));
  expect(useNotices.getState().notices.map(({ text }) => text).join()).toContain('/Users/me/code/orchard');
});

it('a start that fails after it was taken brings its chat, in its own space, and leaves the person where they are by then', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.pending('session.start')).toBe(1));
  await act(starting);
  act(() => useLayout.getState().openSession(at('elsewhere' as AppSessionId))); // left the list meanwhile
  act(() => useSetup.getState().applySetup({ appSessionId: CHAT, phase: 'failed', detail: null, outcome: { kind: 'error', message: 'The engine did not start', resources: resources() } }));
  expect(useLayout.getState().shown).toBe(at('elsewhere'));
  expect(useLayout.getState().spaces.has(CHAT)).toBe(true);
});

it('keeps the words in the field when no session can be made', async () => {
  answer = () => null;
  await type('Fix the header{Enter}');
  await waitFor(() => expect(useNotices.getState().notices.at(-1)?.text).toBe('The session was not started'));
  expect([field().value, onList()]).toEqual(['Fix the header', true]);
});

it('takes the words to the full composer, and starts nothing', async () => {
  await type('Fix the header');
  await userEvent.click(screen.getByRole('button', { name: 'Open in the full composer' }));
  await waitFor(() => expect([onList(), tabs(), words()]).toEqual([false, 1, 'Fix the header']));
  expect(fake.invoked('session.start')).toEqual([]);
});

it('leaves a command to the composer, which alone can answer it', async () => {
  await type('/model{Enter}');
  await waitFor(() => expect(words()).toBe('/model'));
  expect(fake.invoked('session.start')).toEqual([]);
});

it('keeps what was typed when the person looks at another page and comes back', async () => {
  await type('Half a thought');
  cleanup();
  render(<NewSessionField project={orchard()} />);
  expect(field().value).toBe('Half a thought');
});

it('a start that needs an answer waits beside another project’s list or the grid, if the person went there', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.pending('session.start')).toBe(1));
  act(() => useLayout.getState().openDestination({ kind: 'projects', project: 'another' }));
  await act(() => fake.reply('session.start', { status: 'needs_trust', appSessionId: ID, trust: trustState() }));
  await waitFor(() => expect(useLayout.getState().spaces.has(CHAT), 'its chat has its space, not shown').toBe(true));
  expect(useLayout.getState().destination).toEqual({ kind: 'projects', project: 'another' });
});

it('a start that is refused leaves the person on the grid they went to', async () => {
  await type('Fix the header{Enter}');
  await waitFor(() => expect(fake.pending('session.start')).toBe(1));
  act(() => useLayout.getState().openDestination({ kind: 'projects' }));
  await act(() => fake.reply('session.start', { status: 'missing_directory', appSessionId: ID, directory: '/Users/me/code/orchard' }));
  await waitFor(() => expect([useLayout.getState().spaces.has(CHAT), words()]).toEqual([true, 'Fix the header']));
  expect(useLayout.getState().destination).toEqual({ kind: 'projects' });
});

it('two projects’ words taken to the composer while neither chat is made yet go to a chat each', async () => {
  const HARBOUR = at('harbour' as ProjectId);
  const OTHER = at('22222222-2222-4222-8222-222222222222' as AppSessionId);
  act(() => useSessions.setState((s) => ({ projects: new Map(s.projects).set(HARBOUR, project(HARBOUR, 1, { name: 'harbour', directory: '/Users/me/code/harbour' })) })));
  const harbour = selectFiling(useSessions.getState(), useTriage.getState().gone).index.keyOf(useSessions.getState().projects.get(HARBOUR)!) as GroupKey;
  const waiting: ((id: AppSessionId) => void)[] = [];
  off();
  off = registerSessionCreator((of) => {
    made.push(of);
    return new Promise((resolve) => waiting.push(resolve));
  });
  const take = async (text: string, group: GroupKey, name: string) => {
    await type(text, group, name);
    await userEvent.click(screen.getByRole('button', { name: 'Open in the full composer' }));
    cleanup();
  };
  await take('Fix the header', orchard(), 'Start a session in orchard');
  await take('Load the tiles', harbour, 'Start a session in harbour');
  expect(made).toEqual([ORCHARD, HARBOUR]);
  act(() => {
    waiting[1]!(OTHER);
    waiting[0]!(CHAT);
  });
  await waitFor(() => expect(words()).toBe('Fix the header'));
  expect(useComposerStore.getState().prefills.get(OTHER)?.text).toBe('Load the tiles');
});
