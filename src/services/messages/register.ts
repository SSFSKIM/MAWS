// The one messages service of a machine's spine, on its two ways out: the page server calls it in process, and the app's
// windows ask it as `messages.*` (docs/doperpowers/specs/2026-12-25-inbox-design.md).
import type { ServicesBus } from '@shared/spine/bus';
import type { Index } from '../index/index';
import { createMessagesService, type MessagesService } from './service';

/** Null, and every command refused, where the index is not to be had. */
export function startMessages({ index, register, emit }: { index: Index; register: ServicesBus['register']; emit: ServicesBus['emit'] }): MessagesService | null {
  const service = index.unavailable !== null ? null : createMessagesService({ index, show: (appSessionId) => emit('attention.showAsked', { appSessionId }), marked: () => emit('messages.changed', {}) });
  const served = (): MessagesService => {
    if (service === null) throw new Error(`The session index is unavailable: ${index.unavailable}`);
    return service;
  };
  register('messages.overview', () => served().overview());
  register('messages.list', (asked) => served().list(asked));
  register('messages.read', (mark) => {
    served().read(mark);
    return served().overview();
  });
  return service;
}
