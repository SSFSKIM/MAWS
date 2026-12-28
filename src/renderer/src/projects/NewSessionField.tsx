// The field at the foot of a project's block, one line until it is written in: Enter or the arrow starts a session of the project at once (start.ts), and the small
// button beside it takes the words to the full composer, where the model, the folder and the rest are chosen.
import { ipc } from '../ipc/client';
import { useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { registrySpawnTarget } from '../sidebar/registry-new-chat';
import { useMachines } from '../stores/machines';
import { localProjectOfSet, selectOrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { CHATS, type GroupKey } from '../triage/places';
import { useGroupNames } from '../triage/use-places';
import { NamedGlyph } from '../ui/glyph';
import { PlusIcon } from '../ui/icons';
import { START } from './copy';
import { isProject } from './grid';
import { FullComposerIcon, SendIcon } from './icons';
import { openFull, startHere, useStartWords, writeStart } from './start';

export function NewSessionField({ project }: { project: GroupKey }) {
  const name = useGroupNames()(project);
  const machines = useMachines((s) => s.machines);
  const can = useSessionCreatorRegistered();
  const reachable = useSessions((s) => {
    if (!isProject(project)) return true;
    const here = localProjectOfSet(s, project, ipc.localMachine);
    if (here !== undefined && !here.hidden) return true;
    const registered = selectOrgIndex(s, ipc.localMachine).orgs.get(project)?.registry;
    return registered !== undefined && registrySpawnTarget(registered, machines) !== null;
  });
  const { value } = useStartWords(project);
  if (!can || (!isProject(project) && project !== CHATS)) return null; // another machine's sessions of no project start none here

  const label = project === CHATS ? START.startChat : START.start(name);
  const glyphs = `size-7 shrink-0 items-center justify-center rounded-sm outline-focus focus-visible:outline-2 ${value === '' ? 'hidden group-focus-within/start:inline-flex' : 'inline-flex'}`;
  return (
    <div data-new-session className="px-0.5 pt-1.5 pb-0.5">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void startHere(project);
        }}
        className="group/start flex min-h-8 min-w-0 items-center gap-2 rounded-md bg-bg-hover pr-0.5 pl-2.5 text-fg-faint outline-border-strong focus-within:bg-bg-raised focus-within:outline"
      >
        <PlusIcon className="size-3.5 shrink-0" />
        {reachable ? (
          <>
            <textarea
              rows={1}
              value={value}
              aria-label={label}
              placeholder={label}
              onChange={(event) => writeStart(project, event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void startHere(project);
              }}
              className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-ui text-fg outline-none placeholder:text-fg-faint"
            />
            <NamedGlyph label={START.startFull} onClick={() => void openFull(project)} className={`${glyphs} text-fg-muted hover:bg-bg-hover hover:text-fg`}>
              <FullComposerIcon />
            </NamedGlyph>
            <NamedGlyph label={START.startNow} shortcut="↩" type="submit" unavailable={value.trim() === '' ? START.nothing : null} className={`${glyphs} text-fg hover:bg-bg-hover`}>
              <SendIcon />
            </NamedGlyph>
          </>
        ) : (
          <p className="m-0 py-1.5 text-ui-sm">{START.startNowhere}</p>
        )}
      </form>
    </div>
  );
}
