// The two store hosts over the store layer, through the site's Worker on workerd (docs/doperpowers/plans/2026-12-04-
// fleet-view-fv1-fleet-web.md, M7a; the hosted store's H7, Z7's two tables). The page's own modules run here against
// the real hub behind the real site's Worker, in a browser this suite plays (support/browser.ts), with H1's scripted
// machine, as test/session.test.ts runs them: a press through the board's host, followed in its part's presses by this
// page and by another of the member's; one whose arrival is not known, sent again as the same bytes; an upload taken
// before the press that names it; a refusal in the hub's words; a cancel; a file's bytes at the route the host gives;
// and a Send of the sheet's host, bound to what the sheet drew of the machine's record.
import { createHash } from 'node:crypto';
import { type Hex64 } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import { questionBody, sheetOfRecord } from '@shared/sheet/store';
import type { BoardActLine } from '@shared/task-board/model';
import { pinModel } from '../../../src/renderer/src/sheet/test-support/pin';
import { startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, wholeRecord } from '../../desk-hub/test/support/store-machine';
import { StoreMember } from '../../desk-hub/test/support/store-member';
import { FleetController, type FleetView } from '../src/fleet';
import { boardPresses } from '@shared/store-client/hosts/board';
import { sheetPresses, storeBoardHost, storeSheetHost } from '../src/places/hosts/surface';
import { memoryDeviceStore } from '../src/session/device';
import { memorySessionStore } from '../src/session/sign-in';
import { StoreClient } from '@shared/store-client/client';
import { pressing, type Pressing } from '@shared/store-client/press';
import { SuiteBrowser } from './support/browser';
import { fleetSiblings, SITE_HOST, SITE_ORIGIN } from './support/site';

let hub: LocalHub;
let owner: StoreMember;
let machine: StoreMachine;
const pages: FleetController[] = [];

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 120 }, (_, i) => i)]);
const sha = (bytes: Uint8Array): Hex64 => createHash('sha256').update(bytes).digest('hex');

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE_HOST] }, siblings: fleetSiblings(inject('fleetScripts')) });
  const org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  machine = await StoreMachine.listed(org, 'hosts-mini');
  await machine.ready();
  const picture = { sha256: sha(PNG), size: PNG.byteLength, type: 'image/png' };
  await machine.sync('task', [wholeRecord('task', 't1', { v: 1, task: { id: 't1' }, wakesMaws: false }, { bytes: [picture] })], new Map([[picture.sha256, PNG]]));
  await machine.sync('question', [wholeRecord('question', SHEET.session, questionBody(SHEET, SHEET.session, Object.fromEntries(SHEET.open.map((q) => [q.id, 'a'.repeat(64)]))))]);
});

/** A sheet with an open question, as the machine stores it. */
const SHEET = pinModel('answer-applied', 'before')!;
afterEach(() => {
  for (const page of pages.splice(0)) page.stop();
});
afterAll(async () => {
  machine?.close();
  await hub?.close();
});

/** A page of the owner's in its own browser, signed in, its copy holding the machine's tasks. */
async function signedIn(browser = new SuiteBrowser(hub, owner.email)) {
  const controller = new FleetController({
    transport: browser.transport,
    sessions: memorySessionStore(),
    devices: memoryDeviceStore(),
    createPasskey: () => Promise.reject(new Error('this suite pairs nothing')),
    certifyWith: () => (certificate) => owner.certify(certificate),
    origin: SITE_ORIGIN,
    rpId: SITE_HOST,
    reload: () => {},
    log: () => {},
  });
  pages.push(controller);
  await controller.start();
  await controller.signIn();
  const view = controller.view();
  if (view.at !== 'signed-in') throw new Error(`not signed in: ${JSON.stringify(view)}`);
  await until(() => view.copy.records(machine.ref, 'task').length, 'the machine’s tasks');
  return { browser, view: view as Extract<FleetView, { at: 'signed-in' }> };
}

const hostOf = (view: Extract<FleetView, { at: 'signed-in' }>, acts: Pressing = view.acts) =>
  storeBoardHost({ machine: machine.ref, copy: view.copy, acts, frames: { frame: async () => ({ ok: false }), open: () => {} }, log: () => {} });

const done = (text = ''): BoardActLine => ({ v: 1, key: crypto.randomUUID(), act: 'done', task: 't1', revision: 1, text, wake: null });

