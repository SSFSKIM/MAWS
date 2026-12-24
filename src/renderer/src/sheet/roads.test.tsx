// One memory of a sheet drawn from two roads (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-h8-
// app.md, section 6, "A Send keeps its lines and their keys until it is settled"; acceptance 12 and 14): another Mac's
// link while it is awake, its copy at the hub while it is offline. The store's sheet is drawn as ./store-host.test.tsx
// draws one, over the fixture host; the link's over the door's fixture host. "studio" is a fixture machine.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SheetLine, SheetModel, SheetPutResult, SheetQuestion } from '@shared/sheet/model';
import { questionBody, sheetOfRecord } from '@shared/sheet/store';
import type { QuestionDraft } from '@shared/sheet/words';
import type { PartCopy, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import type { SheetSendResult } from './host';
import { EMPTY_MEMORY, type SheetMemory } from './memory';
import { SessionSheet } from './SessionSheet';
import { fixtureHost, queuedResult, type RecordingHost } from './test-support/fixture-host';
import { CLASH, CLASH_REVISED, NOTICES, sheetOf } from './test-support/questions';
import { storeSheetHost, type FixtureStoreSheetHost } from './test-support/store-host';

const W = SHEET_WORDS.store;
const STUDIO = { ref: 'studio-0000000000a1', name: 'studio' };
const COPY = (): PartCopy => ({ listed: new Date().toISOString(), heard: new Date().toISOString(), gone: false, on: true, readOnly: false, set: 4 });
const digestOf = (id: string, revision: number) => Array.from(`${id}@${revision}`, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0');
const readOf = (model: SheetModel) => {
  const body = questionBody(model, model.session, Object.fromEntries(model.open.map((question) => [question.id, digestOf(question.id, question.revision)])));
  return { envelope: { v: 1 as const, kind: 'question', id: body.session, whose: { of: 'session' as const, session: body.keeper, project: null, owners: [] }, lapses: null, bytes: [] }, body: body as unknown as Record<string, unknown> };
};

interface Scene {
  road: 'link' | 'store';
  link: SheetModel;
  copy: SheetModel;
  elsewhere?: ReadonlySet<string>;
}
const kept: { memory: SheetMemory } = { memory: EMPTY_MEMORY }; // as the surface last kept it
function Window({ scene, door, host, presses, memory: first }: { scene: Scene; door: RecordingHost; host: FixtureStoreSheetHost; presses: readonly StorePress<SheetLine>[]; memory: SheetMemory }) {
  const [memory, setMemory] = useState(first);
  useEffect(() => {
    kept.memory = memory;
  }, [memory]);
  const common = { memory, onMemory: setMemory, live: null, elsewhere: scene.elsewhere };
  if (scene.road === 'link') return <SessionSheet {...common} model={scene.link} host={door} carried={{ presses, mac: STUDIO.name }} />;
  const copied = sheetOfRecord(readOf(scene.copy), presses);
  if (copied?.is !== 'sheet') throw new Error('no sheet');
  return <SessionSheet {...common} model={copied.model} shown={copied.shown} settling={copied.settling} presses={presses} host={host} machine={STUDIO} copy={COPY()} />;
}

const pick = (question: SheetQuestion): QuestionDraft => ({ revision: question.revision, picks: [question.options[0]!.label], text: '', images: [] });
const drafted = (...questions: SheetQuestion[]): SheetMemory => ({ ...EMPTY_MEMORY, drafts: new Map(questions.map((question) => [question.id, pick(question)])) });

function mount(scene: Scene, options: { memory: SheetMemory; send?: (session: string, lines: SheetLine[]) => Promise<SheetSendResult>; host?: FixtureStoreSheetHost; tried?: true }) {
  let at = scene;
  let erased = false;
  const door = fixtureHost({ send: options.send });
  const host = options.host ?? storeSheetHost({ by: 'maws' });
  const surface = () => <Window scene={at} door={door} host={host} presses={erased ? [] : options.tried ? host.fixture.presses.map((press) => ({ ...press, tried: true as const })) : host.fixture.presses} memory={options.memory} />;
  const view = render(surface());
  const settle = async () => {
    await act(async () => {});
    await act(async () => view.rerender(surface()));
    await act(async () => {});
  };
  return {
    door,
    host,
    settle,
    forget: () => void (erased = true),
    async to(next: Partial<Scene>) {
      at = { ...at, ...next };
      await settle();
    },
    async press(root: HTMLElement, name: string | RegExp) {
      fireEvent.click(within(root).getByRole('button', { name }));
      await settle();
    },
  };
}
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const has = (root: HTMLElement, name: string | RegExp) => within(root).queryByRole('button', { name }) !== null;

const TWO = sheetOf([CLASH, NOTICES]);
const LOST = (): Promise<SheetPutResult> => Promise.resolve({ ok: false, why: 'failed', message: 'The link to studio dropped.' });
const UNSURE = (): Promise<SheetSendResult> => Promise.resolve({ ok: false, why: 'failed', message: 'studio took the request but hasn’t confirmed it', unsure: true });
const foot = () => document.querySelector<HTMLElement>('[data-sheet-foot]')!.textContent!;
const both: Scene = { road: 'link', link: TWO, copy: TWO };
const queuedOn = (model: SheetModel, line: SheetLine): SheetModel => ({
  ...model,
  open: model.open.map((question) => (question.id === line.id ? { ...question, queued: { key: line.key, kind: 'answer' as const, picks: line.picks ?? [], text: line.text ?? '', images: [], revision: line.revision!, by: line.by } } : question)),
  sent: [...model.sent, { key: line.key, state: 'queued', kind: 'answer', id: line.id! }],
});

beforeEach(() => {
  kept.memory = EMPTY_MEMORY;
});
afterEach(cleanup);

describe('a Send the link never confirmed, met by the store', () => {
  it('goes as one press of the same lines under the same keys, and is not offered twice', async () => {
    const at = mount(both, { memory: drafted(CLASH), send: LOST });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ road: 'store' });
    expect(screen.getByText(SHEET_WORDS.notSent)).toBeTruthy();
    await at.press(document.body, SHEET_WORDS.sendAgain);
    expect(at.host.pressed.map((entry) => entry.lines)).toEqual([at.door.sent[0]!.lines]);
    expect(kept.memory.sending).toBeNull();
    expect(within(cardOf('q4')).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(has(document.body, SHEET_WORDS.sendAgain)).toBe(false);
  });

  it('is let go, and not offered again, where the copy already shows its line in the record', async () => {
    const at = mount(both, { memory: drafted(CLASH), send: LOST });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ road: 'store', copy: queuedOn(TWO, at.door.sent[0]!.lines[0]!) });
    expect(kept.memory.sending).toBeNull();
    expect(kept.memory.drafts.has('q4')).toBe(false);
    expect(has(document.body, SHEET_WORDS.sendAgain)).toBe(false);
    expect(within(cardOf('q4')).getByRole('button', { name: SHEET_WORDS.takeBack })).toBeTruthy();
  });

  it('waits for the link where the copy holds another revision, leaving the sheet’s other question to answer', async () => {
    const host = { ...storeSheetHost({ by: 'maws' }), newKey: () => 'store-fixture-0001' }; // the two fixtures count alike
    const at = mount(both, { memory: drafted(CLASH), send: LOST, host });
    await at.press(document.body, 'Send 1 answer');
    const { lines } = at.door.sent[0]!;
    await at.to({ road: 'store', copy: sheetOf([CLASH_REVISED, NOTICES]) });
    expect(screen.getByText(W.againWaits('studio'))).toBeTruthy();
    expect(has(document.body, SHEET_WORDS.sendAgain)).toBe(false);
    await at.press(cardOf('q5'), 'Dismiss');
    expect(at.host.pressed.map((entry) => entry.lines.map((line) => line.id))).toEqual([['q5']]);
    await at.to({ road: 'link', link: TWO });
    expect(kept.memory.sending).toMatchObject({ state: 'failed', lines });
    await at.press(document.querySelector<HTMLElement>('[data-sheet-foot]')!, SHEET_WORDS.sendAgain); // the dismissal's card has its own
    expect(at.door.sent[1]!.lines).toEqual(lines);
  });

  it('stays held with its keys where the hub does not take it, since the first try may have arrived', async () => {
    let refuse = true;
    const host = storeSheetHost({ by: 'maws', outcome: () => (refuse ? { refused: 'The hub is full.' } : { key: 'press-second' }) });
    const at = mount(both, { memory: drafted(CLASH), send: LOST, host });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ road: 'store' });
    await at.press(document.body, SHEET_WORDS.sendAgain);
    expect(kept.memory.sending).toMatchObject({ state: 'failed', note: 'The hub is full.' });
    refuse = false;
    await at.press(document.body, SHEET_WORDS.sendAgain);
    const keys = host.pressed.map((entry) => entry.lines[0]!.key);
    expect(keys).toEqual([at.door.sent[0]!.lines[0]!.key, at.door.sent[0]!.lines[0]!.key]);
    expect(kept.memory.sending).toBeNull();
  });

  it('taken back, also withdraws the first try: a take back of the key tried over the link, and the words return', async () => {
    const at = mount(both, { memory: drafted(CLASH), send: LOST });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ road: 'store' });
    await at.press(document.body, SHEET_WORDS.sendAgain);
    await at.press(cardOf('q4'), SHEET_WORDS.takeBack);
    await at.settle();
    const first = at.door.sent[0]!.lines[0]!;
    expect(at.host.fixture.cancelled).toEqual([at.host.fixture.presses[0]!.key]);
    expect(at.host.pressed[1]!.lines.map(({ kind, target }) => ({ kind, target }))).toEqual([{ kind: 'retract', target: first.key }]);
    expect(kept.memory.drafts.get('q4')).toEqual(pick(CLASH));
    expect(within(document.body).getByRole('button', { name: 'Send 1 answer' })).toHaveProperty('disabled', false);
  });

  it('taken back in a window that made none of it, also withdraws the first try, by what was kept with the press', async () => {
    const at = mount(both, { memory: drafted(CLASH), send: LOST });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ road: 'store' });
    await at.press(document.body, SHEET_WORDS.sendAgain);
    expect(at.host.pressed[0]).toMatchObject({ tried: true });
    const first = at.door.sent[0]!.lines[0]!;
    cleanup();
    const host = storeSheetHost({ by: 'maws' });
    host.fixture.summary({ key: 'press-kept', kind: 'question', record: TWO.session, recorded: new Date().toISOString(), state: 'waiting', parts: 0 }, at.host.pressed[0]!.lines);
    const other = mount({ ...both, road: 'store' }, { memory: EMPTY_MEMORY, host, tried: true }); // as main tells of its kept act
    await other.press(cardOf('q4'), SHEET_WORDS.takeBack);
    expect(host.pressed.map((entry) => entry.lines.map(({ kind, target }) => ({ kind, target })))).toEqual([[{ kind: 'retract', target: first.key }]]);
  });

  it('a Send begun by the store and taken back sends no second press', async () => {
    const at = mount({ ...both, road: 'store' }, { memory: drafted(CLASH) });
    await at.press(document.body, 'Send 1 answer');
    await at.press(cardOf('q4'), SHEET_WORDS.takeBack);
    expect(at.host.fixture.cancelled).toHaveLength(1);
    expect(at.host.pressed).toHaveLength(1);
    expect(kept.memory.drafts.get('q4')).toEqual(pick(CLASH));
  });
});

