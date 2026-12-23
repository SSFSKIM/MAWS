// The chooser's sheet for a session on another machine (UX wave U6f,
// docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §E "The chooser's layout"; Card 1 as the
// owner answered it): a private folder's question, and what the sheet does when the owners' offer or the link goes while it
// is open. Over the real model, whose listings and choices the test answers by hand. Invented names and paths.
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult } from '@shared/ipc/schema';
import type { OutsideEntry } from '@shared/ipc/schema/files';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../../../test/support/machine';
import { resetRemoteLaneBStore } from '../../../lane-b/remote-session';
import { deferred } from '../../../test-support/code';
import { leaveRl2, overRl2, rosterSays } from '../../../test-support/code-disk';
import { forgetOpenedThere } from './elsewhere';
import { RemoteChooser } from './RemoteChooser';
import { createRemoteChooser, forgetStarts, type ChooseInput, type ListInput } from './remote-chooser';

const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const HOME = '/home/someone';
type Listing = CommandResult<'files.listOutside'>;
type Choice = CommandResult<'files.chooseOutside'>;
const entry = (path: string, kind: OutsideEntry['kind'] = 'file', isPrivate = false): OutsideEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind, protected: isPrivate });
const listed = (path: string, entries: OutsideEntry[]): Listing => ({ ok: true, value: { status: 'listed', path, parent: path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/', home: HOME, entries, cursor: null } });
const AT_HOME = [entry(`${HOME}/Documents`, 'dir', true), entry(`${HOME}/garden-club`, 'dir'), entry(`${HOME}/roadmap.md`)];

let lists: { input: ListInput; answer(result: Listing): Promise<void> }[];
let chooses: { input: ChooseInput; answer(result: Choice): Promise<void> }[];
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

function open() {
  lists = [];
  chooses = [];
  const chooser = createRemoteChooser(R, {
    list(input) {
      const gate = deferred<Listing>();
      lists.push({ input, answer: (result) => (gate.resolve(result), settle()) });
      return gate.promise;
    },
    choose(input) {
      const gate = deferred<Choice>();
      chooses.push({ input, answer: (result) => (gate.resolve(result), settle()) });
      return gate.promise;
    },
    machine: () => 'studio',
    startAt: null,
  });
  render(<RemoteChooser appSessionId={R} chooser={chooser} onClose={() => {}} onChosen={() => {}} />);
}

const sheet = () => document.querySelector<HTMLElement>('[data-remote-chooser]')!;
const list = () => sheet().querySelector<HTMLElement>('[data-chooser-list]');
const rows = () => [...(list()?.querySelectorAll<HTMLElement>('[data-entry]') ?? [])];
const row = (name: string) => rows().find((element) => element.getAttribute('title') === name)!;
const field = () => sheet().querySelector<HTMLInputElement>('[data-chooser-path]')!;
const button = (name: string) => within(sheet()).getByRole('button', { name });

beforeEach(() => {
  resetRemoteLaneBStore();
  overRl2(R);
  forgetOpenedThere();
  forgetStarts();
});
afterEach(() => {
  cleanup();
  leaveRl2();
});

describe('the chooser’s sheet', () => {
  it('a private folder’s question takes the place of the list and the footer, with Back and Open', async () => {
    open();
    await lists[0].answer(listed(HOME, AT_HOME));
    fireEvent.click(row('Documents'));
    await settle();
    expect(list()).toBeNull();
    expect(sheet().textContent).toContain('Open Documents on studio? macOS protects this folder, and opening it may show a privacy prompt on studio’s own screen.');
    expect(sheet().textContent).not.toContain('Files on studio, read as');
    expect(within(sheet()).getAllByRole('button', { name: 'Open' })).toHaveLength(1);
    fireEvent.click(button('Back'));
    await settle();
    expect(list()).not.toBeNull();
    fireEvent.click(row('Documents'));
    await settle();
    fireEvent.click(button('Open'));
    expect(lists[1].input).toEqual({ appSessionId: R, path: `${HOME}/Documents`, open: true });
  });

  // Fix wave (review finding 2): the outside acts are the owners'; a sheet left open when that stops sends nothing more
  it('the ownership withdrawn while the sheet is open: the list’s place says so, and nothing is asked after; an owner’s sheet asks (the control)', async () => {
    open();
    await lists[0].answer(listed(`${HOME}/garden-club`, [entry(`${HOME}/garden-club/sub`, 'dir')]));
    fireEvent.click(row('sub'));
    expect(lists).toHaveLength(2); // the control: an owner's click asks
    await lists[1].answer(listed(`${HOME}/garden-club/sub`, []));
    act(() => rosterSays(R, { owner: false }));
    expect(list()!.textContent).toContain('Only studio’s owners can open a file there.');
    fireEvent.click(within(list()!).getByRole('button', { name: 'Try again' }));
    fireEvent.click(list()!.querySelector('[data-up]')!);
    fireEvent.change(field(), { target: { value: '/srv/shared' } });
    fireEvent.submit(field().closest('form')!);
    await settle();
    expect(lists).toHaveLength(2);
    expect(chooses).toHaveLength(0);
  });

  it('C5: the link dropping while a folder is shown asks that folder again, and the list’s place says the machine is not reachable, the path standing', async () => {
    open();
    await lists[0].answer(listed(`${HOME}/garden-club`, [entry(`${HOME}/garden-club/a.txt`)]));
    act(() => rosterSays(R, { state: 'down', generation: 1, since: new Date(Date.now() - 120_000).toISOString(), capabilities: undefined }));
    expect(lists[1].input).toEqual({ appSessionId: R, path: `${HOME}/garden-club` });
    await lists[1].answer({ ok: false, error: { code: 'host_unavailable', message: 'files.listOutside: machine studio is not reachable' } });
    expect(list()!.textContent).toContain('studio is not reachable.');
    expect(field().value).toBe('~/garden-club');
  });
});
