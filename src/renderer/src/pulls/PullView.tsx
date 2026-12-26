// One pull request (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, "What it shows"): what it is, whether it
// can be merged and what is in the way, then its parts, and at the foot one box for words to the session or to GitHub.
// It works from about 390 to 900 px wide wherever it is placed, and reads GitHub only while it is on screen.
import { Tabs } from 'radix-ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey, pullUrl, type PullRef } from '@shared/graph/pull-request';
import type { PullList, PullView as View } from '@shared/ipc/schema/pulls';
import { dateFormats } from '@shared/app/date-format';
import { useNow } from '../app/use-now';
import { openSessionTab } from '../projects/open';
import { displayTitle } from '../sessions/title';
import { SECONDARY } from '../sessions/ui';
import { useSessions } from '../stores/sessions';
import { NamedGlyph } from '../ui/glyph';
import { CloseIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { Tip } from '../ui/tip';
import { Account } from './Account';
import { openPull, sendAsk } from './acts';
import { Checks } from './Checks';
import { nameOf, PULLS, SHEET, short, troubleWords, VIEW } from './copy';
import { Files } from './Files';
import { Gate } from './Gate';
import { hold } from './held';
import { OutIcon, PullIcon } from './icons';
import { LINK, NOTE, PullContext, TONE, usePullUi, type PullUi } from './parts';
import { PullMenu } from './PullMenu';
import { PictureBudget, PullText } from './PullText';
import type { Ask } from './quote';
import { readAgain, useProjects, usePullsChanged, useView } from './read';
import { Say } from './Say';
import { authorIn, useAuthors } from './sessions';
import { ChooseSession } from './sheets';
import type { Tone } from './standing';
import { draftKey, showPart, usePulls, type Part } from './store';
import { Talk } from './Talk';

const NO_PROJECTS: PullList['projects'] = [];
const STATE_TONE: Record<PullUi['view']['state'], Tone> = { open: 'good', draft: 'quiet', merged: 'info', closed: 'bad' };

export interface PullViewProps {
  pull: PullRef;
  projects?: PullList['projects']; // this Mac's projects and their repositories, as the list answered them: a session on its branch is found by them. Without the list, they are read here
  onClose?: () => void;
  beside?: AppSessionId | null; // in a session's space: that session, offered first where nothing says whose it is
  reading?: Reading; // in a tab, which has no body behind another: where the reader was in it
  onRead?: (read: Pick<View, 'repository' | 'number' | 'title' | 'state'>) => void;
}
/** The tab it is in, the commit its reader stays at (as it was shown), and how far down they are. */
export interface Reading { place: string; at: View | null; top: number }

/** Keyed by its pull request, so what one view stays at is never another's. */
export function PullView(props: PullViewProps) {
  return <One key={pullKey(props.pull)} {...props} />;
}

function One({ pull, projects, onClose, beside = null, reading, onRead }: PullViewProps) {
  const { data, isPending, error } = useView(pull);
  usePullsChanged();
  const local = useProjects(projects === undefined);
  const authors = useAuthors(projects ?? local.data?.projects ?? NO_PROJECTS);
  const place = reading?.place ?? pullKey(pull);
  const [at, setAt] = useState(reading?.at ?? data?.value ?? null); // what is on screen: it stays at its commit until the person moves it
  const [asking, setAsking] = useState<Ask | null>(null);
  const [pictures] = useState(() => new Set<string>());
  const latest = data?.value ?? null;
  const held = useMemo(() => (latest === null ? null : hold(at, latest)), [at, latest]);
  if (held !== null && !held.moved && at !== latest) setAt(latest);

  useEffect(() => reading && stay(reading, { at }), [reading, at]);
  const scroller = useCallback((element: HTMLDivElement | null) => { if (element !== null && reading !== undefined) element.scrollTop = reading.top; }, [reading]);
  const [title, state] = [latest?.title, latest?.state];
  useEffect(() => {
    if (title !== undefined && state !== undefined) onRead?.({ repository: pull.repository, number: pull.number, title, state });
  }, [title, state, pull.repository, pull.number, onRead]);

  const ui = useMemo<PullUi | null>(() => {
    if (held === null) return null;
    const author = authorIn(authors, held.shown);
    const likely = [...(author.guess === null ? [] : [{ id: author.guess, note: VIEW.guess }]), ...(beside === null || beside === author.guess ? [] : [{ id: beside, note: VIEW.here }])];
    return { place, view: held.shown, fresh: held.moved, author, likely, session: author.made, send: (ask) => (author.made === null ? setAsking(ask) : sendAsk(author.made, held.shown, ask)) };
  }, [place, held, authors, beside]);

  const trouble = data?.trouble ?? null;
  const stale = trouble !== null || error !== null ? <Stale words={trouble !== null ? troubleWords(trouble) : error!.message} readAt={data?.readAt ?? null} pull={pull} /> : null;
  if (ui === null || held === null)
    return (
      <section aria-label={VIEW.region(nameOf(pull))} data-pull={pullKey(pull)} className="flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg">
        <div className="flex items-center gap-1 px-5 pt-4">
          <span className="min-w-0 flex-1 truncate text-fg-muted">{nameOf(pull)}</span>
          <Out pull={pull} />
          {onClose !== undefined && <Close onClose={onClose} />}
        </div>
        <div className="px-5 pt-3">{isPending ? <QuietSpinner label={PULLS.reading} /> : stale}</div>
      </section>
    );
  const { view, author, likely } = ui;
  return (
    <PullContext.Provider value={ui}>
      <section aria-label={VIEW.region(nameOf(view))} data-pull={pullKey(view)} className="flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg">
        {held.moved && (
          <div role="status" className="flex shrink-0 items-center gap-3 bg-accent-soft py-2 pr-2 pl-5">
            <span className="min-w-0 flex-1">{VIEW.fresh(held.fresh)}</span>
            <button type="button" onClick={() => setAt(latest)} className={SECONDARY}>{VIEW.showThem}</button>
          </div>
        )}
        <div ref={scroller} onScroll={reading && ((event) => stay(reading, { top: event.currentTarget.scrollTop }))} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div className="mx-auto w-full max-w-[820px] px-5 pt-4 pb-6">
            {stale}
            <div className="flex items-center gap-x-3 text-ui-sm text-fg-muted">
              <span className={`inline-flex items-center gap-1.5 font-semibold ${TONE[STATE_TONE[view.state]]}`}><PullIcon className="size-4" />{PULLS.state[view.state]}</span>
              <span className="min-w-0 flex-1 truncate" title={`${view.repository}#${view.number}`}>{nameOf(view)}</span>
              <span className="-mr-1.5 flex shrink-0 gap-0.5">
                <Out pull={view} />
                <PullMenu />
                {onClose !== undefined && <Close onClose={onClose} />}
              </span>
            </div>
            <h2 className="mt-2 mb-1.5 text-[19px] leading-[1.3] font-semibold tracking-[-0.01em] text-balance [overflow-wrap:anywhere]">{view.title}</h2>
            <Facts author={author.made ?? author.guess} guessed={author.made === null} />
            <Gate />
            <Account />
            <PictureBudget.Provider value={pictures}><Parts /></PictureBudget.Provider>
          </div>
        </div>
        <div className="shrink-0 border-t border-border px-3.5 pt-2.5 pb-3">
          <div className="mx-auto max-w-[792px]">
            <Say
              draft={draftKey(view)}
              label={VIEW.sayLabel}
              placeholder={VIEW.say}
              toSession={(words) => ({ about: 'note', words })}
              toGitHub={(body) => ({ act: 'comment', pull: { repository: view.repository, number: view.number }, body })}
              onPosted={() => showPart(place, 'talk')}
            />
          </div>
        </div>
        {asking !== null && (
          <ChooseSession title={SHEET.whichSession} first={likely} onClose={() => setAsking(null)} onPick={(id) => { setAsking(null); sendAsk(id, view, asking); }} />
        )}
      </section>
    </PullContext.Provider>
  );
}

const stay = (reading: Reading, to: Partial<Reading>): void => void Object.assign(reading, to);

const Out = ({ pull }: { pull: PullRef }) => <NamedGlyph label={VIEW.onGitHub} onClick={() => void openPull(pull)}><OutIcon className="size-4" /></NamedGlyph>;
const Close = ({ onClose }: { onClose(): void }) => <NamedGlyph label={VIEW.close} shortcut="Esc" onClick={onClose}><CloseIcon className="size-4" /></NamedGlyph>;

function Stale({ words, readAt, pull }: { words: string; readAt: string | null; pull: PullRef }) {
  const client = useQueryClient();
  const [again, setAgain] = useState(false);
  return (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-2.5 rounded-md border border-border bg-bg-raised py-2 pr-2 pl-3">
      <span className="min-w-0 flex-1 basis-48 text-fg-muted [overflow-wrap:anywhere]">{words}{readAt !== null && ` ${VIEW.asOf(dateFormats().clock(Date.parse(readAt)))}`}</span>
      <button type="button" disabled={again} onClick={() => { setAgain(true); void readAgain(client, pull).finally(() => setAgain(false)); }} className={SECONDARY}>{VIEW.tryAgain}</button>
    </div>
  );
}

function Facts({ author, guessed }: { author: AppSessionId | null; guessed: boolean }) {
  const { view } = usePullUi();
  const now = useNow();
  const title = useSessions((s) => (author === null ? null : displayTitle(s.records.get(author))));
  const session = title !== null && <button type="button" onClick={(event) => openSessionTab(author!, event.metaKey)} className={`${LINK} max-w-full truncate`}>{title}</button>;
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-ui-sm text-fg-muted">
      <span className="flex min-w-0 max-w-full items-center gap-1">
        {VIEW.by} {title === null || guessed ? (view.author ?? VIEW.someone) : session}
      </span>
      {title !== null && guessed && <Tip content={VIEW.guess} description={VIEW.guess}>{session as React.ReactElement<{ 'aria-describedby'?: string }>}</Tip>}
      <span>{VIEW.commit} <span className="font-mono text-code">{short(view.head.oid)}</span></span>
      <span>{VIEW.updated(view.updatedAt === '' ? '' : dateFormats().age(Math.max(0, now - Date.parse(view.updatedAt))))}</span>
      {view.labels.map(({ name }) => <span key={name} className="max-w-full truncate rounded-full border border-border-strong px-2 leading-[18px]">{name}</span>)}
    </div>
  );
}

