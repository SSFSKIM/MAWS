// The questions asked with the tool before the sheet, as the page server reaches them
// (docs/doperpowers/specs/2026-12-25-other-questions-design.md): the spine's `asks`, in process, as messages-access.ts
// reaches the messages. On the daemon's run path, so it imports types and the spine seam's refusal and nothing else.
import type { AsksService } from '../../services/lane-a/asks';
import { SpineUnavailable, type LazySpine } from '../spine-seam';
import { SheetsUnavailable } from './sheets';

export interface AsksAccess {
  service(): Promise<AsksService>; // rejects with SheetsUnavailable
}

// The stand-in a page with no spine is given, and a root with no lane A's: nothing is open, and an answer finds it gone
const NONE: AsksService = { ready: Promise.resolve(), list: () => [], answer: () => Promise.resolve({ ok: false, why: 'gone' }) };
export const NO_ASKS: AsksAccess = { service: () => Promise.resolve(NONE) };

export function asksOf(spine: Pick<LazySpine, 'ensure'>): AsksAccess {
  return {
    async service() {
      try {
        return (await spine.ensure('command')).asks ?? NONE;
      } catch (error) {
        throw new SheetsUnavailable(error instanceof SpineUnavailable ? error.why : 'no-service');
      }
    },
  };
}
