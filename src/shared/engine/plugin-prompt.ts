// A prompt a plugin submitted as itself (`$.prompt.submit({text})`, not as the user), as the engine keeps it: a user row of
// origin `{kind: "plugin", name}`, its text the engine's framing around the plugin's: `The <name> plugin sent a
// message:\n`, the plugin's words, then a blank line and a closing sentence that opens `This is how Claude Code surfaces a
// prompt a plugin submits`. Taken into a running turn, the opening says `sent a message while you were working:` and the
// closing `surfaces prompts a plugin submits`. The words alone stand beside it: `pluginPrompt: {name, text}` on the
// transcript's row, `plugin_prompt` on the wire's frame; rows of earlier engines have the framing alone. A slash command a
// plugin ran carries the wire's field too, with no framing (its row is the command's own tags), and is no prompt. Pure.

/** Whether the engine's one-line copy of a session's latest prompt (`last-prompt`) is a plugin's, by its framing's opening. */
export const isPluginPromptLine = (line: string): boolean => /^The \S[^:\n]* plugin sent a message: /.test(line);

/**
 * The plugin and its own words, of a row or a frame that is such a prompt; null for any other, one submitted as the user
 * included. The search text's worker runs its source, so it uses its argument alone.
 */
export function pluginPrompt(row: Record<string, unknown>): { name: string; text: string } | null {
  const origin = row.origin as { kind?: unknown; name?: unknown; asUser?: unknown } | null | undefined;
  if (row.type !== 'user' || row.isMeta === true || origin?.kind !== 'plugin' || origin.asUser === true || typeof origin.name !== 'string') return null;
  const content = (row.message as { content?: unknown } | null | undefined)?.content;
  const blocks = Array.isArray(content) ? (content as ({ type?: unknown; text?: unknown } | null)[]) : [];
  const whole = typeof content === 'string' ? content : blocks.flatMap((block) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n');
  const opening = /^The [^\n]+ plugin sent a message(?: while you were working)?:\n/.exec(whole);
  const written = ((row.pluginPrompt ?? row.plugin_prompt) as { text?: unknown } | null | undefined)?.text;
  // the engine's own field, whatever words the framing has; a command's is told by its slash
  if (typeof written === 'string' && written !== '' && whole.includes(written) && (opening !== null || !written.startsWith('/'))) return { name: origin.name, text: written };
  if (opening === null) return null;
  return { name: origin.name, text: whole.slice(opening[0].length).replace(/\n\nThis is how Claude Code surfaces (?:a prompt|prompts) a plugin submits[^\n]*$/, '') };
}
