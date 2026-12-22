// The question sheet's harness page (`#sheet`; the C3 plan's M3): the sheet's components over the pinned set, as a
// consumer draws them, over a host that records what it is sent. `?fixture=<case>&side=before|after` draws that side of
// a fixture directory as a session's sheet in the side column's 380 px, its captured files served from the pin; below
// it, each card state of frame 2 from the pin and a memory, the sheet at the column's narrowest and in place in an
// Overview card, the notes, and the overview of every record. Nothing here reaches a machine: a Send is recorded, and
// the model stays as the fixture left it.
//
// The question sheet's C9 (its MAWS plan's M2): two questions whose options' previews are the three mockups written for
// it (test/fixtures/sheet/html-previews/), each run in a sealed frame at a token of this window's main, as the app's host
// mints one; a window with no main to ask draws each as its text under "Not run here.".
//
// C9, Track V (M6): a question whose context places a picture and a recording, with a second recording in its list, its
// files the Task Board's generated media (test/fixtures/task-board/files/), each read by a stand-in host as the page's
// host reads one, whole, and drawn from an object URL; and the same question over a host that reads no file (E8).
import { useState, type ReactNode } from 'react';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import 'streamdown/styles.css';
import '../../transcript/view/transcript.css';
import type { SheetModel, SheetQuestion } from '@shared/sheet/model';
import { summaryOf } from '@shared/sheet/read';
import { EMPTY_MEMORY, SessionSheet, SheetOverview, SHEET_WORDS, type SheetMemory } from '../../sheet';
import { fixtureHost, queuedResult } from '../../sheet/test-support/fixture-host';
import { PIN_CASES, pinBody, pinModel, type PinSide } from '../../sheet/test-support/pin';
import { sheetOf } from '../../sheet/test-support/questions';
import { appSheetHost } from '../../tools/sheet/host';
import SETTINGS_SIDEBAR from '../../../../../test/fixtures/sheet/html-previews/settings-sidebar.html?raw';
import SETTINGS_TABS from '../../../../../test/fixtures/sheet/html-previews/settings-tabs.html?raw';
import USAGE_DASHBOARD from '../../../../../test/fixtures/sheet/html-previews/usage-dashboard.html?raw';
import CONSOLE_PNG from '../../../../../test/fixtures/task-board/files/console.png?url';
import RUN_MP4 from '../../../../../test/fixtures/task-board/files/run.mp4?url';
import RUN_WEBM from '../../../../../test/fixtures/task-board/files/run.webm?url';

const params = new URLSearchParams(location.search);
const FIXTURE = params.get('fixture') ?? 'references';
const SIDE: PinSide = params.get('side') === 'after' ? 'after' : 'before';

type Recorded = { act: string; detail: unknown };

function Sheet({ name, side, width = 380, memory: initial = EMPTY_MEMORY, density = 'full', unavailable = null, onRecord }: { name: string; side: PinSide; width?: number; memory?: SheetMemory; density?: 'full' | 'compact'; unavailable?: string | null; onRecord?: (record: Recorded) => void }) {
  const [host] = useState(() => {
    const made = fixtureHost({
      body: (_session, of) => pinBody(name, side, of),
      send: (_session, lines) => {
        onRecord?.({ act: 'send', detail: lines });
        return Promise.resolve(queuedResult(lines));
      },
      saveImage: true,
      openFile: true,
    });
    const { openLink, openFile } = made;
    made.openLink = (url) => {
      openLink(url);
      onRecord?.({ act: 'openLink', detail: url });
    };
    made.openFile = (abs, line) => {
      openFile?.(abs, line);
      onRecord?.({ act: 'openFile', detail: { abs, line } });
    };
    return made;
  });
  const [memory, setMemory] = useState(initial);
  const model = pinModel(name, side);
  if (model === null) return <p className="m-0 text-fg-muted">{`${name} has no record on its ${side} side.`}</p>;
  return (
    <div style={{ width }} className={density === 'full' ? 'flex max-h-[720px] flex-col overflow-hidden rounded-md border border-border bg-bg' : ''}>
      <SessionSheet model={model} memory={memory} onMemory={setMemory} host={host} density={density} unavailable={unavailable} />
    </div>
  );
}

