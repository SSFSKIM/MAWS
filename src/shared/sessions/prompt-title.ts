import { countLines } from '@shared/composer/pasted-framing';
import { pastedPlaceholder, replacePasted } from '@shared/composer/pasted-content';
import { planPromptOpened } from '@shared/engine/host-prompts'; // ticket 733a

// A slash command's prompt is the engine's markup: `<command-name>/review</command-name>` with its `<command-message>`
// and `<command-args>`, or a local command's `<local-command-stdout>` (and siblings). A prompt that opens with that markup
// is projected as the command the person typed, `/<name> <args>`, followed by any words outside the markup; each element
// goes whole, an unclosed one (a prompt cut at the summary's cap) to the end. Any other prompt is prose and kept as it
// is, markup-looking words included. A pasted block reads as its placeholder, `[Pasted text #n +L lines]` (the composer's
// and the terminal's), or `[Pasted text #n]` when the 200-character cap cut it before its closing tag. Whitespace is
// collapsed; a prompt the stripping empties falls back to itself, whitespace collapsed (W11, I1: a title is never blank
// while the prompt has text); null only for a prompt with no text at all.
const COMMAND_TAGS = 'command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat';
const OPENS_WITH_MARKUP = new RegExp(`^\\s*<(?:${COMMAND_TAGS})>`);
const COMMAND_ELEMENT = new RegExp(`<(${COMMAND_TAGS})>([\\s\\S]*?)(?:<\\/\\1>|$)`, 'g');

const OPEN_PASTED = /<pasted_content id="[0-9a-f]{4}">[\s\S]*$/;

function pastedPlaceholders(text: string): string {
  let n = 0;
  const closed = replacePasted(text, ({ body }) => ` ${pastedPlaceholder(++n, countLines(body))} `);
  return closed.replace(OPEN_PASTED, () => ` [Pasted text #${++n}] `);
}

export function promptTitle(raw: string): string | null {
  const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();
  const prompt = pastedPlaceholders(planPromptOpened(raw)); // ticket 733a: a plan prompt's segment read in place
  let name = '';
  let args = '';
  const rest = OPENS_WITH_MARKUP.test(prompt)
    ? prompt.replace(COMMAND_ELEMENT, (_element, tag: string, inner: string) => {
        if (tag === 'command-name') name = collapse(inner);
        if (tag === 'command-args') args = collapse(inner);
        return ' ';
      })
    : prompt;
  const command = name === '' ? '' : `${name.startsWith('/') ? name : `/${name}`} ${args}`;
  const text = collapse(`${command} ${rest}`) || collapse(prompt);
  return text === '' ? null : text;
}

// UX wave U7, S-11 (Interfaces §A): a session with no title yet is named by Claude Desktop's cut of its first prompt
// (`di`, readable/app-5.1231.2/web/app/v1/cef1e6037-C_l5Pvir.js:2017-2034): the file mentions at its very start taken off,
// each one's file name kept, then the first six words, or the kept names when the mentions were all; 60 code points at
// most. MAWS adds the bare form its composer writes (`@path`, its trailing sentence punctuation outside the path as the
// composer's reader leaves it), and counts a pasted block's or an attachment's placeholder as one word. An agent mention
// is a word. The cut is made at every projection, so the stored prompt, which the conversation search reads, stays whole.
const QUOTED_MENTION = /^@"([^"\n]+)"( |$)/;
const BARE_MENTION = /^@(?!agent-)([^\s"]+?)[,.;:!?)\]]*( |$)/;
const PROMPT_WORD = /\[(?:Pasted text|Image|PDF) #\d+(?: \+\d+ lines)?\]|\S+/g;
const PROMPT_TITLE_WORDS = 6;
const PROMPT_TITLE_POINTS = 60;

/** The name of a session that has no title yet: Claude Desktop's cut of its first prompt (S-11). `prompt` is `promptTitle`'s result. */
export function cutPrompt(prompt: string): string {
  const mentionAt = (text: string) => QUOTED_MENTION.exec(text) ?? BARE_MENTION.exec(text);
  const files: string[] = [];
  let rest = prompt;
  for (let mention = mentionAt(rest); mention; mention = mentionAt(rest)) {
    const path = mention[1];
    files.push(path.split('/').filter(Boolean).pop() ?? path);
    rest = rest.slice(mention[0].length);
  }
  const words = rest.match(PROMPT_WORD)?.slice(0, PROMPT_TITLE_WORDS) ?? [];
  const points = Array.from(words.length > 0 ? words.join(' ') : files.join(', '));
  return points.length > PROMPT_TITLE_POINTS ? `${points.slice(0, PROMPT_TITLE_POINTS - 1).join('')}…` : points.join('');
}

/** The fallback shared by the session list and an ended conversation’s heading. */
export function titleFromPrompt(raw: string | null): string | null {
  const prompt = raw && promptTitle(raw);
  return prompt ? cutPrompt(prompt) : null;
}
