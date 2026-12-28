// RW6: a person's messages on their way (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): the book over its file and
// its ways, and the `intent.*` commands the windows ask it by.
import { join } from 'node:path';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandName, EventPayload } from '@shared/ipc/schema';
import type { MainHandler } from '../ipc/router';
import { IntentBook } from './book';
import { intentStore } from './store';
import { LedgerNames, wayTo, type LocalWayDeps, type RemoteWayDeps } from './ways';

export { IntentBook } from './book';
export { recordActs } from './ways';

export interface IntentsDeps {
  userData: string;
  local: MachineRef;
  remote: Omit<RemoteWayDeps, 'now'>;
  here: Omit<LocalWayDeps, 'now'>;
  register<N extends Extract<CommandName, `intent.${string}`>>(name: N, handler: MainHandler<N>): void;
  emit<N extends 'intent.changed' | 'intent.gone'>(name: N, payload: EventPayload<N>): void;
  log(line: string): void;
}

export function startIntents(deps: IntentsDeps): IntentBook {
  const now = () => Date.now();
  const here = { ...deps.here, now };
  const docs = new Map<string, unknown>(); // by record, the document last said
  const book = new IntentBook({
    store: intentStore(join(deps.userData, 'intents', 'intents.json'), deps.log),
    way: wayTo(deps.local, { ...deps.remote, now }, here, new LedgerNames(here)),
    changed: (intent) => {
      const { id, doc } = intent;
      const sameDoc = docs.has(id) && docs.get(id) === doc;
      docs.set(id, doc);
      deps.emit('intent.changed', { intent: sameDoc ? { ...intent, doc: null } : intent, sameDoc });
    },
    gone: (id) => {
      docs.delete(id);
      deps.emit('intent.gone', { id });
    },
    now,
    log: deps.log,
  });
  // a press waits for what the last run left: a draft it names may be one of those messages'
  const ready = book.start().catch((error: Error) => deps.log(`the last run's messages could not be read: ${error.message}`));
  const { register } = deps;
  register('intent.begin', async (input, { client }) => (await ready, book.begin({ ...input, doc: input.doc ?? null }, client)));
  register('intent.start', async ({ id, press }, { client }) => ({ started: await book.depart(id, press, client) }));
  register('intent.send', ({ id, press, name, input }, { client }) => book.send(id, press, name, input, client));
  register('intent.cancel', ({ id, press }) => ({ won: book.cancel(id, press) }));
  register('intent.end', ({ id, press, ...end }, { client }) => book.end(id, press, end, client));
  register('intent.again', ({ id, press, pressedAt, conversation }, { client }) => book.again(id, press, pressedAt, conversation, client));
  register('intent.close', ({ id, press, as }) => ({ won: book.close(id, press, as) }));
  register('intent.seen', ({ id }) => book.seen(id));
  register('intent.words', ({ id, ...words }) => book.words(id, words));
  register('intent.list', async () => (await ready, { intents: book.list() }));
  register('intent.unkept', ({ to, held }, { client }) => book.unkept(client, to, held));
  return book;
}
