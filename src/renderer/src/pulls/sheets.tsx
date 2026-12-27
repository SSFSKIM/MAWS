// What asks before it acts, and what is chosen or written before it is sent: the question about a merge, the words, the
// labels, the reviewers, the base branch, a review, and which session. A question is frozen in main as it was asked:
// what the person reads is what is run, once.
import { useDeferredValue, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MergeMethod, PullOutcome, PullQuestion, PullRow, PullView } from '@shared/ipc/schema/pulls';
import { dateFormats } from '@shared/app/date-format';
import { ipc } from '../ipc/client';
import { useCommand } from '../ipc/query';
import { lastActivity } from '../sessions/activity';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { displayTitle } from '../sessions/title';
import { CHOICE, FIELD, PRIMARY } from '../sessions/ui';
import { useSessions } from '../stores/sessions';
import { QuietSpinner } from '../ui/spinner';
import { act, say, tellOutcome } from './acts';
import type { Likely } from './parts';
import { bulkWords, EFFECT, MENU, nameOf, outcomeWords, PULLS, RESULT, SHEET, short, TOLD, troubleWords, VIEW } from './copy';

const Oid = ({ oid }: { oid: string }) => <span className="font-mono text-code text-fg">{short(oid)}</span>;
const WHAT = 'm-0 text-fg-muted';

/** Puts a question to main as it is shown. The sheet opens once main holds the first (`asked`), so its button can take the keyboard. */
function useToken(question: PullQuestion): { asked: boolean; token: string | null; failed: string | null } {
  const [held, setHeld] = useState<{ of: PullQuestion; token: string | null; failed: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void ipc.invoke('pulls.ask', question).then((result) => live && setHeld(result.ok ? { of: question, token: result.value.token, failed: null } : { of: question, token: null, failed: result.error.message }));
    return () => void (live = false);
  }, [question]);
  return { asked: held !== null, token: held?.of === question ? held.token : null, failed: held?.of === question ? held.failed : null };
}

async function answer(token: string): Promise<PullOutcome[] | null> {
  const result = await ipc.invoke('pulls.answer', { token });
  if (result.ok) return result.value.outcomes;
  say(result.error.message, 'warning');
  return null;
}

type One = Extract<PullQuestion, { act: 'merge' | 'arm' }>;
/** Merges one, or has GitHub merge it when its checks pass, after naming method, base and commit. */
export function AskSheet({ question: asked, view, onClose }: { question: One; view: Pick<PullView, 'repository' | 'number' | 'title' | 'verdict' | 'unsettled' | 'queue' | 'methods'>; onClose(): void }) {
  const [method, setMethod] = useState<MergeMethod>(asked.pulls[0]!.method);
  const question = useMemo<One>(() => ({ ...asked, pulls: [{ ...asked.pulls[0]!, method }] }), [asked, method]);
  const { asked: put, token, failed } = useToken(question);
  const [sending, setSending] = useState(false);
  const { base, head } = question.pulls[0]!;
  const arm = asked.act === 'arm';
  const { queue } = asked.pulls[0]!; // as it was asked
  const name = `#${view.number}`;
  const how = queue ? VIEW.queue : VIEW.method[method];
  const run = async () => {
    setSending(true);
    const outcomes = await answer(token!);
    if (outcomes !== null) tellOutcome(outcomes[0]!, { merged: TOLD.merged(name, base), queued: TOLD.queued(name), armed: TOLD.armed }[outcomes[0]!.effect ?? (arm ? 'armed' : 'merged')]);
    onClose();
  };
  if (!put) return null;
  return (
    <Sheet title={arm ? SHEET.armTitle(name, base) : SHEET.mergeTitle(how, name, base)} onClose={onClose} data-pull-ask={asked.act}>
      <SheetForm focusSubmit canSubmit={token !== null && !sending} onSubmit={() => void run()} submitLabel={arm ? SHEET.armConfirm : how} submitWait={sending ? RESULT.done : null} submitClass={PRIMARY}>
        <p className={WHAT}>
          <span className="text-fg">{nameOf(view)}, {view.title}</span>{'. '}
          {arm ? <>{queue ? SHEET.armQueueWhat : SHEET.armWhat(VIEW.method[method])} <Oid oid={head} />.</> : <>{queue ? SHEET.queueWhat : SHEET.mergeWhat} <Oid oid={head} />{queue ? SHEET.queueWhich : SHEET.mergeWhich}</>}
          {view.unsettled > 0 && ` ${SHEET.unsettled(view.unsettled)}`}
          {!arm && view.verdict.optional.length > 0 && ` ${SHEET.failing(view.verdict.optional)}`}
        </p>
        {arm && !queue && view.methods.length > 1 && (
          <fieldset className="m-0 flex flex-wrap gap-x-4 gap-y-1 border-0 p-0">
            <legend className="sr-only">{VIEW.ways}</legend>
            {view.methods.map((each) => (
              <label key={each} className="flex items-center gap-1.5"><input type="radio" name="method" className={CHOICE} checked={method === each} onChange={() => setMethod(each)} />{VIEW.method[each]}</label>
            ))}
          </fieldset>
        )}
        {failed !== null && <p role="alert" className="m-0 text-danger">{failed}</p>}
      </SheetForm>
    </Sheet>
  );
}

