// What a session waits with that is on no sheet of its, to be settled where it stands: a question asked by another way,
// with its own Send; or a request only the session itself can settle, one line with the way to it.
//
// A card does not shrink while it is in sight unless the person is at work in it: what was asked in it can be answered
// elsewhere, and what stands under it is being read.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { AttentionId } from '@shared/graph/ids';
import { useNow } from '../app/use-now';
import { openAtRequest } from '../attention/navigation';
import { CardButton, TONE_CLASS } from '../request-card/controls';
import { ageOf } from '../task-board/words';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { AskWaiting } from './AskWaiting';
import { INBOX } from './copy';
import type { AskItem, StoppedItem } from './model';

interface CardProps<T> {
  item: T;
  settled: boolean; // it waits no more, and stands where it stood
}

export function WaitingCard({ item, settled, onSent }: CardProps<StoppedItem | AskItem> & { onSent?(): void }) {
  const card = useRef<HTMLLIElement>(null);
  useFloor(card);
  return (
    <li ref={card} data-inbox-item={item.id} data-inbox-kind={item.kind} data-settled={settled ? '' : undefined} className="min-w-0 rounded-md border border-border bg-bg-raised p-3 focus-within:border-border-strong data-settled:border-dashed data-settled:bg-transparent">
      {item.kind === 'ask' && item.asks !== null ? (
        <AskWaiting item={{ ...item, asks: item.asks }} settled={settled} onSent={onSent} aside={<Age since={item.since} />} line={(said) => <Stopped item={item} settled={settled} said={said} />} />
      ) : (
        <Stopped item={item} settled={settled} />
      )}
    </li>
  );
}

const AT_WORK_MS = 1_000;

/** Keeps the height the card had when it would grow smaller in sight, unless the person has just acted in it or types in it. */
function useFloor(card: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return;
    let height = element.offsetHeight;
    let inSight = false;
    let pressed = Number.NEGATIVE_INFINITY;
    const press = () => void (pressed = performance.now());
    const free = () => {
      element.style.minHeight = '';
      height = element.offsetHeight;
    };
    const size = new ResizeObserver(() => {
      const now = element.offsetHeight;
      const atWork = performance.now() - pressed < AT_WORK_MS || element.contains(document.activeElement);
      if (now < height && inSight && !atWork) return void (element.style.minHeight = `${height}px`);
      height = now;
    });
    const sight = new IntersectionObserver(([entry]) => {
      inSight = entry?.isIntersecting === true;
      if (!inSight) free();
    });
    size.observe(element);
    sight.observe(element);
    element.addEventListener('pointerdown', press);
    return () => {
      size.disconnect();
      sight.disconnect();
      element.removeEventListener('pointerdown', press);
    };
  }, [card]);
}

function Age({ since }: { since: number }) {
  const now = useNow();
  return since <= 0 ? null : <span className="shrink-0 text-ui-sm text-fg-muted tabular-nums">{ageOf(new Date(since).toISOString(), now)}</span>;
}

/** `said`: how it was settled, where that is known. */
function Stopped({ item, settled, said = null }: CardProps<StoppedItem | AskItem> & { said?: string | null }) {
  const open = () => openAtRequest(item.session, item.request as AttentionId | null);
  let end: ReactNode = <CardButton data-sheet-entry="" className="text-ui-sm" aria-label={INBOX.openSession(item.title)} onClick={open}>{INBOX.open}</CardButton>;
  if (settled) end = <span className="shrink-0 text-ui-sm text-fg-muted">{said ?? INBOX.settled.stopped}</span>;
  return (
    // one of the places the sheet's keys go to (../sheet/keys.tsx)
    <div data-sheet-step="" tabIndex={-1} className="flex min-w-0 items-start gap-2 rounded-sm outline-accent focus-visible:outline-2 focus-visible:outline-offset-4">
      <span className={`flex h-7 shrink-0 items-center ${settled ? 'text-fg-faint' : TONE_CLASS[item.tone]}`}><AttentionSymbol char={item.char} className="size-4" /></span>
      <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <p className={`m-0 line-clamp-3 min-w-0 flex-[999_1_16rem] wrap-anywhere ${settled ? 'text-fg-muted' : ''}`}>
          <span className="font-medium">{item.heading}</span> <span className="text-fg-muted">{item.says}{item.more > 0 && `, ${INBOX.more(item.more)}`}</span>
        </p>
        <span className="ml-auto flex shrink-0 items-center gap-3">
          <Age since={item.since} />
          {end}
        </span>
      </div>
    </div>
  );
}