const TAB = 'h-7 shrink-0 cursor-default rounded-sm px-2.5 whitespace-nowrap text-fg-muted outline-focus -outline-offset-2 hover:bg-bg-hover focus-visible:outline-2 data-[state=active]:bg-bg-active data-[state=active]:font-medium data-[state=active]:text-fg';

function Parts() {
  const { place, view } = usePullUi();
  const part = usePulls((s) => s.parts.get(place) ?? 'over');
  const talk = view.talk.reduce((count, each) => count + (each.kind === 'thread' ? each.remarks.length + each.more : 1), 0);
  const counts: Record<Part, number> = { over: 0, talk, checks: view.checks.length, files: view.files };
  const parts: Part[] = ['over', 'talk', 'checks', 'files'];
  return (
    <Tabs.Root value={part} onValueChange={(next) => showPart(place, next as Part)}>
      <Tabs.List aria-label={VIEW.tabsLabel} className="-mx-2 mb-3.5 flex flex-wrap gap-0.5 border-b border-border px-2 pb-2">
        {parts.map((each) => (
          <Tabs.Trigger key={each} value={each} className={TAB}>
            {VIEW.tabs[each]}{counts[each] > 0 && <span className="ml-1 font-normal text-fg-faint tabular-nums">{counts[each]}</span>}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content value="over" className="outline-none">{view.body.trim() === '' ? <p className={NOTE}>{VIEW.noBody}</p> : <PullText source={view.body} home={pullUrl(view)} />}</Tabs.Content>
      <Tabs.Content value="talk" className="outline-none"><Talk /></Tabs.Content>
      <Tabs.Content value="checks" className="outline-none"><Checks /></Tabs.Content>
      <Tabs.Content value="files" className="outline-none"><Files key={`${view.head.oid}:${view.base}`} view={view} /></Tabs.Content>
    </Tabs.Root>
  );
}