describe('a Send its Mac may have taken', () => {
  const said = 'studio took the request but hasn’t confirmed it.';

  it('is said in one sentence and never as not sent, on either road; and stays so where the next try fails too', async () => {
    let answer = UNSURE;
    const at = mount(both, { memory: drafted(CLASH), send: () => answer() });
    await at.press(document.body, 'Send 1 answer');
    expect(foot()).toBe(`${said} Sending again is safe.${SHEET_WORDS.sendAgain}`);
    await at.to({ road: 'store' });
    expect(foot()).toBe(`${said} Sending again is safe.${SHEET_WORDS.sendAgain}`);
    await at.to({ copy: sheetOf([CLASH_REVISED, NOTICES]) }); // the copy cannot carry it as it was answered
    expect(document.querySelector('[data-sheet-parked]')!.textContent).toBe(`${said}Send again once studio is back.`);
    await at.to({ road: 'link' });
    answer = LOST;
    await at.press(document.body, SHEET_WORDS.sendAgain);
    expect(foot()).toBe(`The link to studio dropped. Sending again is safe.${SHEET_WORDS.sendAgain}`);
    expect(screen.queryByText(SHEET_WORDS.notSent)).toBeNull();
  });

  it.each([['whose end is not known', UNSURE], ['that failed', LOST]])('and one %s is let go once the link shows its answer queued: the card alone says how it stands', async (_what, send) => {
    const at = mount(both, { memory: drafted(CLASH), send });
    await at.press(document.body, 'Send 1 answer');
    await at.to({ link: queuedOn(TWO, at.door.sent[0]!.lines[0]!) });
    expect(kept.memory.sending).toBeNull();
    expect(kept.memory.drafts.has('q4')).toBe(false);
    expect(screen.queryByText(SHEET_WORDS.notSent)).toBeNull();
    expect(has(document.body, SHEET_WORDS.sendAgain)).toBe(false);
    expect(within(cardOf('q4')).getByText(SHEET_WORDS.queued)).toBeTruthy();
  });
});

