// RW6: a person's messages on their way (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): the book over its file and
// its ways, and the `intent.*` commands the windows ask it by.
import { join } from 'node:path';
import type { MachineRef } from '@shared/machine/ref';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandName, EventPayload } from '@shared/ipc/schema';
import type { ChatStartInput } from '@shared/ipc/schema/intent';
import type { MainHandler } from '../ipc/router';
import { removedWords, STILL_WAITS_WORDS } from '@shared/intent/words';
import type { DepartureStore } from '../machines/departures';
import { hasEnded, IntentBook, type Won } from './book';
import { ChatStarts } from './starts';
import { intentStore } from './store';
import { messagesKept, type WaitsDeps } from './waits';
import { LedgerNames, wayTo, type LocalWayDeps, type RemoteWayDeps } from './ways';

export { IntentBook } from './book';
export { recordActs } from './ways';

export interface IntentsDeps {
  userData: string;
  local: MachineRef;
  remote: Omit<RemoteWayDeps, 'now'>;
  here: Omit<LocalWayDeps, 'now'>;
  /** What a message that waits for another machine needs; absent, none may. */
  waits?: Pick<WaitsDeps, 'kept' | 'stated'>;
  register<N extends Extract<CommandName, `intent.${string}`>>(name: N, handler: MainHandler<N>): void;
  emit<N extends 'intent.changed' | 'intent.gone' | 'intent.startChanged' | 'intent.startGone'>(name: N, payload: EventPayload<N>): void;
  /** RW9 F6: what `starting` answers may be another now. */
  startsChanged?(): void;
  /** Tells the person something they asked for did not happen. */
  notify(text: string): void;
  log(line: string): void;
}

export function startIntents(deps: IntentsDeps): { book: IntentBook; departures: DepartureStore; starting(): string[]; stop(): ReturnType<IntentBook['stop']> } {
  const now = () => Date.now();
  const here = { ...deps.here, now };
  const docs = new Map<string, unknown>(); // by record, the document last said
  const store = intentStore(join(deps.userData, 'intents', 'intents.json'), deps.log);
  const book = new IntentBook({
    store,
    way: wayTo(deps.local, { ...deps.remote, now }, here, new LedgerNames(here)),
    ...(deps.waits !== undefined && { waits: messagesKept({ ...deps.waits, remote: deps.remote.remote, local: deps.local }) }),
    pinned: (id) => starts.names(id), // RW9 F6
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
  // RW9 F6: the chats' starts on other machines, whose first messages are the book's
  const starts = new ChatStarts({
    store,
    remote: deps.remote.remote,
    onRemote: deps.remote.onRemote,
    now,
    changed: (start) => {
      deps.startsChanged?.(); // the chat's stream is opened before a page hears of the chat
      deps.emit('intent.startChanged', { start });
    },
    gone: (tab, message) => {
      deps.startsChanged?.();
      deps.emit('intent.startGone', { tab });
      book.unpinned(message);
    },
    log: deps.log,
  });
  const begun = starts.start().catch((error: Error) => deps.log(`the last run's starts could not be read: ${error.message}`));
  const { register } = deps;
  /** Once what main itself did with the message is written, if the window that asks is still there. */
  const settled = async (id: string, client: ClientRef) => {
    await book.written(id);
    return !hasEnded(client);
  };
  const told = (won: Won) => (won === 'unsaved' ? { won: false, why: STILL_WAITS_WORDS } : { won });
  register('intent.begin', async (input, { client }) => (await ready, book.begin({ ...input, doc: input.doc ?? null }, client, starts.sendBy(input.id))));
  register('intent.start', async ({ id, press }, { client }) => ({ started: await book.depart(id, press, client) }));
  register('intent.send', ({ id, press, name, input, remaining, resume }, { client }) => book.send(id, press, name, input, client, { remaining, resume }));
  register('intent.cancel', async ({ id, press }) => (await book.written(id), told(await book.cancel(id, press))));
  register('intent.end', ({ id, press, ...end }, { client }) => book.end(id, press, end, client));
  register('intent.again', async ({ id, press, pressedAt, conversation, rows }, { client }) => ((await settled(id, client)) ? book.again(id, press, pressedAt, conversation, client, rows) : { won: false, press }));
  register('intent.wait', async ({ id, press, goes }) => (await book.written(id), { won: await book.wait(id, press, goes) }));
  register('intent.close', async ({ id, press, as }, { client }) => (await book.written(id), told(await book.close(id, press, as, client))));
  register('intent.boxed', ({ id }) => book.boxed(id));
  register('intent.seen', ({ id }) => book.seen(id));
  register('intent.words', ({ id, ...words }) => book.words(id, words));
  register('intent.list', async () => (await ready, { intents: book.list() }));
  register('intent.startChat', async (input, { client }) => (await begun, starts.begin(input as ChatStartInput, client)));
  register('intent.startTake', async ({ tab }, { client }) => (await begun, starts.take(tab, client)));
  register('intent.startOver', async ({ tab }) => (await begun, starts.over(tab)));
  register('intent.starts', async () => (await begun, { starts: starts.list() }));
  register('intent.unkept', ({ to, held }, { client }) => book.unkept(client, to, held));
  return {
    book,
    departures: {
      name: 'the messages sent',
      mark: () => ready.then(() => store.mark ?? null),
      async tell(told, mark) {
        await ready;
        for (const [ref, count] of await book.departed(told, mark)) deps.notify(removedWords(count, told.get(ref)!.name));
      },
    },
    starting: () => starts.started(),
    stop: () => {
      starts.stop();
      return book.stop();
    },
  };
}
