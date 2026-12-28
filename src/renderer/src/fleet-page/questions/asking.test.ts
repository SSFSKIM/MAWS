// The list of the sessions that ask, while the person works through it.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { QuestionsItem, StoppedItem } from '../../inbox/model';
import { follow, NONE_ASKING, type Asking, type AskingItem } from './asking';

const sheet = (session: string, since: number, { project = 'chats', of = session }: { project?: string; of?: string } = {}): AskingItem =>
  ({ kind: 'questions', id: `sheet:${of}`, project, since, count: 2, mac: null, session: session as AppSessionId, sheet: of, title: session, asks: '' }) as QuestionsItem;
const stopped = (session: string, since: number): AskingItem => ({ kind: 'stopped', id: `stopped:${session}`, project: 'chats', since, count: 1, mac: null, session: session as AppSessionId, title: session }) as StoppedItem;
const drawn = ({ rows, chosen }: Asking) => rows.map(({ key, items }) => `${key === chosen ? '>' : ''}${key.replace('\n', '+')}:${items.map(({ item, settled }) => (settled ? `(${item.id})` : item.id)).join(',')}`);
const start = (...items: AskingItem[]) => follow(NONE_ASKING, items, null);

describe('the sessions that ask', () => {
  it('keeps the one the person is at in its place when it is answered elsewhere, and lets it go once they go on', () => {
    let at = start(sheet('a', 1), sheet('b', 2), sheet('c', 3));
    at = follow(at, [sheet('b', 2), sheet('c', 3)], null);
    expect(drawn(at)).toEqual(['>a:(sheet:a)', 'b:sheet:b', 'c:sheet:c']);
    at = follow(at, [sheet('c', 3)], null);
    expect(drawn(at), 'one they are not at leaves the list').toEqual(['>a:(sheet:a)', 'c:sheet:c']);
    expect(drawn(follow(at, at.items, 'sheet:c'))).toEqual(['>c:sheet:c']);
  });

  it('puts one that comes after the others of its project, and not under the person’s eyes', () => {
    const at = start(sheet('b', 2), sheet('m', 3, { project: 'mill' }));
    expect(drawn(follow(at, [sheet('old', 1), ...at.items], null))).toEqual(['>b:sheet:b', 'old:sheet:old', 'm:sheet:m']);
  });

  it('has a session’s sheet and what else it is stopped at on one line, and never puts a second sheet in the place of the first', () => {
    let at = start(stopped('a', 1), sheet('a', 2));
    expect(drawn(at)).toEqual(['>a:stopped:a,sheet:a']);
    at = follow(at, [stopped('a', 1), sheet('a', 2), sheet('a', 3, { of: 'a2' })], null);
    at = follow(at, [sheet('a', 3, { of: 'a2' })], null);
    expect(drawn(at)).toEqual(['>a:(stopped:a),(sheet:a)', 'a+a2:sheet:a2']);
  });

  it('follows an open once: what it named, come back later, takes nobody from the sheet they are at', () => {
    let at = follow(NONE_ASKING, [], 'sheet:b');
    at = follow(at, [sheet('a', 1), sheet('b', 2)], 'sheet:b');
    expect(at.chosen, 'read only after the open').toBe('b');
    at = follow(at, at.items, 'sheet:a');
    at = follow(at, [sheet('b', 2)], 'sheet:a');
    at = follow(at, at.items, 'sheet:b');
    at = follow(at, [sheet('a', 1), sheet('b', 2)], 'sheet:b');
    expect(at.chosen).toBe('b');
  });

  it('keeps nothing of a session the person may see no more', () => {
    expect(drawn(follow(start(sheet('a', 1), sheet('b', 2)), [sheet('b', 2)], null, (session) => session === 'a'))).toEqual(['>b:sheet:b']);
  });
});
