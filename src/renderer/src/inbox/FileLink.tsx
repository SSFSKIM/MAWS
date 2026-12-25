// A file a message links, opened as the session's own chat opens it: beside that chat, or with Command in the main area.
import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { FILE_LINK } from '../messages/MessageFileLink';
import { registeredActions } from '../transcript/view/registry';

/** The session that said it. */
export const Teller = createContext<AppSessionId | null>(null);

export function FileLink({ path, line, children }: { path: string; line?: number; children?: ReactNode }) {
  const teller = useContext(Teller);
  const press = (event: MouseEvent) => {
    event.preventDefault(); // a picture may stand inside another link, which its own press must not follow
    event.stopPropagation();
    registeredActions().openFile(path, line, teller, { main: event.metaKey });
  };
  return (
    <button type="button" title={path} onClick={press} className={FILE_LINK}>
      {children}
    </button>
  );
}
