// The box under a pull request, and under one of its threads: what is written goes to the session or to GitHub, asked
// each time by two equal buttons (the owner's ruling). To the session it is put in the message box, unsent.
import { useRef, useState } from 'react';
import type { PullAct } from '@shared/ipc/schema/pulls';
import { SECONDARY } from '../sessions/ui';
import { WaitingWords } from '../ui/spinner';
import { act } from './acts';
import { TOLD, VIEW } from './copy';
import { CommentIcon, PullIcon } from './icons';
import { usePullUi } from './parts';
import type { Ask } from './quote';
import { usePulls, writeDraft } from './store';

export function Say({ draft, label, placeholder, toSession, toGitHub, autoFocus = false, onPosted }: {
  draft: string; // where what is written is kept
  label: string;
  placeholder: string;
  toSession(words: string): Ask;
  toGitHub(words: string): PullAct;
  autoFocus?: boolean;
  onPosted?(): void;
}) {
  const { send } = usePullUi();
  const words = usePulls((s) => s.drafts.get(draft) ?? '');
  const [posting, setPosting] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const written = (then: (words: string) => void) => {
    if (words.trim() === '') field.current?.focus();
    else then(words.trim());
  };
  return (
    <div className="rounded-lg border border-border-strong bg-bg-raised py-2 pr-2 pl-3 focus-within:border-focus">
      <textarea
        ref={field}
        rows={1}
        autoFocus={autoFocus}
        value={words}
        readOnly={posting}
        maxLength={65_536}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => writeDraft(draft, event.target.value)}
        className="field-sizing-content block max-h-48 min-h-6 w-full resize-none bg-transparent text-ui text-fg outline-none placeholder:text-fg-faint"
      />
      <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
        <button type="button" onClick={() => written((text) => { send(toSession(text)); })} className={`${SECONDARY} inline-flex items-center gap-1.5`}><CommentIcon className="size-3.5" />{VIEW.sendToSession}</button>
        <button
          type="button"
          aria-busy={posting || undefined}
          onClick={() => written((text) => {
            if (posting) return;
            setPosting(true);
            void act(toGitHub(text), TOLD.posted).then((done) => {
              setPosting(false);
              if (!done) return; // the words stay, for the person to send again or keep
              writeDraft(draft, '');
              onPosted?.();
            });
          })}
          className={`${SECONDARY} inline-flex items-center gap-1.5`}
        >
          <PullIcon className="size-3.5" /><WaitingWords words={VIEW.post} wait={posting ? VIEW.posting : null} />
        </button>
      </div>
    </div>
  );
}
