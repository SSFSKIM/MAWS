// What makes the harness's hosts answer (the hosted store's H7, M5): a press, a Send again or a Take back a host takes,
// and each step the spec runs (the hub's answer, a copy that moved), redraws the scene with its parts handed afresh, as a
// surface does when its copy or a host's presses move. The spec reaches a scene through `window.h7`.
import { useSyncExternalStore } from 'react';

declare global {
  interface Window {
    h7: {
      /** Runs one of the scene's named steps: what the hub or the copy does next. */
      step(name: string): void;
      /** Goes back to the list with no card chosen, as a surface's Back does on a narrow board. */
      list(): void;
    };
  }
}

let version = 0;
const listeners = new Set<() => void>();

/** Redraws the scene. */
export function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

let drawn: { version: number; value: unknown } | null = null; // one scene a page

/** What `build` reads of the scene's state, read again at each change: a new value then, the same one between. */
export function useScene<T>(build: () => T): T {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => {
      if (drawn?.version !== version) drawn = { version, value: build() };
      return drawn.value as T;
    },
  );
}

const steps = new Map<string, () => void>();
let toList: () => void = () => {};

/** The scene's steps, which the spec runs by name. */
export function setSteps(named: Record<string, () => void>): void {
  steps.clear();
  for (const [name, step] of Object.entries(named)) steps.set(name, step);
}

/** How the scene goes back to its list. */
export function setList(list: () => void): void {
  toList = list;
}

window.h7 = {
  step(name) {
    const step = steps.get(name);
    if (step === undefined) throw new Error(`no step ${name} in this scene`);
    step();
    changed();
  },
  list: () => toList(),
};

type Answers = { press: (...args: never[]) => Promise<unknown>; again: (press: string) => void; cancel: (press: string) => void };

/** A host whose every press, Send again and Take back redraws the scene once it settles: a Send again once its retry has
 *  had its answer, which is when the press's standing moves (unknown to waiting, or unknown still). */
export function answering<Host extends Answers & { fixture: { settled(): Promise<void> } }>(host: Host): Host {
  const { press, again, cancel } = host; // the fixtures' members are their own, read through no `this`
  const redrawing: Answers = {
    press: async (...args) => {
      const pressed = await press(...args);
      changed();
      return pressed;
    },
    again: (key) => {
      again(key);
      void host.fixture.settled().then(changed);
    },
    cancel: (key) => {
      cancel(key);
      changed();
    },
  };
  return Object.assign(host, redrawing);
}
