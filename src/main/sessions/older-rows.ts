// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md, "The bound"): the app's own rows (side
// threads) of the time a page of an older launch holds, which its engine host knows nothing of. A page has every row from
// its first event's time on, those the window holds already among them (it knows them by id), so none is lost between the
// pages, nor one that a first answer had no room for; the launch's first page has all that are older too.
import type { SessionEvent } from '@shared/graph/events';
import { beforePlace } from '@shared/graph/event-id';
import type { CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import type { EarlierPage } from '@shared/ipc/schema/session';

function rowsOf({ from, events, beginning }: EarlierPage, rows: readonly SessionEvent[]): SessionEvent[] {
  const first = beginning ? undefined : events.find((event) => !beforePlace(event, from));
  return first === undefined ? [...rows] : rows.filter((row) => Date.parse(row.at) >= Date.parse(first.at));
}

/** An intermediate page can borrow the next page's rows. At the beginning there is no next page. */
export async function withOlderRows(page: Promise<CommandResult<CommandName>>, rows: Promise<readonly SessionEvent[] | null>): Promise<CommandResult<CommandName>> {
  const [answer, known] = await Promise.all([page, rows.catch(() => null)]);
  if (!answer.ok) return answer;
  const { page: read } = answer.value as CommandOutput<'session.earlier'>;
  if (read === null || known?.length === 0) return answer;
  if (known === null) return read.beginning ? { ok: false, error: { code: 'host_unavailable', message: 'Couldn’t read the session’s side threads' } } : answer;
  return { ok: true, value: { page: { ...read, rows: rowsOf(read, known) } } };
}
