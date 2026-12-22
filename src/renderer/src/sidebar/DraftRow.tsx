// A chat not started yet that holds something of the person's (`drafts.ts`), in the same row as any session
// (`RowShell.tsx`): a pencil, its draft's first line, and Discard where a session has Snooze and Complete. A press goes to
// its space, with everything that was put beside it.
import { useWhileShown, readable } from '../app/shown';
import { discardChat } from '../keymap/actions-runtime';
import { useSetup } from '../sessions/store';
import { NamedGlyph } from '../ui/glyph';
import { CloseIcon } from '../ui/icons';
import { Mark } from '../ui/Mark';
import { SIDEBAR } from './copy';
import { formatAge } from './derive';
import { draftTitle } from './drafts';
import { SESSION_DRAG_TYPE } from './drop';
import { openRow } from './open-row';
import { RowShell, type RowProps } from './RowShell';
import { RowTitle } from './RowTitle';

const setupStore = readable(useSetup);
const DRAG = { type: SESSION_DRAG_TYPE, effect: 'copyMove' } as const;

const PencilMark = () => (
  <Mark className="size-4 text-fg-faint">
    <path d="M4 16l.8-3.2L13.2 4.4a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2L7.2 15.2 4 16Z" />
  </Mark>
);

export function DraftRow({ id, ...row }: RowProps) {
  const intent = useWhileShown(setupStore, (s) => s.intents.get(id));
  if (intent === undefined) return null;
  const title = draftTitle(intent);
  return (
    <RowShell
      {...row}
      id={id}
      kind="draft"
      title={SIDEBAR.draft(title)}
      offline={null}
      drag={DRAG}
      age={(now) => formatAge(Math.max(0, now - Date.parse(intent.updatedAt)))}
      onOpen={(how) => void openRow(id, how)}
      card={(drawn) => drawn}
      mark={<PencilMark />}
      acts={
        <NamedGlyph
          tabIndex={-1}
          label={SIDEBAR.discardDraft}
          className="-mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-active hover:text-fg focus-visible:outline-2"
          onClick={(event) => {
            event.stopPropagation();
            void discardChat(id);
          }}
        >
          <CloseIcon className="size-4" />
        </NamedGlyph>
      }
    >
      <RowTitle title={title} owners={null} offline={false} strong={false} />
    </RowShell>
  );
}
