import { expect, it } from 'vitest';
import { basisOf, samePlaces } from './opening-basis';

it('a new telling can reuse placed content but cannot inherit pending reads', () => {
  const wire = { launchId: 'launch', build: 'b' };
  const held = basisOf('session', wire);
  const again = basisOf('session', wire);
  expect(held).not.toBe(again);
  expect(samePlaces(held, again)).toBe(true);
  expect(samePlaces(held, basisOf('other', wire))).toBe(false);
  expect(samePlaces(held, basisOf('session', { ...wire, launchId: 'next' }))).toBe(false);
  expect(samePlaces(held, basisOf('session', { ...wire, build: 'older' }))).toBe(false);
  expect(samePlaces(held, basisOf('session', { launchId: 'launch' }))).toBe(false);
});
