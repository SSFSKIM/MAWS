import { afterEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { transcriptScrollOf } from '../transcript/view/scroll-carry';
import { forgetPlaces, rememberPlaces } from './places';
import { recordTranscriptScroll } from '../transcript/view/scroll-carry';

const at = (session: string, machine = OTHER_MACHINE) => addressOf(machine, session as AppSessionId);
const place = (anchor: string | null, following = false) => ({ following, anchor, within: 12 });
/** What the next run of the app would read: this one's memory holds the places it was told of itself. */
const stored = () => localStorage.getItem('maws.places') ?? '';
afterEach(() => localStorage.clear());

it('remembers where the reader was in other machines’ sessions, for those left last, and nobody’s end', () => {
  const stop = rememberPlaces();
  recordTranscriptScroll(at('a'), place('row-a'));
  recordTranscriptScroll(at('b', TEST_MACHINE), place('row-b'));
  recordTranscriptScroll(`${at('a')}:agent`, place('row-c'));
  expect(stored()).toBe(JSON.stringify([[at('a'), 'row-a', 12]]));
  recordTranscriptScroll(at('a'), place('row-a', true));
  expect(stored()).toBe('[]');
  for (let i = 0; i < 60; i++) recordTranscriptScroll(at(`s${i}`), place(`row-${i}`));
  expect((JSON.parse(stored()) as unknown[]).length).toBe(50);
  localStorage.setItem('maws.places', JSON.stringify([[at('later'), 'row-l', 3], 'odd', [1, 2]]));
  expect(transcriptScrollOf(at('later'))).toEqual({ following: false, anchor: 'row-l', within: 3 });
  forgetPlaces((id) => id === at('later'));
  expect(transcriptScrollOf(at('later'))).toBeNull();
  localStorage.setItem('maws.places', '{');
  expect(transcriptScrollOf(at('later'))).toBeNull();
  stop();
});