/** Merges or closes several, each on its own, and stays to say how each ended where not all did. */
export function SeveralSheet({ kind, rows, left, onClose, onDone }: { kind: 'merge' | 'close'; rows: readonly PullRow[]; left: number; onClose(): void; onDone(): void }) {
  const [frozen] = useState(rows); // the list as it was asked about; the page behind it may change
  const question = useMemo<PullQuestion>(() => {
    const shown = ({ repository, number, head, base }: PullRow) => ({ repository, number, head: head.oid, base });
    return kind === 'merge' ? { act: 'merge', pulls: frozen.map((row) => ({ ...shown(row), method: row.method!, queue: row.queue })) } : { act: 'close', pulls: frozen.map(shown) };
  }, [frozen, kind]);
  const { asked: put, token, failed } = useToken(question);
  const [sending, setSending] = useState(false);
  const [outcomes, setOutcomes] = useState<readonly PullOutcome[] | null>(null);
  const run = async () => {
    setSending(true);
    const ends = await answer(token!);
    if (ends === null) return onClose();
    const done = ends.filter(({ result }) => result === 'done').length;
    const queued = ends.filter(({ effect }) => effect === 'queued').length;
    if (done > 0) say(bulkWords(kind, done - queued, queued));
    onDone();
    if (done === ends.length) onClose();
    else setOutcomes(ends);
  };
  const title = outcomes !== null ? SHEET.results : kind === 'merge' ? SHEET.mergeSeveral(frozen.length) : SHEET.closeSeveral(frozen.length);
  if (!put) return null;
  const list = (each: (row: PullRow, i: number) => ReactNode) => (
    <ul className="m-0 max-h-[40vh] list-none overflow-y-auto p-0">
      {frozen.map((row, i) => <li key={`${row.repository}#${row.number}`} className="border-t border-border py-1.5 first:border-t-0">{each(row, i)}</li>)}
    </ul>
  );
  if (outcomes !== null)
    return (
      <Sheet title={title} width="w-[min(520px,90vw)]" onClose={onClose} data-pull-ask="results">
        <SheetForm focusSubmit canSubmit onSubmit={onClose} submitLabel={SHEET.done} submitClass={PRIMARY} cancelLabel={PULLS.close}>
          {list((row, i) => (
            <>
              <span className="block truncate text-fg">{row.title}</span>
              <span className="block text-ui-sm text-fg-muted">{nameOf(row)} · <span className={outcomes[i]!.result === 'done' ? 'text-success' : 'text-warning'}>{outcomes[i]!.effect === null ? RESULT[outcomes[i]!.result] : EFFECT[outcomes[i]!.effect!]}</span></span>
              {outcomes[i]!.result !== 'done' && <span className="block text-ui-sm text-fg-muted">{outcomeWords(outcomes[i]!)}</span>}
            </>
          ))}
        </SheetForm>
      </Sheet>
    );
  return (
    <Sheet title={title} width="w-[min(520px,90vw)]" onClose={onClose} data-pull-ask={kind}>
      <SheetForm focusSubmit canSubmit={token !== null && !sending} onSubmit={() => void run()} submitLabel={kind === 'merge' ? PULLS.merge : PULLS.close} submitWait={sending ? RESULT.done : null} submitClass={PRIMARY}>
        <p className={WHAT}>{kind === 'merge' ? SHEET.mergeSeveralWhat : SHEET.closeSeveralWhat}{left > 0 && ` ${SHEET.left(left)}`}</p>
        {list((row) => (
          <>
            <span className="block truncate text-fg">{row.title}</span>
            <span className="block text-ui-sm text-fg-muted">{nameOf(row)} · {kind === 'merge' ? `${row.queue ? SHEET.queueFor(row.base) : `${VIEW.method[row.method!]} ${SHEET.into(row.base)}`} · ` : ''}<Oid oid={row.head.oid} /></span>
          </>
        ))}
        {failed !== null && <p role="alert" className="m-0 text-danger">{failed}</p>}
      </SheetForm>
    </Sheet>
  );
}

type Of = Pick<PullView, 'repository' | 'number'>;
const refOf = ({ repository, number }: Of) => ({ repository, number });

