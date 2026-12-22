// A surface's memory kept as the real surfaces keep it (the page's board store, the app's task-board store): outside
// the board, each update applied at once to the memory as it stands, before `apply` returns (TaskBoardProps'
// `onMemory`). `before`, where a test sets it, is handed each update before it is applied, to make another change reach
// the memory first.
import { useSyncExternalStore } from 'react';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../memory';

type Update = (memory: BoardMemory) => BoardMemory;

export interface KeptMemory {
  get(): BoardMemory;
  apply(update: Update): void;
  subscribe(listener: () => void): () => void;
  before: ((update: Update) => void) | null;
}

export function keptMemory(initial: BoardMemory = EMPTY_BOARD_MEMORY): KeptMemory {
  let memory = initial;
  const listeners = new Set<() => void>();
  const kept: KeptMemory = {
    get: () => memory,
    apply(update) {
      kept.before?.(update);
      const next = update(memory);
      if (next === memory) return;
      memory = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    before: null,
  };
  return kept;
}

/** The kept memory as a component reads it. */
export const useKeptMemory = (kept: KeptMemory): BoardMemory => useSyncExternalStore(kept.subscribe, kept.get);
