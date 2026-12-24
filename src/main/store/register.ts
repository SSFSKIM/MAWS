// `org.store.*`'s handlers (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 2, "Window to main") over
// the app's one client of the store (./store.ts), which emits `org.store.changed` itself.
import type { MainHandler } from '../ipc/router';
import type { Store } from './store';

type StoreCommand = 'org.store.read' | 'org.store.press' | 'org.store.again' | 'org.store.cancel' | 'org.store.file' | 'org.store.told' | 'org.store.note' | 'org.store.upload';

export function registerStoreHandlers(deps: { register<N extends StoreCommand>(name: N, handler: MainHandler<N>): void; store: Store }): void {
  const { register, store } = deps;
  register('org.store.read', () => store.held());
  register('org.store.press', (act) => store.press(act));
  register('org.store.again', ({ press }) => store.again(press));
  register('org.store.cancel', ({ machine, press }) => store.cancel(machine, press));
  register('org.store.file', (input) => store.file(input));
  register('org.store.told', ({ press }) => store.told(press));
  register('org.store.note', ({ press, note }) => store.note(press, note));
  register('org.store.upload', ({ machine, content }) => store.upload(machine, content));
}