/** A form whose act is sent on Enter and that closes once GitHub has it; what it holds stays where the act did not go through. */
function ActSheet({ title, ready, submit, run, onClose, children }: { title: string; ready: boolean; submit: string; run(): Promise<boolean>; onClose(): void; children: ReactNode }) {
  const [sending, setSending] = useState(false);
  return (
    <Sheet title={title} width="w-[min(520px,90vw)]" onClose={onClose}>
      <SheetForm canSubmit={ready && !sending} submitLabel={submit} submitWait={sending ? VIEW.posting : null} submitClass={PRIMARY} onSubmit={() => {
        setSending(true);
        void run().then((done) => { if (done) onClose(); else setSending(false); });
      }}>
        {children}
      </SheetForm>
    </Sheet>
  );
}

export function EditSheet({ view, onClose }: { view: PullView; onClose(): void }) {
  const [was] = useState({ title: view.title, body: view.body });
  const [title, setTitle] = useState(was.title);
  const [body, setBody] = useState(was.body);
  return (
    <ActSheet title={SHEET.editTitle} ready={title.trim() !== '' && (title !== was.title || body !== was.body)} submit={SHEET.save} onClose={onClose} run={() => act({ act: 'edit', pull: refOf(view), was, title, body }, TOLD.saved)}>
      <label className="flex flex-col gap-1">{SHEET.title}<input autoFocus value={title} maxLength={256} onChange={(event) => setTitle(event.target.value)} className={FIELD} /></label>
      <label className="flex flex-col gap-1">{SHEET.description}<textarea value={body} rows={12} maxLength={65_536} onChange={(event) => setBody(event.target.value)} className={`${FIELD} resize-y`} /></label>
    </ActSheet>
  );
}

export function ReviewSheet({ view, onClose }: { view: PullView; onClose(): void }) {
  const [verdict, setVerdict] = useState<'approve' | 'changes'>('approve');
  const [body, setBody] = useState('');
  const [head] = useState(view.head.oid);
  const wants = verdict === 'changes' && body.trim() === '';
  return (
    <ActSheet title={SHEET.reviewTitle(nameOf(view))} ready={!wants} submit={SHEET[verdict]} onClose={onClose} run={() => act({ act: 'review', pull: refOf(view), head, verdict, body: body.trim() }, TOLD.reviewed[verdict])}>
      <p className={WHAT}>{SHEET.reviewWhat} <Oid oid={head} />.</p>
      <fieldset className="m-0 flex gap-4 border-0 p-0">
        <legend className="sr-only">{MENU.review}</legend>
        {(['approve', 'changes'] as const).map((each) => <label key={each} className="flex items-center gap-1.5"><input type="radio" name="verdict" className={CHOICE} checked={verdict === each} onChange={() => setVerdict(each)} />{SHEET[each]}</label>)}
      </fieldset>
      <label className="flex flex-col gap-1">{SHEET.comment}<textarea value={body} rows={5} maxLength={65_536} onChange={(event) => setBody(event.target.value)} className={`${FIELD} resize-y`} /></label>
      {wants && <p className="m-0 text-ui-sm text-fg-muted">{SHEET.commentNeeded}</p>}
    </ActSheet>
  );
}