describe('a Send begun by the store, once the sheet is the link’s again', () => {
  const sent = async () => {
    const at = mount({ ...both, road: 'store' }, { memory: drafted(CLASH), send: (_session, lines) => Promise.resolve(queuedResult(lines)) });
    await at.press(document.body, 'Send 1 answer');
    return { at, press: at.host.fixture.presses[0]! };
  };

  it('taken back at the hub: its words are in their field', async () => {
    const { at, press } = await sent();
    at.host.cancel(press.key);
    await at.to({ road: 'link' });
    await at.settle();
    expect(kept.memory.drafts.get('q4')).toEqual(pick(CLASH));
    expect(kept.memory.acts).toEqual([]);
    expect(has(document.body, 'Send 1 answer')).toBe(true);
  });

  it('handed and held by the Mac: the card says so, and Send again goes over the link under the same key', async () => {
    const { at, press } = await sent();
    at.host.fixture.summary({ key: press.key, kind: 'question', record: press.record, recorded: press.recorded!, state: 'handed', parts: 0 });
    await at.to({ road: 'link' });
    expect(within(cardOf('q4')).getByText(W.handedTo('studio'))).toBeTruthy();
    expect(has(cardOf('q4'), SHEET_WORDS.takeBack)).toBe(false);
    await at.press(cardOf('q4'), SHEET_WORDS.sendAgain);
    expect(at.door.sent.map((entry) => entry.lines)).toEqual([at.host.pressed[0]!.lines]);
    // the link's model shows the line: the card is the link's own
    await at.to({ link: queuedOn(TWO, at.door.sent[0]!.lines[0]!) });
    expect(within(cardOf('q4')).queryByText(W.handedTo('studio'))).toBeNull();
    expect(kept.memory.drafts.has('q4')).toBe(false);
  });

  it('a take back still under way there: the queued answer’s card sends it again over the link', async () => {
    const line: SheetLine = { v: 1, key: 'line-queued-0001', kind: 'answer', id: 'q4', revision: 1, picks: ['Keep the earlier sailing'], text: '', images: [], by: 'maws' };
    const queued = queuedOn(TWO, line);
    const at = mount({ road: 'store', link: queued, copy: queued }, { memory: EMPTY_MEMORY });
    await at.press(cardOf('q4'), SHEET_WORDS.takeBack);
    await at.to({ road: 'link' });
    expect(has(cardOf('q4'), SHEET_WORDS.takeBack)).toBe(false);
    await at.press(cardOf('q4'), SHEET_WORDS.sendAgain);
    expect(at.door.sent.map((entry) => entry.lines)).toEqual([at.host.pressed[0]!.lines]);
  });

  it('of which the hub says nothing more: the question can be answered over the link, its words in their field', async () => {
    const at = mount({ ...both, road: 'store' }, { memory: drafted(CLASH), send: (_session, lines) => Promise.resolve(queuedResult(lines)) });
    await at.press(document.body, 'Send 1 answer');
    at.forget(); // signed out of the hub, or the press erased there
    await at.to({ road: 'link' });
    await at.press(document.body, 'Send 1 answer');
    expect(at.door.sent[0]!.lines).toMatchObject([{ id: 'q4', picks: [CLASH.options[0]!.label] }]);
  });

  it('in the record: the link’s model draws it queued, once, and nothing is offered again', async () => {
    const { at, press } = await sent();
    at.host.fixture.fate({ key: press.key, state: 'answered', at: new Date().toISOString(), receipt: { sheet: 'appended', lines: 1 }, verdicts: {} });
    await at.to({ road: 'link', link: queuedOn(TWO, at.host.pressed[0]!.lines[0]!) });
    expect(kept.memory.drafts.has('q4')).toBe(false);
    expect(has(document.body, SHEET_WORDS.sendAgain)).toBe(false);
    expect(within(cardOf('q4')).getByRole('button', { name: SHEET_WORDS.takeBack })).toBeTruthy();
    expect(at.door.sent).toEqual([]);
  });
});