// C9: the mockups as an agent would mark them, beside a preview written as Markdown that holds a block of HTML
const mockup = { asker: 'main' as const, askedAt: '2026-12-06T09:30:00.000Z', references: [], multiSelect: false, revision: 1 };
const MOCKUPS: SheetModel = sheetOf([
  {
    ...mockup, id: 'q1', handle: 'q1', callId: 'toolu_01Mockups0001', header: 'Settings',
    question: 'Which layout should the settings page take?',
    options: [
      { label: 'Sidebar', description: 'Sections down the left, one page each', recommended: true, preview: SETTINGS_SIDEBAR, previewFormat: 'html' },
      { label: 'Tabs', description: 'Sections across the top, as cards', preview: SETTINGS_TABS, previewFormat: 'html' },
      { label: 'Keep today’s page', description: 'One long page', preview: 'One long page, as today. <div style="color: red">This block is drawn as its text.</div>' },
    ],
  },
  {
    ...mockup, id: 'q2', handle: 'q2', callId: 'toolu_01Mockups0002', header: 'Usage',
    question: 'Which way should the usage page lead?',
    options: [
      { label: 'Chart first', description: 'The month’s chart, then the table', recommended: true, preview: USAGE_DASHBOARD, previewFormat: 'html' },
      { label: 'Table first', description: 'The table alone, as today' },
    ],
  },
] satisfies SheetQuestion[]);

function MockupSheet({ width }: { width: number }) {
  const [host] = useState(() => {
    const made = fixtureHost();
    made.frame = appSheetHost(null).frame;
    return made;
  });
  const [memory, setMemory] = useState(EMPTY_MEMORY);
  return (
    <div style={{ width }} className="flex max-h-[1400px] flex-col overflow-hidden rounded-md border border-border bg-bg">
      <SessionSheet model={MOCKUPS} memory={memory} onMemory={setMemory} host={host} />
    </div>
  );
}

// C9, Track V: the media by an invented hash each, and their sizes as the record would hold them
const MEDIA: Record<string, { url: string; bytes: number }> = {
  ['1'.repeat(64)]: { url: CONSOLE_PNG, bytes: 445 },
  ['2'.repeat(64)]: { url: RUN_MP4, bytes: 3997 },
  ['3'.repeat(64)]: { url: RUN_WEBM, bytes: 6786 },
};
const placedAt = { size: 1, mtimeMs: 1, changed: null };
const PLACED: SheetModel = sheetOf([
  {
    ...mockup, id: 'q1', handle: 'q1', callId: 'toolu_01Placed0001', header: 'Console',
    question: 'Does the console look right after the change?',
    context: 'The console as it stands now:\n\n![the console after the change](shots/console.png)\n\nAnd the run that made it: ![the run](recordings/run.mp4), a second long.',
    options: [{ label: 'Looks right', recommended: true }, { label: 'Something is off', preview: 'Where it is off: ![the console](console.png)' }],
    references: [{ ...placedAt, kind: 'image', path: 'shots/console.png', abs: '/Users/me/work/harbour/shots/console.png', sha256: '1'.repeat(64), bytes: 445, mediaType: 'image/png' }],
    videos: [
      { ...placedAt, kind: 'video', place: 2, path: 'recordings/run.mp4', abs: '/Users/me/work/harbour/recordings/run.mp4', sha256: '2'.repeat(64), bytes: 3997, mediaType: 'video/mp4' },
      { ...placedAt, kind: 'video', place: 3, path: 'recordings/run.webm', abs: '/Users/me/work/harbour/recordings/run.webm', sha256: '3'.repeat(64), bytes: 6786, mediaType: 'video/webm' },
    ],
  },
] satisfies SheetQuestion[]);

// The page's host's reading, over the harness's own assets: the bytes fetched whole, an object URL made of them
async function readMedia(sha256: string, kind: string, signal: AbortSignal): Promise<AttachedFileLoad> {
  const media = MEDIA[sha256];
  if (media === undefined) return { ok: false, why: 'gone' };
  try {
    const bytes = await (await fetch(media.url, { signal })).blob();
    const url = URL.createObjectURL(new Blob([bytes], { type: kind }));
    return { ok: true, url, release: () => URL.revokeObjectURL(url) };
  } catch {
    return { ok: false, why: 'failed' };
  }
}

function PlacedSheet({ width, reads }: { width: number; reads: boolean }) {
  const [host] = useState(() => fixtureHost(reads ? { file: (_session, file, signal) => readMedia(file.sha256, file.kind, signal) } : {}));
  const [memory, setMemory] = useState(EMPTY_MEMORY);
  return (
    <div style={{ width }} className="flex max-h-[900px] flex-col overflow-hidden rounded-md border border-border bg-bg">
      <SessionSheet model={PLACED} memory={memory} onMemory={setMemory} host={host} />
    </div>
  );
}

function Frame({ title, caption, children }: { title: string; caption?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="m-0 text-ui font-semibold text-fg">{title}</h2>
      {caption && <p className="m-0 max-w-[380px] text-ui-sm text-fg-muted">{caption}</p>}
      {children}
    </section>
  );
}

const draft = (revision: number, text: string, picks: string[] = []) => ({ revision, picks, text, images: [] });

