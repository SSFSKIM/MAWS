// The engine's own questions (confirmWithUser), and the one of them MAWS answers (board ticket 1120). Pure; read alike
// by the engine host, from the wire request, and by the project channel's lane B, from the X1 `question.requested` event.

// An engine confirm goes out under a tool-use id the engine mints with this prefix (2.1.337's `pce`; the mods consent,
// pass3/mods-consent seq 7) and never reports again: no tool use, tool_result or progress names it.
const ENGINE_CONFIRM_PREFIX = 'confirm_';
export const isEngineConfirm = (toolUseId: unknown): boolean => typeof toolUseId === 'string' && toolUseId.startsWith(ENGINE_CONFIRM_PREFIX);

// The install-join question (2.1.337 on): asked between turns when another process installed a plugin while the session
// was open (or enabled one installed since); built by the engine's watcher (`Um`) as one question of an engine confirm.
// The wire's `metadata.source` (`mod_hot_reload`, shared with the mods consent) is checked by the engine host, which has
// it; X1 drops it, and it never told this question from the mods consent anyway: the header, the labels and the words do.
const HEADER = 'Plugins';
const NOT_NOW = 'Not now';
// "Turn on the plugin X?\n\nIt was installed while this session was open.[ Turning it on also updates Y.] This reloads…"
const WORDS = /^Turn on the (plugin|plugins) ([^?\n]+)\?\n\n(It was|They were) installed while this session was open\.(?: Turning (it|them) on also updates ([^\n]+?)\.)? This reloads your plugins, as \/reload-plugins does\.$/;
// a plugin's id as the engine's registry keys it and a reload answer's `source` names it
const PLUGIN_ID = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

export interface PluginJoinQuestion {
  question: string; // the question's text: its answer's key
  answer: string; // the turn-on choice's label: "Turn it on", or "Turn them on" for two or more
  plugins: string[]; // every plugin the question names: those it turns on, then those turning them on updates
}

const record = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

// The join question from an engine confirm's id and its questions (the wire's input or X1's), only in 2.1.337's exact
// shape: one question, its header, its two labels in order, its words and the ids they name; null for anything else, so
// a changed engine shape is drawn and recorded as any question.
export function joinQuestionOf(toolUseId: unknown, questions: unknown): PluginJoinQuestion | null {
  if (!isEngineConfirm(toolUseId) || !Array.isArray(questions) || questions.length !== 1) return null;
  const q = record(questions[0]);
  if (q === null || q.header !== HEADER || q.multiSelect !== false || (q.kind !== undefined && q.kind !== 'choice') || typeof q.question !== 'string') return null;
  const words = WORDS.exec(q.question);
  if (words === null) return null;
  const [, noun, named, was, pronoun, updated] = words;
  const group = named!.split(', ');
  const one = group.length === 1;
  if ((noun === 'plugin') !== one || (was === 'It was') !== one || (pronoun !== undefined && (pronoun === 'it') !== one)) return null;
  const answer = one ? 'Turn it on' : 'Turn them on';
  const labels = Array.isArray(q.options) ? q.options.map((option) => record(option)?.label) : [];
  if (labels.length !== 2 || labels[0] !== NOT_NOW || labels[1] !== answer) return null;
  const plugins = [...group, ...(updated === undefined ? [] : updated.split(', '))];
  if (!plugins.every((id) => PLUGIN_ID.test(id))) return null;
  return { question: q.question, answer, plugins };
}
