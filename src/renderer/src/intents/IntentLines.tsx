// RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): the lines of a session's messages that are not in its
// conversation yet, or did not go: above the composer, in the look of the stack of waiting messages, one for each, with
// its words, what is known of it, and what the person can do. A line goes in the same pass in which the conversation or
// the stack draws the message's own row.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { CANCEL_LOST_WORDS, lineButtons, lineWords, wordlessLabel, type LineButton } from '@shared/intent/words';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { useComposerStore } from '../stores/composer';
import { linesOf, useIntents } from '../stores/intents';
import { useQueueStore } from '../stores/queue';
import { useTranscriptStore } from '../stores/transcript';
import { boxed, cancelMessage, dismissMessage, editMessage, sendMessageAgain, takeWords, waitForMachine, type Give } from './again';
import { rowShown } from './shown';
import { plainText, waitedText, wordsIn } from './words';

const LABELS: Record<Exclude<LineButton, 'wait'>, string> = { cancel: 'Cancel', again: 'Send again', resume: 'Resume & send', send: 'Send', edit: 'Edit', dismiss: 'Dismiss' };
const labelOf = (button: LineButton, machine: string | null): string => (button === 'wait' ? `Send when ${machine} is back` : LABELS[button]);
const BUTTON = 'shrink-0 rounded-sm px-1.5 py-0.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint';

/** The session's lines as they stand, those whose message has its own row left out. */
export function useLines(appSessionId: AppSessionId): readonly Intent[] {
  const lines = useIntents(useShallow((s) => linesOf(s, appSessionId)));
  const queue = useQueueStore((s) => (lines.length === 0 ? undefined : s.bySession.get(appSessionId))); // no line, nothing to compare
  const drawn = useTranscriptStore((s) => lines.filter((line) => rowShown(line, s, queue)).map((line) => line.id).join(' '));
  return useMemo(() => {
    const own = new Set(drawn.split(' '));
    return lines.filter((line) => !own.has(line.id));
  }, [lines, drawn]);
}

export interface IntentLinesProps {
  appSessionId: AppSessionId;
  client?: MawsBridge;
  give?: Give; // where Edit and Cancel put words this surface's own field sent; the session's box otherwise
  // How a message of this surface goes again where the session's port can't take it: its own way, which asks for the
  // words (`take`, null: another took them) once it is free to send them, and does nothing while it isn't. Only plain
  // words can go that way. Null: it can't be sent from here at all.
  resend?: ((take: () => Promise<string | null>) => void) | null;
  away?: true; // the conversation isn't drawn beside it: no row is waited for, and a message is over once its session has it
  repliesOnly?: true; // a hover card has room for its own replies; it says “Sent” as soon as one lands
  boxless?: true; // nothing here takes words back: what did not go can be let go instead of edited
}

export function IntentLines({ appSessionId, client = ipc, give, resend, boxless, away, repliesOnly }: IntentLinesProps) {
  const all = useLines(appSessionId);
  const lines = !away && !repliesOnly ? all : all.filter((line) => {
    if (line.stands === 'landed') return false;
    if (!repliesOnly) return true;
    const words = wordsIn(line);
    return words?.from === 'content' && words.options.origin === 'reply';
  });
  if (lines.length === 0) return null;
  return (
    <section aria-label="Messages being sent" className="flex flex-col overflow-hidden rounded-lg border border-border bg-bg-raised text-ui">
      <ul className="m-0 flex max-h-72 list-none flex-col overflow-y-auto p-0">
        {lines.map((line) => (
          <Line key={line.id} line={line} client={client} give={give} resend={resend} boxless={boxless} />
        ))}
      </ul>
    </section>
  );
}

/**
 * A session's lines at the foot of what stands in its pane's place, where there is no composer to draw them above. A
 * message that waits goes by itself whether or not its session can be drawn, so it is said, and can be stopped, there too.
 * No Edit: nothing there would show the words.
 */
export function LinesAtFoot({ appSessionId }: { appSessionId: AppSessionId }) {
  return (
    <div className="thread-column max-h-1/2 shrink-0 overflow-y-auto has-[>section]:pb-4" /* in a short pane what stands there keeps half */>
      <IntentLines appSessionId={appSessionId} boxless />
    </div>
  );
}

export function LinesUnder({ appSessionId, children }: { appSessionId: AppSessionId; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{children}</div>
      <LinesAtFoot appSessionId={appSessionId} />
    </div>
  );
}