export function SheetHarness() {
  const [recorded, setRecorded] = useState<Recorded[]>([]);
  const records = (side: PinSide) =>
    PIN_CASES.flatMap((entry) => (entry[side] === null ? [] : [summaryOf(entry[side] as SheetModel, { appSessionId: null, title: entry.name, live: entry.name !== 'stopped-queue' })]));
  return (
    <div className="h-full overflow-auto bg-bg p-5 text-ui text-fg" data-sheet-harness="">
      <header className="mb-4 flex flex-wrap items-baseline gap-3">
        <h1 className="m-0 text-prose font-semibold">Question sheet</h1>
        <form className="flex items-center gap-2 text-ui-sm">
          <select name="fixture" defaultValue={FIXTURE} className="rounded-sm border border-border-strong bg-bg px-1 py-0.5">
            {PIN_CASES.map((entry) => (
              <option key={entry.name}>{entry.name}</option>
            ))}
          </select>
          <select name="side" defaultValue={SIDE} className="rounded-sm border border-border-strong bg-bg px-1 py-0.5">
            <option>before</option>
            <option>after</option>
          </select>
          <button type="submit" className="rounded-sm border border-border-strong px-2 py-0.5">
            Show
          </button>
        </form>
      </header>
      <div className="flex flex-wrap items-start gap-8">
        <Frame title={`${FIXTURE}, ${SIDE}`} caption="The side column's usual 380 px. A Send is recorded below.">
          <Sheet key={`${FIXTURE}/${SIDE}`} name={FIXTURE} side={SIDE} onRecord={(record) => setRecorded((was) => [...was, record])} />
          <pre className="m-0 max-w-[380px] overflow-auto text-ui-sm whitespace-pre-wrap text-fg-muted" data-sheet-recorded="">
            {recorded.map((record) => `${record.act} ${JSON.stringify(record.detail)}`).join('\n')}
          </pre>
        </Frame>
        <Frame title="Frame 2 · One card in each state" caption="Open; updated since seen, its draft carried; queued; accepted; refused as stale, its draft back.">
          <div className="flex flex-wrap items-start gap-4">
            <Sheet name="answer-applied" side="before" />
            <Sheet name="answer-stale" side="after" memory={{ ...EMPTY_MEMORY, seen: new Map([['q1', 1]]), drafts: new Map([['q1', draft(1, 'The provider’s flow is enough.', ['OAuth'])]]) }} />
            <Sheet name="stopped-queue" side="before" />
            <Sheet name="answer-applied" side="after" />
            <Sheet name="answer-stale" side="after" memory={{ ...EMPTY_MEMORY, seen: new Map([['q1', 2]]), acts: [{ key: 'page-0301a001', kind: 'answer', id: 'q1', draft: draft(1, 'The provider’s flow is enough.', ['OAuth']), sentAt: 0, state: 'sending', note: null }] }} />
          </div>
        </Frame>
        <Frame title="Frame 5 · The narrowest column, and an Overview card" caption="280 px; and compact, in place in a card.">
          <div className="flex flex-wrap items-start gap-4">
            <Sheet name="references" side="before" width={280} />
            <div className="w-[300px] rounded-md border border-border bg-bg-raised p-3">
              <div className="mt-1 rounded-sm border border-border bg-bg p-2.5">
                <Sheet name="batch" side="before" width={256} density="compact" />
              </div>
            </div>
          </div>
        </Frame>
        <Frame title="Frame 6 · The notes" caption="An answer that came second; Send unavailable.">
          <div className="flex flex-wrap items-start gap-4">
            <Sheet name="two-surfaces" side="after" memory={{ ...EMPTY_MEMORY, acts: [{ key: 'cli-0401b002', kind: 'answer', id: 'q1', draft: null, sentAt: 0, state: 'sending', note: null }] }} />
            <Sheet name="answer-applied" side="before" unavailable={SHEET_WORDS.unavailable} />
            <Sheet name="empty" side="after" />
          </div>
        </Frame>
        <Frame title="C9 · HTML previews" caption="Two questions whose previews are running mockups, under the options at every width: the side column's 380 px and a wide card.">
          <div className="flex flex-wrap items-start gap-4" data-sheet-mockups="">
            <MockupSheet width={380} />
            <MockupSheet width={760} />
          </div>
        </Frame>
        <Frame title="C9 · Placed files" caption="A picture and a recording placed in the context, a recording in the list, and a picture placed in a preview; then the same where the surface reads no file.">
          <div className="flex flex-wrap items-start gap-4" data-sheet-placed="">
            <PlacedSheet width={560} reads />
            <PlacedSheet width={380} reads={false} />
          </div>
        </Frame>
        <Frame title="The overview" caption="Every record of the pin's after side; stopped-queue drawn as a stopped session.">
          <div className="w-[480px] rounded-md border border-border p-2">
            <SheetOverview sessions={records('after')} onOpen={(session) => setRecorded((was) => [...was, { act: 'open', detail: session }])} hrefOf={(session) => `#sheet/${session}`} />
          </div>
        </Frame>
      </div>
    </div>
  );
}
