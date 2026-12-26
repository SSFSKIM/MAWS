// The Messages page's data routes (docs/doperpowers/specs/2026-12-24-messages-page-design.md), in the chunk beside
// handler.ts, with sheet-routes.ts's habits: a request comes here only after the three checks and its credential's; each
// answer holds the daemon while it is made; a write asks `paired()` again once its body has come and its service is had.
// Every answer is JSON, so nothing an agent wrote leaves this server under another type (§8.2's rule 4). A file a message
// links (docs/doperpowers/specs/2026-12-25-page-files-design.md) is answered as its name, kind, size and time, with the
// address media.ts serves its bytes at; which files may be asked for is the service's to say.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MessageFileAskedSchema, MessageReplySchema, MessagesOpenSchema, MessagesReadSchema, type MessageFile } from '@shared/messages/model';
import type { Route } from './checks';
import { refusal, type Refusal } from './headers';
import type { Media } from './media';
import type { MessagesAccess } from './messages-access';
import type { BodyRead } from './sheet-routes';
import { SheetsUnavailable } from './sheets';

export const MESSAGES_BODY_MAX = 16 * 1024; // a mark of READ_MAX messages, with room
export const REPLY_BODY_MAX = 128 * 1024; // REPLY_MAX characters, each as long as JSON writes one

export type MessagesRoute = Extract<Route, { kind: 'messages' | 'messagesProject' | 'messagesRead' | 'messagesReply' | 'messagesOpen' | 'messagesFile' }>;
const MESSAGES_ROUTES: ReadonlySet<Route['kind']> = new Set<MessagesRoute['kind']>(['messages', 'messagesProject', 'messagesRead', 'messagesReply', 'messagesOpen', 'messagesFile']);
export const isMessagesRoute = (route: Route): route is MessagesRoute => MESSAGES_ROUTES.has(route.kind);

export interface MessagesRoutesDeps {
  messages: MessagesAccess;
  media: Pick<Media, 'mint'>;
  hold(reason: string, standing?: boolean): () => void;
  readBody(req: IncomingMessage, max: number): Promise<BodyRead>;
  json(res: ServerResponse, status: number, value: unknown): void;
  refuse(res: ServerResponse, refused: Refusal): void;
}

export function createMessagesRoutes(deps: MessagesRoutesDeps): (route: MessagesRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string) => Promise<void> {
  const { json, refuse, messages } = deps;

  // A write's body as `schema` holds it, or null once the request was answered (or its client left)
  async function bodyOf<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, req: IncomingMessage, res: ServerResponse, max = MESSAGES_BODY_MAX): Promise<T | null> {
    const read = await deps.readBody(req, max);
    if (read === 'aborted') return null;
    if (read === 'too-large') return refuse(res, refusal(413)), null;
    let value: unknown;
    try {
      value = JSON.parse(read.toString('utf8'));
    } catch {
      return refuse(res, refusal(400)), null;
    }
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : (refuse(res, refusal(400)), null);
  }

  async function answer(route: MessagesRoute, req: IncomingMessage, res: ServerResponse, paired: () => boolean, browser: string): Promise<void> {
    switch (route.kind) {
      case 'messages':
        return json(res, 200, (await messages.service()).overview());
      case 'messagesProject':
        return json(res, 200, (await messages.service()).project(route.project, { unread: route.unread, before: route.before }));
      case 'messagesRead': {
        const mark = await bodyOf(MessagesReadSchema, req, res);
        if (mark === null) return;
        const service = await messages.service();
        if (!paired()) return refuse(res, refusal(401)); // unpaired while its body came
        service.read(mark);
        return json(res, 200, service.overview());
      }
      case 'messagesReply': {
        const asked = await bodyOf(MessageReplySchema, req, res, REPLY_BODY_MAX);
        if (asked === null) return;
        const service = await messages.service();
        if (!paired()) return refuse(res, refusal(401));
        return json(res, 200, await service.reply(asked));
      }
      case 'messagesOpen': {
        const asked = await bodyOf(MessagesOpenSchema, req, res);
        if (asked === null) return;
        const service = await messages.service();
        if (!paired()) return refuse(res, refusal(401));
        return json(res, 200, { opened: messages.appOpen() && service.open(asked.session) });
      }
      case 'messagesFile': {
        const asked = await bodyOf(MessageFileAskedSchema, req, res);
        if (asked === null) return;
        const service = await messages.service();
        const found = await service.file(asked.message, asked.path);
        if (!found.ok) return json(res, 200, found satisfies MessageFile);
        const { name, kind, bytes, changedAt, read } = found.file;
        if (!paired()) return refuse(res, refusal(401)); // unpaired while the file was had
        const url = deps.media.mint(browser, { name, kind, bytes, read });
        return json(res, 200, { ok: true, name, kind, bytes, changedAt, url } satisfies MessageFile);
      }
    }
  }

  return async (route, req, res, paired, browser) => {
    const release = deps.hold(`the messages page: ${route.kind}`);
    try {
      await answer(route, req, res, paired, browser);
    } catch (error) {
      if (!(error instanceof SheetsUnavailable)) throw error; // not the spine's: the handler's 500
      json(res, 503, { why: error.why });
    } finally {
      release();
    }
  };
}
