// How a mod's notification is headed, as a banner and as a toast (the mod client repair, U4): the mod's name, which the
// engine gives and the mod cannot, then the mod's own title where that says something else.
import type { SurfaceNotification } from '../engine/surface';

export function modNoticeTitle({ plugin, title, rewritten }: Pick<SurfaceNotification, 'plugin' | 'title' | 'rewritten'>): string {
  const from = `${plugin}${rewritten ? ' (changed by another mod)' : ''}`;
  const own = title.trim().slice(0, 120);
  return own === '' || own.toLowerCase() === plugin.toLowerCase() ? from : `${from} · ${own}`;
}
export const MOD_NOTICE_TEXT_MAX = 400;