describe('a press of another window or an earlier run, on the link’s sheet', () => {
  const press = 'press-other';
  const line: SheetLine = { v: 1, key: 'line-other-0001', kind: 'answer', id: 'q4', revision: 1, picks: [CLASH.options[1]!.label], text: 'its own words', images: [], by: 'maws' };
  const carrying = (memory: SheetMemory, state: 'waiting' | 'handed' = 'handed') => {
    const host = storeSheetHost({ by: 'maws' });
    host.fixture.summary({ key: press, kind: 'question', record: TWO.session, recorded: new Date().toISOString(), state, parts: 0 }, [line]);
    return mount(both, { memory, host, send: (_session, lines) => Promise.resolve(queuedResult(lines)) });
  };
  const judged = (state: 'retracted' | 'stale'): SheetModel => ({ ...TWO, sent: [state === 'stale' ? { key: line.key, state, kind: 'answer', id: 'q4', revision: 1, current: 2 } : { key: line.key, state, kind: 'answer', id: 'q4' }] as SheetModel['sent'] });

  it('no longer stands over the question once the Mac has judged its line, and does not come back', async () => {
    for (const state of ['retracted', 'stale'] as const) {
      const at = carrying(EMPTY_MEMORY);
      await at.settle();
      expect(within(cardOf('q4')).getByText(W.handedTo('studio'))).toBeTruthy();
      await at.to({ link: judged(state) });
      expect(within(cardOf('q4')).queryByText(W.handedTo('studio'))).toBeNull();
      if (state === 'stale') expect(kept.memory.drafts.get('q4')).toMatchObject({ text: 'its own words' });
      await at.to({ link: TWO }); // the link names it no more
      expect(kept.memory.over).toEqual(new Set([press]));
      expect(within(cardOf('q4')).queryByText(W.handedTo('studio'))).toBeNull();
      cleanup();
    }
  });

  it('is sent again with its own words, and this window’s unsent draft is left as it is', async () => {
    const at = carrying(drafted(CLASH));
    await at.settle();
    await at.press(cardOf('q4'), SHEET_WORDS.sendAgain);
    expect(at.door.sent.map((entry) => entry.lines)).toEqual([[line]]);
    expect(kept.memory.acts).toMatchObject([{ key: line.key, draft: { text: 'its own words' } }]);
    await at.to({ link: queuedOn(TWO, line) });
    expect(kept.memory.drafts.get('q4')).toEqual(pick(CLASH));
  });

  it('sent again over a link that then dropped, is the press’s again on the store’s sheet, to take back whole', async () => {
    const host = storeSheetHost({ by: 'maws' });
    host.fixture.summary({ key: press, kind: 'question', record: TWO.session, recorded: new Date().toISOString(), state: 'waiting', parts: 0 }, [line]);
    const at = mount(both, { memory: EMPTY_MEMORY, host, send: LOST, tried: true }); // as main notes before the link's try
    await at.settle();
    await at.press(cardOf('q4'), SHEET_WORDS.sendAgain);
    expect(kept.memory.sending).toMatchObject({ state: 'failed' });
    await at.to({ road: 'store' });
    expect(kept.memory.sending).toBeNull();
    await at.press(cardOf('q4'), SHEET_WORDS.takeBack);
    await at.settle();
    expect(host.fixture.cancelled).toEqual([press]);
    expect(host.pressed.map((entry) => entry.lines.map(({ kind, target }) => ({ kind, target })))).toEqual([[{ kind: 'retract', target: line.key }]]);
    expect(kept.memory.drafts.get('q4')).toMatchObject({ text: 'its own words' });
  });
});