function Line({ line, client, give, resend, boxless }: { line: Intent; client: MawsBridge } & Pick<IntentLinesProps, 'give' | 'resend' | 'boxless'>) {
  const [open, setOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const mounted = useRef(true);
  const tooLate = useIntents((s) => s.tooLate.has(line.id));
  const now = useNow();
  const said = tooLate ? CANCEL_LOST_WORDS : lineWords(line, now);
  const words = wordsIn(line);
  const plain = words === null ? null : plainText(words);
  const text = line.text === null ? wordlessLabel(line.pressedAt) : line.text;
  const toggle = () => setOpen((o) => !o);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  // a line that goes with the keyboard in it leaves it to the session's box
  useLayoutEffect(() => {
    const element = row.current;
    return () => {
      if (element?.contains(document.activeElement)) useComposerStore.getState().focusTargets.get(line.to as AppSessionId)?.focusEditor();
    };
  }, [line.to]);

  const again = async (resume?: true) => {
    if (typeof resend !== 'function') return sendMessageAgain(client, line, resume);
    resend(async () => {
      if (!(await takeWords(client, line))) return null;
      boxed(client, line);
      return plain;
    });
  };
  const acts: Record<LineButton, () => Promise<void>> = {
    cancel: () => cancelMessage(client, line, give),
    edit: () => editMessage(client, line, give),
    dismiss: () => dismissMessage(client, line),
    again: () => again(),
    resume: () => again(true), // RW10 G2
    send: () => again(),
    wait: () => waitForMachine(client, line),
  };
  const run = (act: () => Promise<void>) => {
    setActing(true);
    void act().finally(() => mounted.current && setActing(false));
  };
  // what this surface can send from here, now or later
  const sends = resend === undefined || (resend !== null && plain !== null);
  const wait = !line.waitable ? 'main' : !sends ? 'surface' : waitedText(line) === null ? 'not-plain-text' : 'offered';
  const buttons = lineButtons(line, wait === 'offered')
    .map((button) => (button === 'edit' && boxless ? 'dismiss' : button))
    .filter((button) => (button !== 'again' && button !== 'resume' && button !== 'send') || sends)
    .filter((button) => button !== 'cancel' || !tooLate);
  const failed = line.stands === 'not-sent' || line.stands === 'unknown' || line.stands === 'asks';
  const rests = line.stands === 'taken' || line.stands === 'waits';
  const drawn = (
    <span data-row-text title={text} onClick={toggle} className={`min-w-0 cursor-default ${failed ? '' : 'grow-[1000] basis-64'} ${line.text === null ? 'text-fg-muted' : 'text-fg'} ${open ? 'whitespace-pre-wrap break-words' : 'line-clamp-2 break-words' /* as the queue's row */}`}>
      {text}
    </span>
  );
  const controls = buttons.map((button) => (
    <button key={button} type="button" className={BUTTON} disabled={acting} onClick={() => run(acts[button])}>
      {labelOf(button, line.machine)}
    </button>
  ));
  return (
    <li
      ref={row}
      data-intent={line.id}
      data-stands={line.stands}
      data-wait={wait}
      data-open={open}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
        event.preventDefault();
        toggle();
      }}
      className={`flex min-w-0 px-2.5 py-1.5 outline-accent focus-visible:outline-2 ${failed ? 'border-l-2 border-warning bg-bg-hover' : 'items-start gap-2'}`}
    >
      {!failed && <span aria-hidden className={`mt-1 size-3 shrink-0 rounded-full border border-border-strong ${rests ? '' : 'animate-spin border-t-accent'}`} />}
      {/* what is said stands at the end of the words' own line; under them where it did not go, or is too long for that */}
      <div className={`flex min-w-0 flex-1 ${failed ? 'flex-col gap-1' : 'flex-wrap items-start gap-x-2 gap-y-0.5'}`}>
        {drawn}
        <div className={`flex max-w-full items-center gap-1 ${failed ? 'flex-wrap' : 'mt-px grow'}`}>
          {/* one element whatever it says, so a reader hears it change */}
          <span role="status" className={`min-w-0 flex-1 break-words text-ui-sm ${failed ? 'text-warning' : 'text-fg-muted'}`}>
            {said}
          </span>
          {controls}
        </div>
      </div>
    </li>
  );
}

/** What a surface with no lines of its own says of a message its line has: that line's sentence; how it left, once it has. */
export function useSaidOf(id: string | null): { said: string } | 'landed' | 'gone' {
  const intent = useIntents((s) => (id === null ? undefined : s.intents.get(id)));
  const now = useNow();
  const [landed, setLanded] = useState<string | null>(null);
  if (intent?.stands === 'landed' && landed !== intent.id) setLanded(intent.id);
  if (intent === undefined || intent.hidden) return id !== null && landed === id ? 'landed' : 'gone';
  return intent.stands === 'landed' ? 'landed' : { said: lineWords(intent, now) };
}