/** The labels, the reviewers or the base branch: what GitHub offers, found by name, with what is set now ticked. */
export function ChoiceSheet({ view, of, onClose }: { view: PullView; of: 'labels' | 'reviewers' | 'bases'; onClose(): void }) {
  const [was] = useState(() => (of === 'labels' ? view.labels.map(({ name }) => name) : of === 'reviewers' ? view.reviewers.map(({ name }) => name) : [view.base]));
  const [picked, setPicked] = useState<readonly string[]>(was);
  const [like, setLike] = useState('');
  const asked = useDeferredValue(like.trim());
  const { data, isPending } = useCommand('pulls.choices', { pull: refOf(view), of, like: asked }, { staleTime: 60_000 });
  const one = of === 'bases';
  const found = data?.value ?? [];
  // what is set stays in reach whatever is looked for; an author is not asked to review their own
  const names = [...new Set([...(asked === '' ? was : []), ...found.map(({ name }) => name)])].filter((name) => of !== 'reviewers' || name !== view.author);
  const add = picked.filter((name) => !was.includes(name));
  const remove = was.filter((name) => !picked.includes(name));
  const run = () => {
    const pull = refOf(view);
    if (of === 'labels') return act({ act: 'labels', pull, add, remove }, TOLD.saved);
    if (of === 'reviewers') return act({ act: 'reviewers', pull, add, remove }, TOLD.saved);
    return act({ act: 'base', pull, base: picked[0]! }, TOLD.saved);
  };
  const title = { labels: SHEET.labelsTitle, reviewers: SHEET.reviewersTitle, bases: SHEET.baseTitle }[of];
  return (
    <ActSheet title={title} ready={add.length + remove.length > 0 && (!one || picked.length === 1)} submit={SHEET.save} onClose={onClose} run={run}>
      <input type="search" autoFocus aria-label={SHEET.find} placeholder={SHEET.find} value={like} maxLength={100} onChange={(event) => setLike(event.target.value)} className={FIELD} />
      <ul aria-label={title} className="m-0 max-h-[40vh] min-h-24 list-none overflow-y-auto p-0">
        {names.map((name) => {
          const choice = found.find((each) => each.name === name);
          return (
            <li key={name}>
              <label className="flex min-h-7 items-center gap-2 rounded-sm px-1.5 hover:bg-bg-hover">
                <input type={one ? 'radio' : 'checkbox'} name={of} className={CHOICE} checked={picked.includes(name)} onChange={() => setPicked((now) => (one ? [name] : now.includes(name) ? now.filter((each) => each !== name) : [...now, name]))} />
                <span className="min-w-0 truncate">{name}</span>
                {choice?.note != null && <span className="min-w-0 truncate text-ui-sm text-fg-muted">{choice.note}</span>}
              </label>
            </li>
          );
        })}
        {names.length === 0 && <li className="px-1.5 py-1 text-fg-muted">{isPending ? <QuietSpinner label={PULLS.reading} /> : data?.trouble != null ? troubleWords(data.trouble) : SHEET.noChoice}</li>}
      </ul>
    </ActSheet>
  );
}

/** Which session: those that could be meant, the likely ones first. `local`: this Mac's alone. */
export function ChooseSession({ title, first, only, onPick, onClose }: { title: string; first: readonly Likely[]; only?: (id: AppSessionId) => boolean; onPick(id: AppSessionId): void; onClose(): void }) {
  const [like, setLike] = useState('');
  const records = useSessions((s) => s.records);
  const digests = useSessions((s) => s.digests);
  const id = useId();
  const [now] = useState(() => Date.now());
  const all = useMemo(
    () =>
      [...records.values()]
        .filter((record) => !record.archived && (only?.(record.appId) ?? true))
        .map((record) => ({ id: record.appId, title: displayTitle(record), folder: record.directory.split('/').at(-1) ?? '', at: lastActivity(record, digests.get(record.appId)) }))
        .map((each) => { const place = first.findIndex(({ id }) => id === each.id); return { ...each, place: place === -1 ? first.length : place, note: first[place]?.note }; })
        .sort((a, b) => a.place - b.place || b.at - a.at),
    [records, digests, first, only],
  );
  const wanted = like.trim().toLowerCase();
  const shown = all.filter((each) => `${each.title} ${each.folder}`.toLowerCase().includes(wanted)).slice(0, 50);
  return (
    <Sheet title={title} onClose={onClose} data-choose-session="">
      <SheetForm canSubmit={false} submitClass={PRIMARY} onSubmit={() => {}}>
        <input type="search" autoFocus aria-label={SHEET.find} placeholder={SHEET.find} value={like} maxLength={200} onChange={(event) => setLike(event.target.value)} className={FIELD} />
        <ul aria-labelledby={id} className="m-0 max-h-[44vh] list-none overflow-y-auto p-0">
          {shown.map((each) => (
            <li key={each.id}>
              <button type="button" onClick={() => onPick(each.id)} className="flex min-h-9 w-full cursor-default items-center gap-2 rounded-sm px-2 text-left outline-focus -outline-offset-2 hover:bg-bg-hover focus-visible:outline-2">
                <span className="min-w-0 flex-1 truncate">{each.title}</span>
                <span className="shrink-0 text-ui-sm text-fg-muted">{each.note !== undefined ? each.note : [each.folder, each.at === 0 ? '' : dateFormats().age(Math.max(0, now - each.at))].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-2 py-1 text-fg-muted">{SHEET.noSessions}</li>}
        </ul>
        <span id={id} className="sr-only">{title}</span>
      </SheetForm>
    </Sheet>
  );
}

/** Work from a fork or a stranger: its hooks and settings run here only once the person says so of this work. */
export function TrustSheet({ from, head, onTrust, onClose }: { from: string; head: string; onTrust(): void; onClose(): void }) {
  return (
    <Sheet title={SHEET.trustTitle} onClose={onClose} data-pull-trust="">
      <SheetForm canSubmit onSubmit={onTrust} submitLabel={SHEET.trust} submitClass={PRIMARY}>
        <p className={WHAT}>{SHEET.trustWhat(from)} {SHEET.trustCommit} <Oid oid={head} />.</p>
      </SheetForm>
    </Sheet>
  );
}
