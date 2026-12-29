// The one messages service of a machine's spine, on its two ways out: the page server calls it in process, and the app's
// windows ask it as `messages.*` (docs/doperpowers/specs/2026-12-25-inbox-design.md).
import type { ServicesBus } from '@shared/spine/bus';
import type { Index } from '../index/index';
import type { PeersSender } from '../peers/send';
import { createMessagesService, type MessagesService } from './service';
import { followUndelivered } from './undelivered';

/** Follows what sminos gave up on of the person's messages, from `home`, until the stop. */
export const followGivenUp = (service: MessagesService | null, home: Promise<string | null>): { stop(): void } =>
  service === null ? { stop: () => {} } : followUndelivered({ home, tell: (listing) => service.undelivered(listing), log: (line) => console.warn(line) });

/** Null, and every command refused, where the index is not to be had. */
export function startMessages({ index, register, emit, onEmitted, sender }: { index: Index; register: ServicesBus['register']; emit: ServicesBus['emit']; onEmitted: ServicesBus['onEmitted']; sender?: Pick<PeersSender, 'send'> }): MessagesService | null {
  const onMoved = (listener: (soon: boolean) => void) => {
    const offs = [
      onEmitted('channel.changed', () => listener(true)),
      onEmitted('messages.changed', () => listener(true)),
      onEmitted('session.changed', () => listener(false)), // a look at it, its name, the conversation it goes on in
      index.projects.onChange(() => listener(false)),
    ];
    return () => offs.forEach((off) => off());
  };
  const service = index.unavailable !== null ? null : createMessagesService({ index, show: (appSessionId) => emit('attention.showAsked', { appSessionId }), marked: () => emit('messages.changed', {}), send: sender?.send, onMoved });
  const served = (): MessagesService => {
    if (service === null) throw new Error(`The session index is unavailable: ${index.unavailable}`);
    return service;
  };
  register('messages.overview', () => served().filed());
  register('messages.list', (asked) => served().list(asked));
  register('messages.reply', (asked) => served().reply(asked));
  register('messages.read', (mark) => {
    served().read(mark);
    return served().filed();
  });
  return service;
}
