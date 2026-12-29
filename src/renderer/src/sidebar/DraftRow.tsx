// A chat not started yet that holds something of the person's (`drafts.ts`), in the same row as any session
// (`RowShell.tsx`): a pencil, its draft's first line, and Discard where a session has Snooze and Complete. A press goes to
// its space, with everything that was put beside it. RW9 F2: one in a folder on another machine goes by that folder and
// its machine, as a session there does, greyed while the machine is away.
import { useWhileShown, readable } from '../app/shown';
import { addressOf } from '@shared/machine/address';
import { MachineChip } from '../app/MachineChip';
import { ipc } from '../ipc/client';
import { discardChat } from '../keymap/actions-runtime';
import { PLACE } from '../sessions/folder-words';
import { usePlaceState } from '../sessions/place-state';
import { useRemoteSpawn } from '../sessions/spawn-target';
import { useSetup } from '../sessions/store';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { NamedGlyph } from '../ui/glyph';
import { CloseIcon } from '../ui/icons';
import { Mark } from '../ui/Mark';
import { SIDEBAR } from './copy';
import { formatAge } from './derive';
import { draftName } from './drafts';
import { SESSION_DRAG_TYPE } from './drop';
import { openRow } from './open-row';
import { RowShell, type RowProps } from './RowShell';
import { RowTitle } from './RowTitle';

const setupStore = readable(useSetup);
const sessionsStore = readable(useSessions);
const spawnStore = readable(useRemoteSpawn);
const DRAG = { type: SESSION_DRAG_TYPE, effect: 'copyMove' } as const;

const PencilMark = () => (
  <Mark className="size-4 text-fg-faint">
    <path d="M4 16l.8-3.2L13.2 4.4a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2L7.2 15.2 4 16Z" />
  </Mark>
);

export function DraftRow({ id, ...row }: RowProps) {
  const intent = useWhileShown(setupStore, (s) => s.intents.get(id));
  const project = useWhileShown(sessionsStore, (s) => (intent?.projectId == null ? undefined : s.projects.get(intent.projectId)));
  const home = useMachines((s) => s.machines.get(ipc.localMachine)?.home);
  const place = usePlaceState(id);
  const target = useWhileShown(spawnStore, (s) => (place === null ? null : (s.chosen.get(id) ?? null)));
  if (intent === undefined) return null;
  const { title, words, machine } = draftName(intent, target, project, home);
  const away = place !== null && (place.is === 'away' || place.is === 'left') ? place.words : null;
  const named = machine === null ? title : PLACE.row(title, place?.name ?? machine.name);
  return (
    <RowShell
      {...row}
      id={id}
      kind="draft"
      title={SIDEBAR.draft(words === null ? named : `${named}, ${words}`)}
      offline={away}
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
      {words === null ? (
        <RowTitle title={title} owners={null} offline={away !== null} strong={false} />
      ) : (
        // the folder's name keeps its room before what was typed does
        <span className="flex min-w-0 flex-[1_1_6ch] items-center gap-[5px]">
          <span data-session-title className={`min-w-0 truncate text-ui ${away !== null ? 'text-fg-faint' : 'text-fg'}`}>{title}</span>
          <span className={`min-w-0 shrink-[1000] truncate text-ui-sm ${away !== null ? 'text-fg-faint' : 'text-fg-muted'}`}>{words}</span>
        </span>
      )}
      {machine !== null && <MachineChip address={addressOf(machine.ref, 'none')} name={machine.name} className="max-w-[40%] shrink!" />}
    </RowShell>
  );
}
