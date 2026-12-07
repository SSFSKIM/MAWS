// The sheet's scenes of the harness (the hosted store's H7, M2, "The pictures" 10 to 12): the real sheet and overview over
// the pin's models (test-support/pin.ts), each a store's sheet with M1's fixture host and studio's copy. A press is put in
// its standing through the host's fixture, in the shapes Fleet Web's store layer gives it; an answer not applied is drawn
// from a memory the scene seeds with the note M4's store path will write, in the store's words (the sheet's own
// memory.ts still writes the door's words for `closed` until M4). Nothing is sent: Send, Dismiss and Take back on a
// store's sheet do nothing until M4.
import { useState, type ReactElement } from 'react';
import type { SheetLine, SheetModel, SheetSummary } from '@shared/sheet/model';
import type { PressStanding } from '@shared/store-host/host';
import { EMPTY_MEMORY, SessionSheet, SHEET_WORDS, SheetOverview, type SheetMemory, type SheetPart, type StorePress } from '../../../../src/renderer/src/sheet';
import { pinBody, pinModel, type PinSide } from '../../../../src/renderer/src/sheet/test-support/pin';
import { storeSheetHost } from '../../../../src/renderer/src/sheet/test-support/store-host';
import { ago, behind, fresh, LOFT, STUDIO } from './machines';

const SET = 4; // the question door's set (QUESTION_DOOR_SET): a part that takes a press

type Answered = Extract<PressStanding, { state: 'answered' }>;
const PRESS = 'press-studio-sheet';

/** A store's sheet of the pin's `name` at `side`, with `ANSWER`'s press where it stands, put in place through the fixture
 *  host: an open one as the index's summary gives it, an answered one as a fate read by its key, its lines held by the
 *  page that sent it. */
function storeSheet(name: string, side: PinSide, press: 'waiting' | 'handed' | Answered | null, memory: SheetMemory = EMPTY_MEMORY) {
  const model = pinModel(name, side)!;
  const host = storeSheetHost({ markdown: { diagrams: false }, body: (_session, of) => pinBody(name, side, of) });
  if (press === 'waiting' || press === 'handed') host.fixture.summary({ key: PRESS, kind: 'question', record: model.session, recorded: ago(5), state: press, parts: 0 }, [ANSWER]);
  else if (press !== null) host.fixture.view({ fate: press, kind: 'question', record: model.session, recorded: ago(5) }, [ANSWER]);
  return <Sheet model={model} memory={memory} host={host} presses={host.fixture.presses} />;
}

/** The surface around the sheet: its memory kept outside it, and the page's own frame, which widens the sheet to the window. */
function Sheet({ model, memory, host, presses }: { model: SheetModel; memory: SheetMemory; host: ReturnType<typeof storeSheetHost>; presses: readonly StorePress<SheetLine>[] }) {
  const [kept, setKept] = useState(memory);
  return (
    <div data-sheet-page="" className="relative flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SessionSheet model={model} memory={kept} onMemory={setKept} host={host} live machine={STUDIO} copy={fresh(SET)} presses={presses} />
      </div>
    </div>
  );
}

// The owner's answer to the pin's q2 ("Ship the migration today?"), pressed from this page
const ANSWER: SheetLine = { v: 1, key: 'desk-0201a002', kind: 'answer', id: 'q2', revision: 1, picks: ['No'], text: 'Not before the backup finishes.', by: 'desk' };
const APPENDED_FOR_NEXT_START = { sheet: 'appended', lines: 1, running: true, startSet: 3 }; // H4's receipt: queued, and the session's last start cannot apply a press's line

// The pin's `press-closed`: the owner's answer to q1, pressed from a page, came after another page's answer was applied
const CLOSED: SheetMemory = {
  ...EMPTY_MEMORY,
  acts: [{ key: 'desk-3301a001', kind: 'answer', id: 'q1', draft: { revision: 1, picks: ['OAuth'], text: '', images: [] }, sentAt: Date.now() - 5 * 60_000, state: 'closed', note: SHEET_WORDS.store.notApplied.closed(STUDIO.name), header: 'Auth method' }],
};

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

const SCENES: Record<string, () => ReactElement> = {
  // 10: an answer waiting, and handed
  'sheet-waiting': () => storeSheet('answer-applied', 'before', 'waiting'),
  'sheet-handed': () => storeSheet('answer-applied', 'before', 'handed'),
  // 11: an answer not applied (`closed`), its question gone from the sheet; and one that waits for its session's next start
  'sheet-not-applied': () => storeSheet('press-closed', 'after', null, CLOSED),
  'sheet-next-start': () => storeSheet('answer-applied', 'before', { key: PRESS, state: 'answered', at: ago(2), receipt: APPENDED_FOR_NEXT_START, verdicts: {} }),
  // 12: the overview of two machines, a stub's row among it
  overview: () => <Overview />,
};

export const SHEET_SCENES = Object.keys(SCENES);
export const sheetScene = (name: string) => SCENES[name]!();
