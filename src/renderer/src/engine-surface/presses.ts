// The name of a press on a mod's Button (`pressId`; the mod client repair, U4): the engine gives it back on what that
// press's own handler asks of the surface (`$.ui.view`), so the window the person pressed in acts on it and no other.
import type { AppSessionId } from '@shared/graph/ids';
import { useSessions } from '../stores/sessions';

const HELD = 256;
const mine = new Set<string>();

/** A name for a press about to be sent; none for a host of a build that refuses one (told by `textWithheld`, its peer). */
export function namePress(appSessionId: AppSessionId): string | undefined {
  if (useSessions.getState().engine.get(appSessionId)?.uiSurface?.textWithheld !== true) return undefined;
  const id = crypto.randomUUID();
  mine.add(id);
  if (mine.size > HELD) mine.delete(mine.values().next().value!);
  return id;
}
export const pressedHere = (pressId: string | null): boolean => pressId !== null && mine.has(pressId);
