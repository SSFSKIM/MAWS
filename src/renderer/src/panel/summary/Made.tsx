// The Made card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 4; ./results.ts has the rule). An artifact
// opens beside the conversation, a file in the viewer. The library is another read than the conversation: where it could
// not be read the card says so, beside what the conversation alone gives. It is not asked for another machine's terminal
// session until its machine gave its record, by which what it made is filed there.
import { useMemo, useState } from 'react';
import { dateFormats, formatDayTime } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineMark } from '../../app/machine-mark';
import { readable, useHoldsWhileShown, useSameWhileShown, useWhileShown } from '../../app/shown';
import { isRemoteLaneA } from '../../lane-a/remote-session';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { KindIcon } from '../../library/icons';
import { library, libraryList, refreshLibrary, watchLibraryList } from '../../library/store';
import { useTranscriptStore } from '../../stores/transcript';
import { SLOW_TICK_MS, useTicker } from '../../tools/agents/subagents/shared';
import { openArtifactInPanel } from '../../tools/artifacts/ArtifactsTool';
import { openFile } from '../../tools/code/open-file';
import { EarlierNote, useHeldInPart } from '../../lane-b/EarlierNote'; // RW10 G13
import { Mark } from '../../ui/Mark';
import { Standing } from '../../ui/standing';
import { CARDS_COPY } from '../copy';
import { filesMade, madeOf, type Made } from './results';
import { CardFrame, FOCUS, MoreButton, ROW, useCardChoice, useHeldWhile } from './parts';

const COPY = CARDS_COPY.made;
const ROWS = 3;
const libraryStore = readable(library);
const transcripts = readable(useTranscriptStore);
const NO_ROWS: never[] = [];

export function MadeCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const { offline } = useMachineMark(appSessionId);
  const record = useHeldRecord(appSessionId);
  const listed = record !== null || !isRemoteLaneA(appSessionId);
  const filter = useMemo(() => ({ appSessionId, lineage: true }), [appSessionId]);
  useHoldsWhileShown(listed && !offline ? [appSessionId] : [], (key) => watchLibraryList({ appSessionId: key as AppSessionId, lineage: true }));
  const rows = useSameWhileShown(libraryStore, (s) => libraryList(s, filter).value?.rows ?? NO_ROWS);
  // why there is no list; it stays while the list is asked for again
  const unread = useWhileShown(libraryStore, (s) => (libraryList(s, filter).value === undefined ? libraryList(s, filter).error : null));
  const files = useWhileShown(transcripts, (s) => filesMade(s.entries[appSessionId]?.state));
  const all = useMemo(() => madeOf(rows, files), [rows, files]);
  const [inside, setInside] = useState(false);
  const made = useHeldWhile(all, inside);
  const more = useCardChoice(appSessionId, 'made-all', false);
  const now = useTicker(made.length > 0, SLOW_TICK_MS);
  const failed = listed && !offline && unread !== null;
  const inPart = useHeldInPart(appSessionId); // RW10 G13: what was made earlier isn't known
  if (made.length === 0 && !failed && !inPart) return null; // nothing made, or not read yet: no card is drawn for either
  const over = made.length > ROWS + 1 ? made.length - ROWS : 0;
  return (
    <CardFrame title={COPY.title} right={made.length > 0 ? made.length : null} onInside={setInside}>
      {(more.open || over === 0 ? made : made.slice(0, ROWS)).map((one) => <MadeRow key={one.id} appSessionId={appSessionId} made={one} now={now} />)}
      {over > 0 && !more.open && <MoreButton expanded={false} onClick={more.onToggle}>{COPY.earlier(over)}</MoreButton>}
      {(more.open || over === 0) && <EarlierNote appSessionId={appSessionId} count={all.length} onLoad={() => setInside(false)} className="pr-2 pl-[29px]" />}
      {failed && <Standing inCard className="px-1.5! pb-1!" state={{ kind: 'failed', title: COPY.couldNot, reason: unread, retry: () => refreshLibrary() }} />}
    </CardFrame>
  );
}

function MadeRow({ appSessionId, made, now }: { appSessionId: AppSessionId; made: Made; now: number }) {
  const open = () => (made.kind === 'artifact' ? openArtifactInPanel(appSessionId, made.artifactId) : void openFile(appSessionId, made.path, null));
  return (
    <button type="button" data-made={made.id} title={`${made.kind === 'artifact' ? made.title : made.path}\n${formatDayTime(made.at)}`} onClick={open} className={`${ROW} ${FOCUS} hover:bg-bg-hover`}>
      <span aria-hidden className="grid size-[15px] shrink-0 place-items-center text-fg-muted">
        {made.kind === 'artifact' ? <KindIcon kind={made.artifact} className="size-3.5" /> : made.kind === 'picture' ? <PictureIcon /> : <KindIcon kind={made.kind === 'document' ? 'document' : 'file'} className="size-3.5" />}
      </span>
      <span className="min-w-0 truncate">{made.title}</span>
      <span className="ml-auto shrink-0 text-ui-sm text-fg-muted tabular-nums">{dateFormats().age(Math.max(0, now - made.at))}</span>
    </button>
  );
}

const PictureIcon = () => (
  <Mark className="size-3.5">
    <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
    <circle cx="7" cy="8" r="1.4" />
    <path d="m3.2 14.6 4-3.7 2.9 2.5 2.7-2.6 4.2 3.8" />
  </Mark>
);