async function until<T>(read: () => T | undefined | false | null | 0, what: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('the board’s host over the store', () => {
  it('records a Done, holds it in its part’s presses with its line from the moment it settled, and another page of the member reads it with its line', async () => {
    const { view } = await signedIn();
    const host = hostOf(view);
    const line = done('shipped');
    const pressed = await host.press(line);
    if (pressed.sent !== 'recorded') throw new Error(JSON.stringify(pressed));
    expect(boardPresses(view.copy, machine.ref).find((p) => p.key === pressed.press)).toMatchObject({ record: 't1', lines: [line], standing: { state: 'waiting' } });
    // Another device's page of the same member: the press is open, so its lines come with a read by its key (#1090).
    const other = await signedIn();
    await other.view.copy.refresh();
    expect(boardPresses(other.view.copy, machine.ref).find((p) => p.key === pressed.press)).toMatchObject({ record: 't1', lines: [line], standing: { state: 'waiting' } });
    expect(other.browser.asked.some((a) => a.path.endsWith(`/presses/${pressed.press}?lines=1`))).toBe(true);
  });

  it('answers a press whose arrival is not known as unknown, with no time; `again` sends the same bytes, which the hub takes once', async () => {
    const { browser, view } = await signedIn();
    let clock = Date.now();
    const acts = pressing({ client: new StoreClient(browser.transport), session: view.session, copy: view.copy, now: () => clock, wait: async (ms) => void (clock += ms) });
    const host = hostOf(view, acts);
    const sent: string[] = [];
    browser.unreachable = (asked) => asked.method === 'POST' && asked.path.endsWith('/presses') && sent.push(asked.path) > 0;
    const pressed = await host.press(done());
    if (pressed.sent !== 'unknown') throw new Error(JSON.stringify(pressed));
    expect(boardPresses(view.copy, machine.ref).find((p) => p.key === pressed.press)).toMatchObject({ recorded: null, standing: { state: 'unknown' } });
    browser.unreachable = null;
    host.again(pressed.press);
    await until(() => boardPresses(view.copy, machine.ref).find((p) => p.key === pressed.press)?.standing.state === 'waiting', 'the press taken');
    const handed = (await machine.presses()).body.presses as Array<{ press: { key: string } }>;
    expect(handed.filter((h) => h.press.key === pressed.press)).toHaveLength(1);
  });

  it('stages a picture by uploading it before the press that names it; a press naming bytes never uploaded is not sent, in the hub’s words', async () => {
    const { view } = await signedIn();
    const host = hostOf(view);
    const staged = await host.stage!(new Blob([PNG]));
    expect(staged).toEqual({ ok: true, file: { id: sha(PNG), kind: 'image/png', bytes: PNG.byteLength } });
    const comment = (id: string): BoardActLine => ({ v: 1, key: crypto.randomUUID(), act: 'comment', task: 't1', text: '', wake: null, files: [{ id, name: 'shot.png' }] });
    expect(await host.press(comment(sha(PNG)))).toMatchObject({ sent: 'recorded' });
    const refused = await host.press(comment('b'.repeat(64)));
    expect(refused).toMatchObject({ sent: 'no' });
    expect(refused.sent === 'no' && refused.message).toMatch(/\S/);
  });

  it('cancels a waiting press: its part shows it cancelled', async () => {
    const { view } = await signedIn();
    const host = hostOf(view);
    const pressed = await host.press(done());
    if (pressed.sent !== 'recorded') throw new Error(JSON.stringify(pressed));
    host.cancel(pressed.press);
    await until(() => {
      const standing = boardPresses(view.copy, machine.ref).find((p) => p.key === pressed.press)?.standing;
      return standing?.state === 'answered' && 'end' in standing && standing.end === 'cancelled';
    }, 'the cancel');
  });

  it('gives a task’s file at the store’s route for the record that names it, which serves the bytes the machine stored', async () => {
    const { browser, view } = await signedIn();
    const host = hostOf(view);
    const load = await host.file!(sha(PNG), 'image/png', new AbortController().signal);
    if (!load.ok) throw new Error(JSON.stringify(load));
    const response = await browser.transport.fetch(load.url, {});
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    expect(await new StoreClient(browser.transport).fileBytes(machine.ref, sha(PNG), { kind: 'task', record: 't1' })).toEqual(PNG);
  });
});

describe('the sheet’s host over the store', () => {
  it('sends an answer as one press of the record the sheet drew, every bound read from what was drawn, which the machine is handed as signed', async () => {
    const { browser, view } = await signedIn();
    await until(() => view.copy.records(machine.ref, 'question').length, 'the machine’s sheet');
    const drawn = sheetOfRecord(view.copy.records(machine.ref, 'question')[0]!, []);
    if (drawn?.is !== 'sheet') throw new Error(JSON.stringify(drawn));
    const question = drawn.model.open[0]!;
    const host = storeSheetHost({ machine: machine.ref, copy: view.copy, acts: view.acts, client: new StoreClient(browser.transport), frames: { frame: async () => ({ ok: false }) }, log: () => {} });
    const picks = [question.options[0]!.label];
    const answer: SheetLine = { v: 1, key: `desk-${crypto.randomUUID()}`, kind: 'answer', id: question.id, revision: question.revision, picks, text: 'Not before the backup finishes.', by: 'desk' };
    const pressed = await host.press(drawn.session, [answer], drawn.shown);
    if (pressed.sent !== 'recorded') throw new Error(JSON.stringify(pressed));
    expect(sheetPresses(view.copy, machine.ref).find((p) => p.key === pressed.press)).toMatchObject({ record: drawn.session, standing: { state: 'waiting' } });
    const handed = (await machine.presses()).body.presses as Array<{ press: { key: string; record: string; bound: unknown; lines: Array<Record<string, unknown>> } }>;
    const mine = handed.find((h) => h.press.key === pressed.press)!.press;
    expect(mine).toMatchObject({ record: drawn.session, bound: { keeper: drawn.shown.keeper, keeperGen: drawn.shown.keeperGen } });
    expect(mine.lines).toEqual([{ v: 1, key: answer.key, kind: 'answer', id: question.id, revision: question.revision, picks, text: 'Not before the backup finishes.', bound: { id: question.id, revision: question.revision, digest: 'a'.repeat(64) } }]);
  });
});
