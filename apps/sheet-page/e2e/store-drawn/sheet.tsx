// The sheet's scenes of the harness (the hosted store's H7, "The pictures" 10 to 12): the real sheet and overview over
// the pin's models (test-support/pin.ts), each a store's sheet with M1's fixture host and studio's copy. Since M5 the
// host answers (./live.ts): the sheet is drawn as a host draws it, its model, `shown` and `settling` read by
// `sheetOfRecord` from the record's body (H4's `questionBody`) and the host's presses at every redraw; a Send is pressed
// through the host, and the spec moves the press on as the hub would through a scene's named steps (handed, the door's
// receipt and its lines' verdicts, the copy that changed under them), in the shapes Fleet Web's store layer gives a
// host. A note is the sheet's own fold of a verdict, as M4 built it; no memory is seeded.
import { useState, type ReactElement } from 'react';
import type { StoreRead } from 'org-protocol';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { questionBody, sheetOfRecord } from '@shared/sheet/store';
import type { PressStanding } from '@shared/store-host/host';
import { EMPTY_MEMORY, SessionSheet, SheetOverview, type SheetMemory, type SheetPart } from '../../../../src/renderer/src/sheet';
import { pinBody, pinModel } from '../../../../src/renderer/src/sheet/test-support/pin';
import { storeSheetHost, type FixtureStoreSheetHost } from '../../../../src/renderer/src/sheet/test-support/store-host';
import { answering, setSteps, useScene } from './live';
import { ago, behind, fresh, LOFT, STUDIO } from './machines';

const SET = 4; // the question door's set (QUESTION_DOOR_SET): a part that takes a press

type Answered = Extract<PressStanding, { state: 'answered' }>;

