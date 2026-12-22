// Board ticket 1120: the engine's install-join question as the engine host reads it from the wire. From 2.1.337 a session
// asks, through its own question tool, whether to turn on a plugin another process (MAWS's plugin sheet runs the
// engine's CLI) installed while it was open, though MAWS's reload_plugins after the install already loaded it. The
// question's shape is `joinQuestionOf`'s (shared with lane B); the wire adds the tool and the confirm's source.
import { joinQuestionOf, type PluginJoinQuestion } from '@shared/engine/engine-confirm';

export type { PluginJoinQuestion } from '@shared/engine/engine-confirm';

// The engine's tag for its hot-reload confirms (`RUt`), shared with the mods consent, whose header is "Mods".
export const JOIN_SOURCE = 'mod_hot_reload';

// How long a join question whose plugins are not all loaded is held from every list, waiting for a reload answer that
// lists them. The engine's 2 s watch can see the registry change while the sheet's CLI is still running, and D-4's
// reload follows the CLI's end by a 3 s settle and its own run, with one more 3 s retry for a session that disagrees;
// 15 s covers both windows. A plugin installed from a terminal, which no MAWS reload follows, is drawn 15 s later,
// which does no harm: the question never holds the session.
export const JOIN_GRACE_MS = 15_000;

// The question, from a `can_use_tool` request's body; null for anything that is not exactly it.
export function pluginJoinOf(request: Record<string, unknown>): PluginJoinQuestion | null {
  if (request.subtype !== 'can_use_tool' || request.tool_name !== 'AskUserQuestion') return null;
  const input = typeof request.input === 'object' && request.input !== null ? (request.input as { metadata?: { source?: unknown } | null; questions?: unknown }) : null;
  if (input?.metadata?.source !== JOIN_SOURCE) return null;
  return joinQuestionOf(request.tool_use_id, input.questions);
}
