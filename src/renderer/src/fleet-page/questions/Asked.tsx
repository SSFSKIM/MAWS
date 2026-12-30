// All that one session asks: its sheet, whole, over the memory every other drawing of it shares; over the sheet's cards,
// or alone, a card for each request that is on no sheet (../../inbox/WaitingCard.tsx).
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../../app/shown';
import { INBOX } from '../../inbox/copy';
import type { QuestionsItem } from '../../inbox/model';
import { WaitingCard } from '../../inbox/WaitingCard';
import { openSessionTab } from '../../projects/open';
import { CardButton } from '../../request-card/controls';
import { SessionSheet, SHEET_WORDS, SheetKeysHint, useSheetKeys, type SheetMemory, type SheetRound } from '../../sheet';
import { machineOfRow } from '../../stores/org-projects';
import { selectSheetMemory, updateSheetMemory, useSheets, watchSheet } from '../../stores/sheet';
import { appSheetHost } from '../../tools/sheet/host';
import { KeptSheet } from '../../tools/sheet/KeptSheet';
import { useSessionSheet } from '../../tools/sheet/use-session-sheet';
import type { GroupKey } from '../../triage/places';
import { useGroupNames } from '../../triage/use-places';
import type { AskingRow } from './asking';

// The sheet takes the room's whole width, so its foot's line and its scrollbar reach the edge, and its cards and its
// foot's content stand on one column (as apps/sheet-page lays it out)
const COLUMN = '[&_[data-sheet-scroll]]:px-[max(0px,calc((100%-var(--measure))/2))] [&_[data-sheet-foot]]:px-[calc(max(0px,calc((100%-var(--measure))/2))+12px)]';

export function Asked({ row, round, back }: { row: AskingRow; round: SheetRound; back: ReactNode }) {
  const names = useGroupNames();
  const { session, title, mac } = row;
  const sheet = row.items.find(({ item }) => item.kind === 'questions');
  const cards = row.items.flatMap(({ item, settled }) =>
    item.kind === 'questions'
      ? []
      : [<WaitingCard key={item.id} item={item} settled={settled} onSent={() => !row.items.some((other) => !other.settled && other.item.id !== item.id) && round.onSent()} />],
  );
  const lead = cards.length === 0 ? null : <ul className={`m-0 flex min-w-0 shrink-0 list-none flex-col gap-2 p-3 ${sheet === undefined ? '' : 'pb-0'}`}>{cards}</ul>;
  const inner = sheet as { item: QuestionsItem; settled: boolean } | undefined;
  return (
    <section aria-label={title} data-asked={row.key} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="mx-auto flex h-13 w-full max-w-(--measure) shrink-0 items-center gap-3 px-3">
        {back}
        <h2 className="m-0 min-w-0 truncate text-ui font-semibold">{title}</h2>
        <span className="hidden min-w-0 shrink-[2] truncate text-ui-sm text-fg-faint @min-[560px]/fleet:block">{[names(row.project as GroupKey), machineOfRow(row.project) === mac?.ref ? null : mac?.name].filter(Boolean).join(' · ')}</span>
        {session !== null && <CardButton className="ml-auto shrink-0" onClick={() => openSessionTab(session)}>{INBOX.openAsker}</CardButton>}
      </header>
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col [&>[data-sheet-session]]:min-h-0 [&>[data-sheet-session]]:flex-1 ${COLUMN}`}>
        {inner === undefined ? (
          <Cards round={round}>{lead}</Cards>
        ) : inner.item.session === null ? (
          <LooseSheet item={inner.item} lead={lead} round={round} />
        ) : (
          <OwnSheet item={inner.item as QuestionsItem & { session: AppSessionId }} settled={inner.settled} lead={lead} round={round} />
        )}
      </div>
    </section>
  );
}

function OwnSheet({ item, settled, lead, round }: { item: QuestionsItem & { session: AppSessionId }; settled: boolean; lead: ReactNode; round: SheetRound }) {
  const inView = useShown();
  const sheet = useSessionSheet(item.session, inView, item.sheet, 'retire');
  return (
    <KeptSheet sheet={sheet} keep={!settled} inView={inView}>
      {(drawn) =>
        drawn !== null ? (
          <SessionSheet {...drawn.mount} density="full" pinNotes lead={lead} round={round} inView={inView} />
        ) : sheet.shown === 'reading' && !settled ? null : (
          <Cards round={round}>
            {lead}
            {sheet.shown === 'unreadable' ? <Said>{SHEET_WORDS.unreadable}</Said> : settled && <Said>{INBOX.settled.questions}</Said>}
          </Cards>
        )
      }
    </KeptSheet>
  );
}

/** The sheet of a session the app has no record of, from the record the sheet is kept in. */
function LooseSheet({ item, lead, round }: { item: QuestionsItem; lead: ReactNode; round: SheetRound }) {
  const inView = useShown();
  useEffect(() => (inView ? watchSheet(item.sheet) : undefined), [inView, item.sheet]);
  const model = useSheets((s) => s.models.get(item.sheet) ?? null);
  const memory = useSheets((s) => selectSheetMemory(s, item.sheet));
  const live = useSheets((s) => s.summaries.get(item.sheet)?.live ?? null);
  const host = useMemo(() => appSheetHost(null), []);
  const onMemory = useCallback((update: (current: SheetMemory) => SheetMemory) => updateSheetMemory(item.sheet, update), [item.sheet]);
  return model === null ? null : <SessionSheet model={model} memory={memory} onMemory={onMemory} host={host} live={live} density="full" pinNotes lead={lead} round={round} inView={inView} />;
}

const Said = ({ children }: { children: ReactNode }) => <p className="m-0 px-3 py-10 text-center text-ui text-fg-muted">{children}</p>;

/** Cards with no sheet under them, by the sheet's keys. */
function Cards({ round, children }: { round: SheetRound; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const keys = useSheetKeys(root, { onSend: null, round });
  return (
    <div ref={root} {...keys} className="flex min-h-0 flex-1 flex-col text-ui text-fg outline-none">
      <div data-sheet-scroll="" className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      <div data-sheet-foot="" className="@container/foot flex min-h-13 shrink-0 items-center border-t border-border p-3"><SheetKeysHint /></div>
    </div>
  );
}