/** A question's digest at a revision, distinct per question and revision as the record's keyed digest is. */
const digestOf = (id: string, revision: number) => Array.from(`${id}@${revision}`, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0');
/** The record a machine sends of `model`: its body H4's, its envelope the session's own. */
function recordOf(model: SheetModel): Pick<StoreRead, 'envelope' | 'body'> {
  const body = questionBody(model, model.session, Object.fromEntries(model.open.map((question) => [question.id, digestOf(question.id, question.revision)])));
  return { envelope: { v: 1, kind: 'question', id: model.session, whose: { of: 'session', session: model.session, project: null, owners: [] }, lapses: null, bytes: [] }, body: body as unknown as Record<string, unknown> };
}

/** A sheet as a scene keeps it: the model its copy holds now, which a step may change, and its host. */
interface SheetState {
  model: SheetModel;
  readonly host: FixtureStoreSheetHost;
}

/** The surface around the sheet: its memory kept outside it, the page's own frame, which widens the sheet to the window,
 *  and what the host reads of the record and its presses at the scene's every change. */
function Sheet({ state }: { state: SheetState }) {
  const [memory, setMemory] = useState<SheetMemory>(EMPTY_MEMORY);
  const { presses, copied } = useScene(() => copiedOf(state));
  return (
    <div data-sheet-page="" className="relative flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SessionSheet model={copied.model} tooLarge={copied.tooLarge} shown={copied.shown} settling={copied.settling} presses={presses} memory={memory} onMemory={setMemory} host={state.host} live machine={STUDIO} copy={fresh(SET)} sheetHref={(session) => `/machines/${STUDIO.ref}/s/${session}`} />
      </div>
    </div>
  );
}

/** What the host reads of the record and its presses as they stand. */
function copiedOf(state: SheetState) {
  const presses = state.host.fixture.presses;
  const copied = sheetOfRecord(recordOf(state.model), presses);
  if (copied?.is !== 'sheet') throw new Error('the record is no sheet');
  return { presses, copied };
}

/** A store's sheet over the pin's `name` before its step, with a host that answers, and what its hub may do next. */
function storeSheet(model: SheetModel, steps: (state: SheetState) => Record<string, () => void> = () => ({})): ReactElement {
  const host = answering(storeSheetHost({ markdown: { diagrams: false }, body: (_session, of) => pinBody('answer-applied', 'before', of) }));
  const state: SheetState = { model, host };
  setSteps(steps(state));
  return <Sheet state={state} />;
}

/** The last Send's press, and its lines' keys by question. */
function lastSend(host: FixtureStoreSheetHost) {
  const press = host.fixture.presses.at(-1)!;
  return { key: press.key, record: press.record, recorded: press.recorded!, lines: Object.fromEntries(host.pressed.at(-1)!.lines.map((line) => [line.id, line.key])) };
}
const answeredWith = (host: FixtureStoreSheetHost, receipt: Record<string, unknown>, verdicts: Record<string, Record<string, unknown>> = {}): Answered => ({ key: lastSend(host).key, state: 'answered', at: ago(2), receipt, verdicts });
const handed = (state: SheetState) => ({
  handed: () => {
    const { key, record, recorded } = lastSend(state.host);
    state.host.fixture.summary({ key, kind: 'question', record, recorded, state: 'handed', parts: 0 });
  },
});

// The pin's answer-applied: q1 queued by another page, q2 ("Ship the migration today?") open
const ANSWERING = pinModel('answer-applied', 'before')!;
// The same sheet before the other page's answer to q1 queued: both open, so the owner answers q1 here
const BOTH_OPEN: SheetModel = { ...ANSWERING, open: ANSWERING.open.map((question) => ({ ...question, queued: undefined })), sent: [] };

/** An overview's row of a pin's model, as a machine's summary would print it, under a title of the scene's. */
function summaryOf(model: SheetModel, title: string, live: boolean): SheetSummary {
  const waiting = model.open.filter((question) => question.queued === undefined);
  return {
    session: model.session,
    appSessionId: null,
    title,
    live,
    seq: model.seq,
    open: waiting.length,
    queued: model.open.length - waiting.length,
    pending: model.pending.length,
    hidden: model.hidden.length,
    oldestAskedAt: waiting.map((question) => question.askedAt).sort()[0] ?? null,
    unreadable: false,
  };
}

function Overview() {
  const login = pinModel('answer-applied', 'before')!;
  const parts: SheetPart[] = [
    { machine: STUDIO, sessions: [summaryOf(login, 'Login rework', true), summaryOf(pinModel('mixed', 'before')!, 'Settings page', false)], stubs: [], copy: behind(SET, { private: 2 }) },
    {
      machine: LOFT,
      // the same session id as studio's first: two machines' sheets, two rows, two addresses
      sessions: [{ ...summaryOf(pinModel('batch', 'before')!, 'Backup rotation', false), session: login.session }],
      stubs: [{ session: '5eed0000-0000-4000-8000-0000000000e1', title: 'Winter timetable import' }],
      copy: fresh(SET),
    },
  ];
  return (
    <div className="h-full overflow-y-auto">
      <div className="thread-column py-4">
        <SheetOverview sessions={[]} parts={parts} onOpen={() => {}} hrefOf={(session, machine) => `/machines/${machine}/s/${session}`} />
      </div>
    </div>
  );
}

// The session the conversation went on in, which a `fell-back` receipt names
const SUCCESSOR = '5eed0000-0000-4000-8000-0000000000ab';
// H4's receipt for a press queued where the session's last start cannot apply a press's line
const APPENDED_FOR_NEXT_START = { sheet: 'appended', lines: 1, running: true, startSet: 3 };

const SCENES: Record<string, () => ReactElement> = {
  // 10: the owner's answer to q2 sent from this page, waiting; then handed
  'sheet-answer': () => storeSheet(ANSWERING, (state) => ({ ...handed(state), 'next-start': () => state.host.fixture.fate(answeredWith(state.host, APPENDED_FOR_NEXT_START)) })),
  // 11: the owner's answer to q1 sent from this page, answered `closed`: another page's answer was applied first, and q1
  // is gone from the copy. 14 (M4): a Send of two answers, one taken back while it waits. 15 (M4): a Send answered
  // `fell-back`, the conversation gone on in a session the receipt names
  'sheet-both': () =>
    storeSheet(BOTH_OPEN, (state) => ({
      closed: () => {
        const { lines } = lastSend(state.host);
        state.host.fixture.fate(answeredWith(state.host, { sheet: 'appended', lines: 1 }, { [lines.q1!]: { verdict: 'closed', kind: 'answer', at: ago(2), id: 'q1', how: 'answered' } }));
        state.model = { ...state.model, open: state.model.open.filter((question) => question.id !== 'q1') };
      },
      'fell-back': () => state.host.fixture.fate(answeredWith(state.host, { sheet: 'fell-back', fallback: { why: 'today', successor: SUCCESSOR } })),
    })),
  // 12: the overview of two machines, a stub's row among it
  overview: () => <Overview />,
};

export const SHEET_SCENES = Object.keys(SCENES);
export const sheetScene = (name: string) => SCENES[name]!();
