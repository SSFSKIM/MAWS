// Where the page is (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): the route read from the
// address (src/addresses.ts), moved by the page's own links, by the browser's back and forward, and by the service
// worker, which sends an open window to a tapped notification's address (`OPEN_MESSAGE`). It is made as the page starts,
// before any sign-in, so a tap that reaches a page still at its gate is kept: the address is shown once the shell is.
//
// A lead from a channel or a thread carries where it came from in the history entry's state, never in the address
// (FV4's G3): notices and sminos write the same addresses, and a `?from=` would give one record two. The way back inside a
// record goes there where the entry holds it, else to the place's list.
import { addressOf, parseRoute, type Route } from '../addresses';
import { OPEN_MESSAGE, type OpenMessage } from '../sw/handlers';

/** The few parts of the window the router touches. */
export type RouterWindow = {
  location: { pathname: string; search: string; origin: string };
  history: { state: unknown; pushState(data: unknown, unused: string, url: string): void };
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
};

/** The service worker's side of the window: where its messages arrive. */
export type WorkerMessages = {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  startMessages?(): void;
};

/** Where an entry was reached from: the address its way back goes to, and that place's name for the trail. */
export type CameFrom = { address: string; label: string };

const cameFrom = (state: unknown): CameFrom | null => {
  const from = (state as { from?: Partial<CameFrom> } | null)?.from;
  return typeof from?.address === 'string' && from.address.startsWith('/') && typeof from.label === 'string' ? { address: from.address, label: from.label } : null;
};

export class Router {
  #route: Route;
  #from: CameFrom | null = null;
  #listeners = new Set<() => void>();
  #off: Array<() => void> = [];

  constructor(
    private readonly win: RouterWindow,
    worker: WorkerMessages | null = null,
  ) {
    this.#route = this.#read();
    this.#from = cameFrom(win.history.state);
    const onPop = () => this.#moved();
    win.addEventListener('popstate', onPop);
    this.#off.push(() => win.removeEventListener('popstate', onPop));
    if (worker !== null) {
      const onMessage = (event: { data: unknown }) => {
        const message = event.data as Partial<OpenMessage> | null;
        if (message?.type !== OPEN_MESSAGE || typeof message.url !== 'string') return;
        const url = new URL(message.url, win.location.origin);
        if (url.origin === win.location.origin) this.go(`${url.pathname}${url.search}`);
      };
      worker.addEventListener('message', onMessage);
      worker.startMessages?.();
      this.#off.push(() => worker.removeEventListener('message', onMessage));
    }
  }

  route = (): Route => this.#route;

  /** Where this entry was reached from, where a lead said so. */
  from = (): CameFrom | null => this.#from;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Moves the page to `to`, a route or an address of the page's own origin, as a new entry of its history; `from`, where
   * its way back goes, kept in the entry. */
  go = (to: Route | string, from?: CameFrom): void => {
    const address = typeof to === 'string' ? to : addressOf(to);
    const here = `${this.win.location.pathname}${this.win.location.search}`;
    if (address !== here || from !== undefined) this.win.history.pushState(from === undefined ? null : { from }, '', address);
    this.#moved();
  };

  stop(): void {
    for (const off of this.#off.splice(0)) off();
    this.#listeners.clear();
  }

  #read(): Route {
    return parseRoute(this.win.location.pathname, this.win.location.search);
  }

  #moved(): void {
    this.#route = this.#read();
    this.#from = cameFrom(this.win.history.state);
    for (const listener of [...this.#listeners]) listener();
  }
}
