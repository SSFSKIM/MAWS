// A scope of attached files (the Task Board's B7, §35, Y31): the files drawn inside it share one read each, and every
// read is released when it ends. A surface keys it by what it shows (the board, by the task its card draws), so a card
// left for another releases what it read; a file drawn outside any scope keeps a read of its own for its own life.
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FileLoads, type FileLoad } from './loads';

const ScopeContext = createContext<FileLoads | null>(null);

// Released when the scope ends; StrictMode's second mount asks again what it needs
function useOwnLoads(): FileLoads {
  const [loads] = useState(() => new FileLoads());
  useEffect(() => () => loads.release(), [loads]);
  return loads;
}

/** The files drawn inside share their reads, all released when it unmounts. */
export function AttachedFileScope({ children }: { children: ReactNode }) {
  const loads = useOwnLoads();
  return <ScopeContext.Provider value={loads}>{children}</ScopeContext.Provider>;
}

/** The scope's loads, or the caller's own where it stands in none. */
export function useFileLoads(): FileLoads {
  const scope = useContext(ScopeContext);
  const own = useOwnLoads();
  return scope ?? own;
}

/** A file's load in `loads`, as it changes. */
export function useFileLoad(loads: FileLoads, id: string): FileLoad {
  return useSyncExternalStore(loads.subscribe, () => loads.loadOf(id));
}
