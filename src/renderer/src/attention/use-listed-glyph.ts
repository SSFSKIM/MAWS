// The glyph of another machine's session with no record here, from its listing, its machine's attention feed and what the
// machine told of it (RW10 G3).
import { digestOf, toldOf } from '../sessions/told';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useSessions, type ListedSession } from '../stores/sessions';
import { listedGlyph, type Glyph } from './glyph';

export function useListedGlyph(listed: ListedSession): Glyph {
  const pending = useAttention((s) => selectPendingOf(s, listed.appId));
  const digest = useSessions((s) => digestOf(s, listed.appId) ?? null);
  const unread = useSessions((s) => toldOf(s, listed.appId)?.parts.reading?.unread === true);
  return listedGlyph(listed, pending, digest, unread);
}