describe('a Send over the link that its host sent through the hub', () => {
  it('is waited for as its press: not offered again until the hub shows it, then drawn as it stands, and free once the hub says no more', async () => {
    const host = storeSheetHost({ by: 'maws' });
    const at = mount(both, { memory: drafted(CLASH), host, send: (_session, lines) => Promise.resolve({ ...queuedResult(lines), press: 'press-picture' }) });
    await at.press(document.body, 'Send 1 answer');
    expect(kept.memory.acts).toMatchObject([{ press: 'press-picture', stored: true }]);
    expect(has(document.body, 'Send 1 answer')).toBe(false);
    const { lines } = at.door.sent[0]!;
    host.fixture.summary({ key: 'press-picture', kind: 'question', record: TWO.session, recorded: new Date().toISOString(), state: 'handed', parts: 0 }, lines);
    await at.settle();
    expect(within(cardOf('q4')).getByText(W.handedTo('studio'))).toBeTruthy();
    at.forget();
    await at.settle();
    expect(has(document.body, 'Send 1 answer')).toBe(true); // its words are in their field, and nothing holds the card
  });
});

describe('what is typed, across the roads (acceptance 14)', () => {
  it('a draft on a question only the other road lists is kept, and one on a question neither lists is dropped', async () => {
    const at = mount(both, { memory: drafted(CLASH, NOTICES) });
    await at.to({ road: 'store', copy: sheetOf([CLASH]), elsewhere: new Set(['q5']) });
    expect([...kept.memory.drafts.keys()]).toEqual(['q4', 'q5']);
    await at.to({ road: 'link', elsewhere: undefined });
    expect([...kept.memory.drafts.keys()]).toEqual(['q4', 'q5']);
    await at.to({ link: sheetOf([CLASH]) });
    expect([...kept.memory.drafts.keys()]).toEqual(['q4']);
  });
});
