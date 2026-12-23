// What was said about a pull request, in order: comments, reviews with their verdict, and remarks on lines, a settled one
// folded to its first line.
import { useState, type ReactNode } from 'react';
import { pullUrl } from '@shared/graph/pull-request';
import type { PullRemark, PullTalk } from '@shared/ipc/schema/pulls';
import { dateFormats } from '@shared/app/date-format';
import { useNow } from '../app/use-now';
import { SECONDARY } from '../sessions/ui';
import { ChevronDownIcon } from '../ui/icons';
import { act, openPull } from './acts';
import { TOLD, VIEW } from './copy';
import { LINK, NOTE, usePullUi } from './parts';
import { PullText } from './PullText';
import { Say } from './Say';
import { draftKey } from './store';

const CARD = 'mb-3 rounded-lg border border-border bg-bg-raised';

export function Talk() {
  const { view } = usePullUi();
  return (
    <>
      {view.missing.includes('comments') && <p className={NOTE}><button type="button" className={LINK} onClick={() => void openPull(view)}>{VIEW.olderTalk}</button></p>}
      {view.talk.length === 0 && <p className={NOTE}>{VIEW.noTalk}</p>}
      {view.talk.map((talk) => (talk.kind === 'thread' ? <Thread key={talk.id} thread={talk} /> : <Remark key={talk.id} talk={talk} />))}
    </>
  );
}

function Head({ children, at }: { children: ReactNode; at: string }) {
  const now = useNow();
  return (
    <header className="flex min-w-0 items-baseline gap-2 px-3 pt-2 text-ui-sm">
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <time dateTime={at} title={at === '' ? undefined : dateFormats().dateTime(Date.parse(at))} className="shrink-0 text-fg-faint">{at === '' ? '' : dateFormats().age(Math.max(0, now - Date.parse(at)))}</time>
    </header>
  );
}
function Body({ words, url }: { words: string; url: string | null }) {
  const { view } = usePullUi();
  return words.trim() === '' ? <div className="pb-2" /> : <div className="px-3 pt-1 pb-2.5"><PullText source={words} home={url ?? pullUrl(view)} /></div>;
}
const FOOT = 'flex flex-wrap gap-1.5 border-t border-border px-2.5 py-2';

function Remark({ talk }: { talk: Exclude<PullTalk, { kind: 'thread' }> }) {
  const { send } = usePullUi();
  const verdict = talk.kind === 'review' ? talk.verdict : null;
  const tone = verdict === 'approved' ? 'text-success' : verdict === 'changes' ? 'text-warning' : 'text-fg-muted';
  return (
    <article className={CARD}>
      <Head at={talk.at}>
        <b className="font-semibold text-fg">{talk.author ?? VIEW.someone}</b>
        {verdict !== null && <span className={tone}> {VIEW.verdicts[verdict]}</span>}
      </Head>
      <Body words={talk.body} url={talk.url} />
      {talk.body.trim() !== '' && (
        <footer className={FOOT}>
          <button type="button" onClick={() => send({ about: 'comment', words: talk.body, author: talk.author })} className={SECONDARY}>{VIEW.sendToSession}</button>
        </footer>
      )}
    </article>
  );
}

const Reply = ({ remark }: { remark: PullRemark }) => (
  <div className="border-t border-border">
    <Head at={remark.at}><b className="font-semibold text-fg">{remark.author ?? VIEW.someone}</b></Head>
    <Body words={remark.body} url={remark.url} />
  </div>
);

function Thread({ thread }: { thread: Extract<PullTalk, { kind: 'thread' }> }) {
  const { view, send } = usePullUi();
  const [unfolded, setUnfolded] = useState(false);
  const [replying, setReplying] = useState(false);
  const pull = { repository: view.repository, number: view.number };
  const [first, ...rest] = thread.remarks;
  const at = VIEW.at(thread.path, thread.line);
  const open = !thread.settled || unfolded;
  const settle = () => void act({ act: 'settle', pull, thread: thread.id, settled: !thread.settled }, thread.settled ? null : TOLD.settled);
  return (
    <article className={`${CARD} ${open ? '' : 'bg-transparent'}`} data-thread={thread.id}>
      {thread.settled && (
        <button type="button" aria-expanded={unfolded} aria-label={VIEW.showSettled(at)} onClick={() => setUnfolded(!unfolded)} className="flex min-h-9 w-full cursor-default items-center gap-2 rounded-lg px-3 text-left text-ui-sm text-fg-muted outline-focus -outline-offset-2 hover:bg-bg-hover focus-visible:outline-2">
          <span className="shrink-0">{VIEW.settled}</span>
          <span className="min-w-0 flex-1 truncate">{first!.body.replace(/\s+/g, ' ')}</span>
          <ChevronDownIcon className={`size-3.5 text-fg-faint ${unfolded ? '' : '-rotate-90'}`} />
        </button>
      )}
      {open && (
        <>
          <Head at={first!.at}>
            <b className="font-semibold text-fg">{first!.author ?? VIEW.someone}</b> <code className="font-mono text-code text-fg-muted" title={at}>{at}</code>
            {thread.outdated && <span className="text-fg-faint"> {VIEW.outdated}</span>}
          </Head>
          <Body words={first!.body} url={first!.url} />
          {rest.map((remark) => <Reply key={remark.id} remark={remark} />)}
          {thread.more > 0 && <p className="m-0 px-3 pb-2.5 text-ui-sm"><button type="button" className={LINK} onClick={() => void openPull(view)}>{VIEW.moreReplies(thread.more)}</button></p>}
          <footer className={FOOT}>
            {replying ? (
              <div className="min-w-0 flex-1">
                <Say
                  autoFocus
                  draft={draftKey(pull, thread.id)}
                  label={VIEW.replyLabel}
                  placeholder={VIEW.replyField}
                  toSession={(words) => ({ about: 'reply', words, to: `${at}\n${thread.remarks.at(-1)!.author ?? VIEW.someone} wrote:\n${thread.remarks.at(-1)!.body}` })}
                  toGitHub={(body) => ({ act: 'reply', pull, thread: thread.id, body })}
                  onPosted={() => setReplying(false)}
                />
              </div>
            ) : (
              <>
                {!thread.settled && <button type="button" onClick={() => send({ about: 'comment', words: thread.remarks.map(({ author, body }) => (rest.length === 0 ? body : `${author ?? VIEW.someone}: ${body}`)).join('\n\n'), author: first!.author, path: thread.path, line: thread.line })} className={SECONDARY}>{VIEW.sendToSession}</button>}
                {thread.canSettle && <button type="button" onClick={settle} className={SECONDARY}>{thread.settled ? VIEW.unsettle : VIEW.markSettled}</button>}
                {thread.canReply && <button type="button" onClick={() => setReplying(true)} className={SECONDARY}>{VIEW.reply}</button>}
              </>
            )}
          </footer>
        </>
      )}
    </article>
  );
}
