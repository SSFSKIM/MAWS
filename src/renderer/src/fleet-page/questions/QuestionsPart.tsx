// What the sessions ask (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Questions"): at the left the sessions
// that ask, by project (./asking.ts); at the right the whole sheet of the chosen one (./Asked.tsx), which is the session's
// own, its draft included. Answered by the keyboard alone: over a sheet's end, and after a Send, the next session's comes.
import { useMemo, useState } from 'react';
import { readable, useWhileShown } from '../../app/shown';
import { useNow } from '../../app/use-now';
import { isTextField } from '../../destination/escape';
import { INBOX } from '../../inbox/copy';
import { useInboxWaiting, type Away } from '../../inbox/waiting';
import { accessGone } from '../../lane-b/access'; // RW4
import { useCondition } from '../../machine/condition';
import { usePagePlace } from '../../pages/place';
import { noted } from '../../tools/sheet/owner';
import type { SheetRound } from '../../sheet';
import { useAttention } from '../../stores/attention';
import { selectSheetMemory, useSheets } from '../../stores/sheet';
import { ageOf } from '../../task-board/words';
import { useUnreported } from '../../sidebar/unreported';
import { UnreportedWords } from '../../sidebar/UnreportedWords';
import type { GroupKey } from '../../triage/places';
import { useGroupNames } from '../../triage/use-places';
import { useFleetLeft, useFleetLeftHere } from '../left';
import { BackTo, Nothing, ROW, TwoPane } from '../TwoPane';
import { Asked } from './Asked';
import { countIn, follow, isAsking, NONE_ASKING, sinceOf, type AskingRow } from './asking';

const waitingStore = readable(useInboxWaiting);
const isGone: Parameters<typeof follow>[3] = (session) => accessGone(session) !== null;

export function QuestionsPart() {
  const store = useFleetLeftHere();
  const asks = useFleetLeft((s) => s.asks);
  const { tab } = usePagePlace();
  const all = useWhileShown(waitingStore, (s) => s.items);
  const away = useWhileShown(waitingStore, (s) => s.away);
  const read = useAttention((s) => s.loaded);
  const items = useMemo(() => all.filter(isAsking), [all]);
  const [asking, setAsking] = useState(() => follow(NONE_ASKING, items, asks, isGone));
  if (asking.items !== items || asking.asks !== asks) setAsking(follow(asking, items, asks, isGone));
  const { rows, chosen } = asking;
  const at = rows.findIndex(({ key }) => key === chosen);
  const row = rows[at];
  // the items are read a moment after a machine reports, and until then its questions are not among them
  const current = useWhileShown(waitingStore, (s) => s.reported) === useAttention((s) => s.reported);
  const { all: heard, silent } = useUnreported(false);

  // The keyboard comes to the sheet with the part, unless it is in a field beside this tab
  const [enter, setEnter] = useState<SheetRound['enter']>(() => (tab !== null && document.activeElement !== null && isTextField(document.activeElement) ? null : 'first'));
  const [turned, setTurned] = useState(false); // narrow: the list is in the sheet's place
  const go = (to: AskingRow | undefined, end: 'first' | 'last') => {
    if (to === undefined) return;
    setEnter(end);
    setTurned(false);
    store.setState({ asks: (to.items.find(({ settled }) => !settled) ?? to.items[0]!).item.id });
  };
  const others = rows.length - 1;
  const round: SheetRound = {
    enter,
    onEntered: () => setEnter(null),
    onPast: (by) => others > 0 && go(rows[(at + by + rows.length) % rows.length], by === 1 ? 'first' : 'last'),
    onSent: () => others > 0 && go(rows[(at + 1) % rows.length], 'first'),
  };

  return (
    <TwoPane
      name={INBOX.asking}
      listed={turned}
      list={
        <>
          <Projects rows={rows} chosen={chosen} onChoose={(to) => go(to, 'first')} />
          {away.map((one) => <AwayLine key={one.ref} machine={one.ref} mac={one.mac} n={one.n} className="px-2 pt-3" />)}
        </>
      }
    >
      {row === undefined ? (
        <>
          <Nothing>{!read ? INBOX.reading : heard && current ? INBOX.noQuestions : silent.length > 0 ? <>{INBOX.noneYet} <UnreportedWords silent={silent} />{silent[0]!.older === true ? '.' : INBOX.maybeThere}</> : '\u00a0'}</Nothing>
          {/* narrow, the list that says it is not drawn */}
          {away.map((one) => <AwayLine key={one.ref} machine={one.ref} mac={one.mac} n={one.n} className="px-6 text-center @min-[720px]/fleet:hidden" />)}
        </>
      ) : (
        <Asked key={row.key} row={row} round={round} back={<BackTo list={INBOX.askers} name={INBOX.asking} onClick={() => setTurned(true)} />} />
      )}
    </TwoPane>
  );
}

function Projects({ rows, chosen, onChoose }: { rows: readonly AskingRow[]; chosen: string | null; onChoose(row: AskingRow): void }) {
  const names = useGroupNames();
  return [...new Set(rows.map(({ project }) => project))].map((project) => (
    <section key={project} className="pb-2">
      <h3 className="m-0 flex h-7 items-center px-2 text-ui-sm font-normal text-fg-muted"><span className="truncate">{names(project as GroupKey)}</span></h3>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {rows.filter((row) => row.project === project).map((row) => <Row key={row.key} row={row} current={row.key === chosen} onChoose={() => onChoose(row)} />)}
      </ul>
    </section>
  ));
}

function Row({ row, current, onChoose }: { row: AskingRow; current: boolean; onChoose(): void }) {
  const now = useNow();
  const count = countIn(row);
  const since = sinceOf(row);
  // a Send that did not arrive, of a sheet gone on from: its card says why
  const sheet = row.items.find(({ item }) => item.kind === 'questions')?.item as { sheet: string } | undefined;
  const lost = useSheets((s) => sheet !== undefined && (noted(s, sheet.sheet) || selectSheetMemory(s, sheet.sheet).sending?.state === 'failed'));
  return (
    <li data-asking={row.key} data-settled={count === 0 ? '' : undefined}>
      <button type="button" aria-current={current} onClick={onChoose} className={`${ROW} ${count === 0 ? 'text-fg-muted' : ''}`}>
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
        {lost && !current && <span className="shrink-0 text-ui-sm font-normal text-danger">{INBOX.notArrived}</span>}
        {count > 0 && <span role="img" aria-label={INBOX.waiting(count)} className="shrink-0 text-ui-sm font-medium text-warning tabular-nums">{count}</span>}
        {since !== null && <span className="min-w-7 shrink-0 text-right text-ui-sm font-normal text-fg-faint tabular-nums">{ageOf(new Date(since).toISOString(), now)}</span>}
      </button>
    </li>
  );
}

function AwayLine({ machine, mac, n, className }: Omit<Away, 'ref'> & { machine: Away['ref']; className: string }) {
  return <p className={`m-0 text-ui-sm text-fg-muted ${className}`}>{INBOX.away(n, mac, useCondition(machine)?.condition.underWay?.short ?? null)}</p>;
}
