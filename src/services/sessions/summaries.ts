// RW10 G3: `session.summaries`, the endpoint's read for its `summaries` feed: what the services hold of the sessions it
// names, each record as `reader` reads it, with its digest. It asks nothing of the engine host.
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { Reader } from '@shared/ipc/client';
import type { CommandInput, CommandOutput } from '@shared/ipc/schema';
import type { Index } from '../index';
import type { SessionReadModel } from './read-model';

export function summariesOf(index: Index, model: Pick<SessionReadModel, 'digest'>, { engines = [], sessions = [] }: CommandInput<'session.summaries'>, reader?: Reader): CommandOutput<'session.summaries'> {
  if (index.unavailable !== null) return { sessions: [] };
  // exactly: an engine session that a record moved on from is that record's no more
  const named = engines.flatMap((session) => index.sessions.getExact(session as SessionId)?.appId ?? []);
  return {
    sessions: [...new Set([...named, ...(sessions as AppSessionId[])])].flatMap((app) => {
      const record = index.sessions.get(app, reader);
      return record === null ? [] : [{ record, digest: model.digest(app) }];
    }),
  };
}
