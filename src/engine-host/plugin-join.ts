// Board ticket 1120: the engine's install-join question. From 2.1.337 a session idle while another process (MAWS's plugin
// sheet runs the engine's CLI) installs a plugin asks through its own question tool whether to turn it on, though MAWS's
// reload_plugins after the install already loaded it. Recognised only in the exact shape 2.1.337 asks it (its watcher's
// ask builds the words; confirmWithUser makes them one AskUserQuestion question with `metadata.source`, under an engine
// confirm's tool-use id): the structured fields first, then the plugin ids from the first sentence and the update clause.
// Anything else is not this question, so a changed engine shape falls back to the card.
import { isEngineConfirm } from './broker';

// The engine's tag for its hot-reload confirms (`RUt`), shared with the mods consent, whose header is "Mods".
export const JOIN_SOURCE = 'mod_hot_reload';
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

// The question, from a `can_use_tool` request's body; null for anything that is not exactly it.
export function pluginJoinOf(request: Record<string, unknown>): PluginJoinQuestion | null {
  if (request.subtype !== 'can_use_tool' || request.tool_name !== 'AskUserQuestion' || typeof request.tool_use_id !== 'string' || !isEngineConfirm(request.tool_use_id)) return null;
  const input = record(request.input);
  if (record(input?.metadata)?.source !== JOIN_SOURCE || !Array.isArray(input?.questions) || input.questions.length !== 1) return null;
  const q = record(input.questions[0]);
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
