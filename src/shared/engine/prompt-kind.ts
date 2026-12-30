import type { ContentBlock } from '../graph/events';
import { LOCAL_COMMAND_TAG } from './engine-markers';

// The engine's local-command echo (`/model`, `/status` and the like arrive as replayed user frames wrapped in these
// tags; C3 tags the event `origin: 'local-command'`): a `local_command` row, never a bubble and never a turn. The
// wrapper is recognised too, so an untagged replay (disk backfill) reads the same way. The tags' pattern is shared with
// the arrivals reader (`@shared/engine/engine-markers`).

export function localCommandOutput(content: string | ContentBlock[]): string | null {
  if (typeof content !== 'string') return null;
  const matches = [...content.matchAll(LOCAL_COMMAND_TAG)];
  if (matches.length === 0 || content.replace(LOCAL_COMMAND_TAG, '').trim() !== '') return null;
  return matches.filter((match) => match[1] !== 'caveat').map((match) => match[2].trim()).filter(Boolean).join('\n');
}

export const isLocalCommand = (origin: string | null, content: string | ContentBlock[]) => origin === 'local-command' || localCommandOutput(content) !== null;

// The engine's own marker for an interrupted request (C3 tags it `origin: 'interrupt-marker'`): no row and no turn; the
// divider's stopped state already says it.
export const INTERRUPT_MARKER = '[Request interrupted by user]';
export const INTERRUPT_MARKERS: readonly string[] = [INTERRUPT_MARKER, '[Request interrupted by user for tool use]']; // the engine's two (M6: the second, untagged, in `pass2/per-task-stop-off` seq 71)

export function isInterruptionMarker(origin: string | null, content: string | ContentBlock[]): boolean {
  if (origin === 'human') return false; // a typed prompt or human steer is not engine evidence, whatever its words
  if (origin === 'interrupt-marker') return true;
  const text = typeof content === 'string' ? content : content.length === 1 && content[0].type === 'text' ? String(content[0].text ?? '') : '';
  return INTERRUPT_MARKERS.includes(text.trim()); // a complete marker only: a prompt that begins with one and continues is a bubble
}
