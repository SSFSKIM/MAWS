// A scope of attached files (the Task Board's B7, §35, Y31): the files drawn inside it share one read each, and every
// read is released when it ends. A surface keys it by what it shows (the board, by the task its card draws), so a card
// left for another releases what it read; a file drawn outside any scope keeps a read of its own for its own life.
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AttachedFile } from '@shared/attached-files/kinds';
import { FileLoads, type FileLoad } from './loads';

const ScopeContext = createContext<FileLoads | null>(null);

// Released when the scope ends; StrictMode's second mount asks again what it needs
function useOwnLoads(): FileLoads {
  const [loads] = useState(() => new FileLoads());
  useEffect(() => () => loads.release(), [loads]);
  return loads;
}

/**
 * The files drawn inside share their reads, all released when it unmounts, or when `grant` changes: a surface passes what
 * allows it to read files now (the board, whether the card's read allows them), so a read the surface may no longer make
 * is ended and its bytes let go, and a grant come back reads afresh.
 */
export function AttachedFileScope({ grant, children }: { grant?: unknown; children: ReactNode }) {
  const [scope, setScope] = useState(() => ({ grant, loads: new FileLoads() }));
  if (!Object.is(scope.grant, grant)) setScope({ grant, loads: new FileLoads() }); // a new grant, a new scope
  useEffect(() => () => scope.loads.release(), [scope]);
  return <ScopeContext.Provider value={scope.loads}>{children}</ScopeContext.Provider>;
}

/** The scope's loads, or the caller's own where it stands in none. */
export function useFileLoads(): FileLoads {
  const scope = useContext(ScopeContext);
  const own = useOwnLoads();
  return scope ?? own;
}

/** A file's load in `loads`, by its id and the kind it is asked as, as it changes; none, idle. */
export function useFileLoad(loads: FileLoads, file: Pick<AttachedFile, 'id' | 'kind'> | null): FileLoad {
  const id = file?.id;
  const kind = file?.kind;
  return useSyncExternalStore(loads.subscribe, () => loads.loadOf(id === undefined || kind === undefined ? null : { id, kind }));
}
