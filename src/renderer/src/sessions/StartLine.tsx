// RW9 F6: what became of a New chat's Send on another machine, above its box (./start-chat.ts, ../stores/starts.ts): the
// same in every window that shows the chat, after a reload and after a quit. And above the box of a chat that started
// without its first message, that it wasn't sent.
import type { AppSessionId } from '@shared/graph/ids';
import type { ChatStart } from '@shared/ipc/schema/intent';
import type { MachineRef } from '@shared/machine/ref';
import { useSilentWords } from '../app/machine-mark';
import { elsewhereFor, reasonOf } from '../ipc/place';
import { useChatStart } from '../stores/starts';
import { CloseIcon } from '../ui/icons';
import { openDialog } from './dialogs';
import { folderNotice } from './folder-words';
import { refusedWords, SPAWN_WORDS, spawnErrorWords, stricterMode } from './remote-spawn';
import { dropUnsent, modeOfStart, startsAtHome, useUnsent } from './start-chat';

export const START_WORDS = {
  away: (machine: string) => `It isn’t known yet whether the chat started on ${machine}. If it did, your message waits for your Send`,
  unreached: (why: string) => `Not started: ${why}`,
  folder: (title: string, detail?: string) => `Not started. ${title}${/[?.]$/.test(title) ? '' : '.'}${detail === undefined ? '' : ` ${detail}`}`,
  unknown: (machine: string) => `Couldn’t find out whether the chat started on ${machine}. Look there first: starting another may leave two`,
  again: 'Try again',
  unsent: (machine: string, why: string | null) => `The chat started on ${machine}, and your message wasn’t sent${why === null ? '' : `: ${why}`}`,
} as const;

const NONE = '' as MachineRef;
interface Said { words: string; act?: { label: string; run(): void } }

function said(tab: AppSessionId, start: ChatStart, retry: () => void, anew: () => void, mode: string, stricter: (refused: string) => void, silent: string): Said | null {
  const { name, stands, why } = start;
  if (stands === 'going') return { words: start.cut ? START_WORDS.away(name) : start.asking ? SPAWN_WORDS.checking(name) : SPAWN_WORDS.starting(name) };
  if (stands === 'started') return { words: SPAWN_WORDS.starting(name) }; // its tab is about to be the chat's
  if (stands === 'unknown') return { words: START_WORDS.unknown(name), act: { label: SPAWN_WORDS.startNew(name), run: anew } };
  if (why === null) return null;
  const { from, reason } = why;
  if (from === 'folder') {
    // one that keeps Send closed is the place's line to say (./start-chat.ts, `connectStarts`)
    const { title, detail } = folderNotice(reasonOf(reason), name, silent);
    return { words: START_WORDS.folder(title, detail), act: { label: START_WORDS.again, run: retry } };
  }
  const home = startsAtHome(tab);
  if (from === 'machine' && reason === 'untrusted') {
    const target = elsewhereFor(tab);
    const review = () => target !== null && openDialog({ kind: 'remoteSetup', request: { kind: 'trust', tab, target, then: retry } });
    return { words: home ? SPAWN_WORDS.untrustedHome(name) : SPAWN_WORDS.untrusted(name), act: { label: SPAWN_WORDS.reviewTrust, run: () => void review() } };
  }
  const words =
    from === 'machine' ? refusedWords(reason, name, home)
    : reason === 'offline' || reason === 'not-sent' ? START_WORDS.unreached(silent)
    : spawnErrorWords({ code: 'internal', message: why.words ?? SPAWN_WORDS.refused(name, reason), issues: { refusal: reason } }, name, home);
  const refused = from === 'link' && reason === 'ceiling' ? (modeOfStart(start.message) ?? mode) : null;
  const to = refused === null ? null : stricterMode(refused, mode);
  return { words, act: refused === null || to === null ? { label: START_WORDS.again, run: retry } : { label: SPAWN_WORDS.startIn(to), run: () => stricter(refused) } };
}

const button = 'shrink-0 rounded-sm px-1 font-medium text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

/** `retry`: the box's Send; `anew`: the same, though the last start's end isn't known; `mode`: the chat's now; `stricter`: in one stricter than the one its machine refused. */
export function StartLine({ appSessionId, retry, anew, mode, stricter }: { appSessionId: AppSessionId; retry(): void; anew(): void; mode: string; stricter(refused: string): void }) {
  const start = useChatStart(appSessionId);
  const silent = useSilentWords(start?.machine ?? NONE, start?.name ?? '');
  const line = start === null ? null : said(appSessionId, start, retry, anew, mode, stricter, silent);
  if (line === null) return null;
  return (
    <div role="status" aria-label="Starting" className="m-0 flex items-start gap-2 text-ui-sm text-fg-muted">
      <span className="min-w-0 flex-1 wrap-anywhere">{line.words}</span>
      {line.act && (
        <button type="button" className={button} onClick={line.act.run}>
          {line.act.label}
        </button>
      )}
    </div>
  );
}

export function UnsentLine({ appSessionId }: { appSessionId: AppSessionId }) {
  const unsent = useUnsent((s) => s.unsent.get(appSessionId) ?? null);
  if (unsent === null) return null;
  return (
    <div role="status" aria-label="Your message" className="m-0 flex items-start gap-2 text-ui-sm text-fg-muted">
      <span className="min-w-0 flex-1 wrap-anywhere">{START_WORDS.unsent(unsent.machine, unsent.why)}</span>
      <button type="button" aria-label="Dismiss" className="-my-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2" onClick={() => dropUnsent(appSessionId)}>
        <CloseIcon className="size-4" />
      </button>
    </div>
  );
}
