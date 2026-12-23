// RL2's request-bound answer: what counts as the engine asking the same thing again under one request id.
import { describe, expect, it } from 'vitest';
import type { ControlRequestFrame } from '@shared/wire/frames';
import { sameRequest } from './normalizer-controls';

type Request = ControlRequestFrame['request'];
const asked = (input: Record<string, unknown>): Request => ({ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 'toolu_1', input }) as Request;

describe('sameRequest', () => {
  it('takes a redelivery as the same request whatever the order of its keys', () => {
    expect(sameRequest(asked({ command: 'ls', env: { a: 1, b: [1, null, { c: true }] } }), asked({ env: { b: [1, null, { c: true }], a: 1 }, command: 'ls' }))).toBe(true);
  });

  it.each([
    ['a changed value', { command: 'ls' }, { command: 'rm' }],
    ['a changed nested value', { env: { a: [1, 2] } }, { env: { a: [1, 3] } }],
    ['an added key', { command: 'ls' }, { command: 'ls', force: true }],
    ['a removed key', { command: 'ls', force: true }, { command: 'ls' }],
    ['a renamed key', { a: undefined }, { b: undefined }],
    ['a reordered list', { paths: ['a', 'b'] }, { paths: ['b', 'a'] }],
    ['a list for an object', { paths: ['a'] }, { paths: { 0: 'a' } }],
    ['null for an object', { env: null }, { env: {} }],
    ['a number for its text', { n: 1 }, { n: '1' }],
  ])('takes %s as another request', (_what, first, again) => {
    expect(sameRequest(asked(first), asked(again))).toBe(false);
    expect(sameRequest(asked(again), asked(first))).toBe(false);
  });
});
