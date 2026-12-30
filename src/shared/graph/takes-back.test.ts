import { expect, it } from 'vitest';
import type { SessionEvent } from './events';
import { HeldMessages } from './takes-back';

const at = (seq: number, over: object) => ({ id: `s:L:${seq}:0`, seq, ...over }) as unknown as SessionEvent;
const block = (seq: number, messageUuid: string, supersedes: string[] = []) => at(seq, { kind: 'assistant.block.complete', messageUuid, supersedes });

it('asks the host after a rewind and a retraction, and after a supersession of what is not all held past the place', () => {
  const held = new HeldMessages({ seq: 10, idx: 0 }, [block(3, 'witness'), block(10, 'a'), block(11, 'b')]);
  expect(held.asks(at(12, { kind: 'boundary.rewind' }))).toBe(true);
  expect(held.asks(at(12, { kind: 'boundary.retraction', retractedMessageUuids: ['b'] }))).toBe(true);
  expect(held.asks(at(12, { kind: 'boundary.retraction', retractedMessageUuids: [] }))).toBe(false); // it names nothing
  expect(held.asks(block(12, 'c'))).toBe(false);
  expect(held.asks(block(12, 'c', ['a', 'b']))).toBe(false);
  expect(held.asks(block(12, 'c', ['a', 'witness']))).toBe(true);
  expect(held.asks(block(12, 'c', ['unknown']))).toBe(true);
  held.push([block(12, 'c', ['b'])]);
  expect(held.asks(block(13, 'd', ['c']))).toBe(false);
});
