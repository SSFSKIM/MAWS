// The first question about a pull request: can it be merged, and if not, what is in the way. Each line says one fact
// GitHub gave with its way forward, and the last one holds the merge. A merge is offered only for GitHub's own word.
import { DropdownMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import type { MergeMethod, PullQuestion } from '@shared/ipc/schema/pulls';
import { PRIMARY, SECONDARY } from '../sessions/ui';
import { CheckIcon, ChevronDownIcon, CloseIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { act } from './acts';
import { TOLD, VIEW } from './copy';
import { CommentIcon, PullIcon, WaitIcon } from './icons';
import { MENU_BOX, MENU_ITEM, MENU_RULE } from './menu-looks';
import { TONE, usePullUi } from './parts';
import { AskSheet } from './sheets';
import { canArm, countChecks, type Tone } from './standing';
import { showPart } from './store';

const G = VIEW.gate;

function Line({ tone, icon, words, small, children }: { tone: Tone; icon: ReactNode; words: string; small?: string | null; children?: ReactNode }) {
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border py-1.5 pr-2.5 pl-3.5 first:border-t-0">
      <span className={`${TONE[tone]} grid size-4 shrink-0 place-items-center`}>{icon}</span>
      <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
        {words}
        {small != null && small !== '' && <small className="block text-ui-sm text-fg-muted">{small}</small>}
      </span>
      {children}
    </div>
  );
}

const Send = ({ onClick }: { onClick(): void }) => <button type="button" onClick={onClick} className={SECONDARY}>{VIEW.sendToSession}</button>;

export function Gate() {
  const { place, view, send } = usePullUi();
  const { verdict, conflicts, base, unsettled, missing } = view;
  if (view.state === 'merged' || view.state === 'closed') return <Ended />;
  const { failed, running, done } = countChecks(view.checks);
  const all = view.checks.length;
  const first = failed[0];
  const free = first !== undefined && !first.required; // the required ones come first, so none of these is
  const talk = () => showPart(place, 'talk');
  return (
    <section aria-label={G.label} className="mt-4 mb-5 overflow-hidden rounded-lg border border-border bg-bg-raised">
      {missing.includes('checks') ? (
        <Line tone="warn" icon={<WaitIcon className="size-4" />} words={VIEW.checks.unread} />
      ) : first !== undefined ? (
        <Line tone={free ? 'warn' : 'bad'} icon={<CloseIcon className="size-4" />} words={VIEW.checks.failed(failed.length, all)} small={[`${first.name}${first.summary === null ? '' : `: ${first.summary}`}`, free ? VIEW.checks.notRequired : null].filter(Boolean).join('. ')}>
          <Send onClick={() => send({ about: 'check', name: first.name, summary: first.summary })} />
        </Line>
      ) : running > 0 ? (
        <Line tone="quiet" icon={<QuietSpinner label={VIEW.checkState.running} />} words={VIEW.checks.running} small={VIEW.checks.done(done, all)} />
      ) : all > 0 ? (
        <Line tone="good" icon={<CheckIcon className="size-4" />} words={VIEW.checks.passed(all)} />
      ) : (
        <Line tone="quiet" icon={<CheckIcon className="size-4" />} words={VIEW.checks.none} />
      )}
      {conflicts === 'some' ? (
        <Line tone="warn" icon={<CloseIcon className="size-4" />} words={VIEW.conflicts.some(base)} small={VIEW.conflicts.why}><Send onClick={() => send({ about: 'conflict', base })} /></Line>
      ) : conflicts === 'none' ? (
        <Line tone="good" icon={<CheckIcon className="size-4" />} words={VIEW.conflicts.none(base)} />
      ) : (
        <Line tone="quiet" icon={<WaitIcon className="size-4" />} words={VIEW.conflicts.computing} />
      )}
      {verdict.state === 'behind' && <Line tone="warn" icon={<WaitIcon className="size-4" />} words={VIEW.behind(base)} small={VIEW.behindWhy(base)}><Send onClick={() => send({ about: 'behind', base })} /></Line>}
      {verdict.review !== null && (
        <Line tone={verdict.review === 'changes' ? 'warn' : 'quiet'} icon={<CommentIcon className="size-4" />} words={VIEW.review[verdict.review]}>
          {verdict.review === 'changes' && <button type="button" onClick={talk} className={SECONDARY}>{VIEW.read}</button>}
        </Line>
      )}
      {unsettled > 0 && (
        <Line tone="warn" icon={<CommentIcon className="size-4" />} words={VIEW.unsettled(unsettled)} small={view.settleFirst ? VIEW.settleFirst : VIEW.settleFree}>
          <button type="button" onClick={talk} className={SECONDARY}>{VIEW.read}</button>
        </Line>
      )}
      <Merge />
    </section>
  );
}

function Ended() {
  const { view } = usePullUi();
  const merged = view.state === 'merged';
  return (
    <section aria-label={VIEW.gate.label} className="mt-4 mb-5 rounded-lg border border-border bg-bg-raised">
      <Line tone={merged ? 'info' : 'bad'} icon={<PullIcon className="size-4" />} words={merged ? G.merged(view.base) : G.closed}>
        {!merged && view.can.edit && <button type="button" onClick={() => void act({ act: 'reopen', pull: { repository: view.repository, number: view.number } }, TOLD.reopened)} className={SECONDARY}>{VIEW.reopen}</button>}
      </Line>
    </section>
  );
}

function Merge() {
  const { view, fresh } = usePullUi();
  const [question, setQuestion] = useState<Extract<PullQuestion, { act: 'merge' | 'arm' }> | null>(null);
  const { verdict, waiting, base, methods, queue } = view;
  const pull = { repository: view.repository, number: view.number };
  const ready = verdict.state === 'ready' && !fresh && waiting === null && methods.length > 0;
  const arms = canArm(view) && !fresh && methods.length > 0;
  const words = ((): string => {
    if (waiting?.kind === 'queued') return G.queued(waiting.position);
    if (waiting?.kind === 'armed') return [G.armed, waiting.later !== null && waiting.later > 0 ? G.later(waiting.later) : null].filter(Boolean).join(' ');
    if (view.state === 'draft') return G.draft;
    switch (verdict.state) {
      case 'ready': return G.ready(base);
      case 'computing': return G.computing;
      case 'partial': return G.partial;
      case 'forbidden': return G.forbidden;
      case 'blocked': return verdict.failing.length + verdict.running.length === 0 && verdict.review === null && !(view.settleFirst && view.unsettled > 0) ? G.held : G.notReady;
      default: return G.notReady;
    }
  })();
  const ask = (kind: 'merge' | 'arm', method: MergeMethod) => setQuestion({ act: kind, pulls: [{ ...pull, head: view.head.oid, base, method, queue }] });
  const offered = waiting === null && view.can.merge && ['ready', 'blocked', 'behind', 'conflict'].includes(verdict.state);
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-t border-border bg-bg-hover py-2.5 pr-2.5 pl-3.5">
      <span role="status" className="min-w-0 flex-1 basis-40 text-fg-muted">{words}</span>
      {view.state === 'draft' && view.can.edit && <button type="button" onClick={() => void act({ act: 'draft', pull, draft: false }, null)} className={SECONDARY}>{VIEW.markReady}</button>}
      {waiting !== null && view.can.merge && <button type="button" onClick={() => void act({ act: 'disarm', pull }, TOLD.disarmed)} className={SECONDARY}>{waiting.kind === 'queued' ? VIEW.leaveQueue : VIEW.callOff}</button>}
      {offered && (
        <span className="inline-flex">
          <button type="button" disabled={!ready} title={fresh ? G.fresh : undefined} onClick={() => ask('merge', methods[0]!)} className={`${PRIMARY} rounded-r-none`}>{queue ? VIEW.queue : VIEW.method.merge}</button>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger aria-label={VIEW.ways} disabled={!ready && !arms} className={`${PRIMARY} rounded-l-none border-l-bg/35 px-1.5`}><ChevronDownIcon className="size-3.5" /></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} aria-label={VIEW.ways} className={MENU_BOX}>
                {!queue && methods.map((method) => <DropdownMenu.Item key={method} disabled={!ready} onSelect={() => ask('merge', method)} className={MENU_ITEM}>{VIEW.method[method]}</DropdownMenu.Item>)}
                {!queue && <DropdownMenu.Separator className={MENU_RULE} />}
                <DropdownMenu.Item disabled={!arms} onSelect={() => ask('arm', methods[0]!)} className={MENU_ITEM}>{VIEW.arm}</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </span>
      )}
      {question !== null && <AskSheet question={question} view={view} onClose={() => setQuestion(null)} />}
    </div>
  );
}
