// RW10 P3: what a far window holds, grown by the answers of `history.window`: nothing twice, nothing left out.
import { describe, expect, it } from 'vitest';
import { pieceText, type HistoryEdge, type HistoryStretch } from '@shared/graph/history-place';
import { builder } from '../model/test-events';
import { join, joinPast, stretchOf, type Stretch } from './stretch';
import { idsOf, TestHost } from './test-host';

const C = 'conversation';
function talk(turns: number) {
  const b = builder();
  for (let n = 1; n <= turns; n++) {
    b.turn(`u${n}`);
    b.text(`m${n}`, 0, `answer ${n}`);
    b.end([`u${n}`]);
  }
  return b.events;
}
const ask = async (host: TestHost, from: object) => (await host.ask('here', { of: { conversation: C as never }, from: from as never })) as HistoryStretch;
const around = (message: string) => ({ around: { message } });
const joined = (result: ReturnType<typeof join>) => {
  if (result.is !== 'joined') throw new Error(result.is);
  return result;
};
/** On from both edges until the list is whole, with every answer taken twice. */
async function whole(host: TestHost, held: Stretch): Promise<Stretch> {
  for (const side of ['before', 'after'] as const) {
    for (let guard = 0; guard < 50 && held[side] !== null && !(side === 'after' && held.end); guard++) {
      const edge = held[side]!;
      const answer = await ask(host, { [side]: edge, branch: held.branch });
      held = joined(join(held, side, edge, answer)).stretch;
      expect(join(held, side, edge, answer).is).toBe('late');
    }
  }
  return held;
}

describe('the stretch a far window holds', () => {
  it('grows both ways to the whole conversation, each event once, also when every answer arrives twice', async () => {
    const host = new TestHost();
    const events = host.keep(C, talk(9)).events;
    const held = await whole(host, stretchOf(await ask(host, around('m5-u0'))));
    expect(idsOf(held.events)).toEqual(idsOf(events));
    expect([held.before, held.end]).toEqual([null, true]);
  });

  it('takes what is written after its end from the same edge', async () => {
    const host = new TestHost();
    const kept = host.keep(C, talk(3));
    let held = await whole(host, stretchOf(await ask(host, around('m1-u0'))));
    host.append(C, talk(5).slice(kept.events.length));
    held = joined(join(held, 'after', held.after!, await ask(host, { after: held.after, branch: held.branch }))).stretch;
    expect(idsOf(held.events)).toEqual(idsOf(kept.events));
  });

  it('keeps its last edge where an answer names none, and reads on around its last message', async () => {
    const host = new TestHost(3);
    const kept = host.keep(C, talk(2));
    const first = await ask(host, { end: true });
    const held = joined(join(stretchOf(first), 'after', first.after!, { ...first, events: [], after: null, end: true })).stretch;
    expect(held.after).toBe(first.after);
    host.append(C, talk(3).slice(kept.events.length));
    const past = joined(joinPast(stretchOf({ ...first, after: null }), await ask(host, around('m2-u0'))));
    expect(idsOf(past.stretch.events)).toEqual(idsOf(kept.events));
  });

  it('joins nothing of another branch or another conversation', async () => {
    const host = new TestHost();
    host.keep(C, talk(9));
    const held = stretchOf(await ask(host, around('m5-u0')));
    const answer = await ask(host, { before: held.before, branch: held.branch });
    expect(join(held, 'before', held.before!, { ...answer, branch: 'other' }).is).toBe('other');
    expect(join(held, 'before', held.before!, { ...answer, conversation: 'other' as never }).is).toBe('other');
    expect(join(held, 'after', 'gone by' as HistoryEdge, answer).is).toBe('late');
  });

  it('joins a prompt longer than an answer from its parts, both ways', async () => {
    const host = new TestHost();
    host.textBound = 7;
    const long = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'before');
    b.end(['u1']);
    b.turn('u2', long);
    b.text('m2', 0, 'after');
    b.end(['u2']);
    const events = host.keep(C, b.events).events;
    let held = stretchOf(await ask(host, around('u2')));
    const prompt = held.events.findLast((event) => event.kind === 'user.message')!;
    expect([...held.pieces.values()]).toEqual([{ event: prompt.id, from: 0, to: 7, of: long.length }]);
    held = await whole(host, held);
    expect(held.pieces.size).toBe(0);
    expect(pieceText(held.events.find((event) => event.id === prompt.id)!)).toBe(long);
    expect(idsOf(held.events)).toEqual(idsOf(events));
    // and from its middle back
    const middle = { ...(await ask(host, { after: `${events.findIndex((event) => event.id === prompt.id)}/14`, branch: held.branch })) };
    const from = stretchOf(middle);
    expect(from.before).not.toBeNull();
    const back = await whole(host, from);
    expect(pieceText(back.events.find((event) => event.id === prompt.id)!)).toBe(long);
    expect(idsOf(back.events)).toEqual(idsOf(events));
  });
});
