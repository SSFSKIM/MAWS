// The field under a project's list. It starts no session itself: it opens a new chat in the project with the words
// already in its composer, where the model, the folder and the rest are chosen as for any other.
import { useState } from 'react';
import { ipc } from '../ipc/client';
import { newChat, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { registrySpawnTarget } from '../sidebar/registry-new-chat';
import { prefillComposer } from '../stores/composer';
import { useMachines } from '../stores/machines';
import { localProjectOfSet, selectOrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { CHATS, type GroupKey } from '../triage/places';
import { useGroupNames } from '../triage/use-places';
import { NamedGlyph } from '../ui/glyph';
import { LIST } from './copy';
import { isProject } from './grid';
import { SendIcon } from './icons';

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
  const [text, setText] = useState('');
  if (!can || (!isProject(project) && project !== CHATS)) return null; // another machine's sessions of no project start none here

  const label = project === CHATS ? LIST.startChat : LIST.start(name);
  const start = async () => {
    const id = await newChat(isProject(project) ? { row: project } : {});
    if (id !== null && text.trim() !== '') prefillComposer(id, { text });
  };
  return (
    <div data-new-session className="shrink-0 px-6 pt-2 pb-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
        className="mx-auto flex min-h-12 w-full max-w-(--measure) items-end gap-2 rounded-2xl bg-bg-raised py-2 pr-2 pl-4 shadow-(--shadow-composer)"
      >
        {reachable ? (
          <>
            <textarea
              rows={1}
              value={text}
              aria-label={label}
              placeholder={label}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void start();
              }}
              className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none self-center bg-transparent text-prose text-fg outline-none placeholder:text-fg-faint"
            />
            <NamedGlyph label={LIST.startNow} type="submit" className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-fg text-bg outline-focus hover:bg-fg-muted focus-visible:outline-2 focus-visible:outline-offset-2">
              <SendIcon />
            </NamedGlyph>
          </>
        ) : (
          <p className="m-0 self-center text-fg-muted">{LIST.startNowhere}</p>
        )}
      </form>
    </div>
  );
}
