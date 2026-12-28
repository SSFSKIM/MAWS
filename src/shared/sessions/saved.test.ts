// What a copy of a session may hold (./saved.ts): a marked text stands in every place that is excluded, and none is in the
// bytes. The kinds and their fields are read from the schema, so a new one is covered the day it is added.
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { EVENT_KINDS, SessionEventSchema, type SessionEvent } from '../graph/events';
import { anchoredMessage, commentsMessage } from '../anchor/message';
import { consentMessage } from '../engine/arrival';
import { RELAY_CONTINUE } from '../maws/relay-text';
import { wrapPasted } from '../composer/pasted-framing';
import { createBackfillContext, recordToEvents } from '../../engine-host/fs/backfill';
import { NOT_SAVED, SAVED_LINE, SAVED_TEXT, SAVED_TOOL, savedAll, savedOf, typedWords, unquoted } from './saved';

const SECRET = 'SECRET-7f3a';
const base = { id: 'e1', sessionId: 's1', at: '2026-12-29T10:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null };
const event = (kind: string, payload: object, over: object = {}): SessionEvent => ({ ...base, ...over, kind, ...payload }) as unknown as SessionEvent;
const saved = (kind: string, payload: object, over: object = {}) => savedOf(event(kind, payload, over)) as Record<string, unknown> | null;
const text = (value: unknown) => JSON.stringify(value);

const user = (content: unknown, over: object = {}) => ({ messageUuid: 'u1', content, isReplay: false, isSynthetic: false, origin: 'human', bash: null, ...over });
const use = (toolName: string, input: unknown) => ({ toolUseId: 't1', toolName, input, apiMessageId: 'a1', messageUuid: 'm1' });
const result = (over: object) => ({ toolUseId: 't1', content: '', isError: false, structured: null, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: 'm1', ...over });
const block = (value: object, over: object = {}) => ({ messageUuid: 'm1', apiMessageId: 'a1', blockIndex: 0, block: value, model: 'claude-x', supersedes: [], aborted: false, userMessageUuids: [], ...over });

/** A value of the schema with the marked text in every string that takes one, each list with one entry and nothing left out. */
function filled(schema: z.core.$ZodType): unknown {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- zod's own definitions, of whichever type
  const def = (schema as z.ZodType).def as unknown as { type: string; [key: string]: any };
  switch (def.type) {
    case 'string': return `${SECRET} words\nof a file`;
    case 'number': case 'int': return 1;
    case 'boolean': return false;
    case 'literal': return def.values[0];
    case 'enum': return Object.values(def.entries as object)[0];
    case 'nullable': case 'optional': case 'default': case 'readonly': case 'catch': case 'nonoptional': return filled(def.innerType as z.core.$ZodType);
    case 'array': return [filled(def.element as z.core.$ZodType)];
    case 'record': return { [SECRET]: filled(def.valueType as z.core.$ZodType) };
    case 'object': return Object.fromEntries(Object.entries(def.shape as Record<string, z.core.$ZodType>).map(([key, value]) => [key, filled(value)]));
    case 'union': return filled(def.options[0] as z.core.$ZodType);
    case 'pipe': return filled(def.in as z.core.$ZodType);
    case 'lazy': return null;
    case 'unknown': case 'any': return { deep: [{ [SECRET]: SECRET }], text: SECRET };
    default: return null;
  }
}
const shapes = new Map((SessionEventSchema.def.options as unknown as z.ZodObject[]).map((option) => [(option.shape.kind as z.ZodLiteral).value as string, option]));

describe('a copy holds what the tables name', () => {
  // the only fields a marked text may stand in: what somebody wrote
  const WORDS: Record<string, string[]> = { 'user.message': ['content'], 'assistant.block.complete': ['block'], 'question.answered': ['answers'], 'plan.resolved': ['feedback'] };

  it.each([...EVENT_KINDS])('%s', (kind) => {
    const made = filled(shapes.get(kind)!) as Record<string, unknown>;
    // ids as they are made, so that the event is not left out for them alone
    for (const key of Object.keys(made)) if (/(?:Uuid|Id|Ids|Uuids)$/.test(key) && made[key] !== null) made[key] = Array.isArray(made[key]) ? ['x1'] : 'x1';
    const out = savedOf({ ...made, ...base, kind } as unknown as SessionEvent) as Record<string, unknown> | null;
    if (out === null) return;
    expect(savedOf(out as unknown as SessionEvent)).toEqual(out); // what was saved is saved again as it is
    for (const field of WORDS[kind] ?? []) delete out[field];
    expect(text(out)).not.toContain('SECRET');
    if (kind === 'peer.message') expect(out.text).toBe(NOT_SAVED);
  });

  it('is an event of the schema', () => {
    for (const [kind, payload] of [
      ['user.message', user([{ type: 'text', text: 'hello' }, { type: 'image', source: { data: SECRET } }])],
      ['assistant.block.complete', block({ type: 'text', text: 'hi' })],
      ['tool.use', use('Bash', { command: SECRET, description: 'Run the tests' })],
      ['tool.result', result({ content: SECRET })],
    ] as const) expect(SessionEventSchema.safeParse(saved(kind, payload)).error?.issues).toBeUndefined();
  });

  it('nothing of an agent’s transcript, an event of a kind it does not know, or one whose ids are none', () => {
    expect(saved('assistant.block.complete', block({ type: 'text', text: 'x' }), { agentId: 'a' })).toBeNull();
    expect(saved('assistant.block.complete', block({ type: 'text', text: 'x' }), { parentToolUseId: 't' })).toBeNull();
    expect(saved('file.contents', { text: SECRET })).toBeNull();
    expect(saved('constructor', { text: SECRET })).toBeNull();
    expect(saved('tool.use', use('Read', {}), { id: `${SECRET} is\nno id` })).toBeNull();
  });
});

describe('a call and its result', () => {
  it.each([
    ['Bash', { command: `cat <<E\n${SECRET}`, description: 'Run the tests' }, { description: 'Run the tests' }],
    ['Read', { file_path: '/src/a.ts', offset: 3, prompt: SECRET }, { file_path: '/src/a.ts' }],
    ['Edit', { file_path: '/src/a.ts', old_string: SECRET, new_string: SECRET }, { file_path: '/src/a.ts' }],
    ['Write', { file_path: '/src/a.ts', content: SECRET }, { file_path: '/src/a.ts' }],
    ['Grep', { pattern: SECRET, path: '/src' }, { path: '/src' }],
    ['WebFetch', { url: `https://x.test/?token=${SECRET}`, prompt: SECRET }, {}],
    ['WebSearch', { query: SECRET }, {}],
    ['TodoWrite', { todos: [{ content: SECRET }] }, {}],
    ['Agent', { description: 'Look around', prompt: SECRET, subagent_type: 'Explore' }, { description: 'Look around', subagent_type: 'Explore' }],
    ['Skill', { skill: 'pdf', args: SECRET }, { skill: 'pdf' }],
  ])('%s: its own fields alone', (name, input, kept) => {
    expect(saved('tool.use', use(name, input))).toMatchObject({ toolName: name, input: kept });
    expect(text(saved('tool.use', { ...use(name, input), cwd: `/${SECRET}` }))).not.toContain('SECRET');
  });

  it('a tool nobody listed has no name and no input', () => {
    for (const name of [`mcp__files__${SECRET}`, 'SendMessage', 'toString', 'NewTool', 'mcp__maws__artifact_create']) {
      const out = saved('tool.use', use(name, { text: SECRET, description: SECRET }));
      expect(out).toMatchObject({ toolName: SAVED_TOOL, input: {} });
      expect(text(out)).not.toContain('SECRET');
    }
  });

  it('a field that is no line is left out: a file in a path’s place, an object, a long one', () => {
    for (const path of [`/a\n${SECRET}`, { text: SECRET }, [SECRET], `/${'x'.repeat(SAVED_LINE)}`]) expect(saved('tool.use', use('Read', { file_path: path }))).toMatchObject({ input: {} });
  });

  it('a result says that it ended and how, never what it gave', () => {
    const out = saved('tool.result', result({ content: [{ type: 'text', text: SECRET }, { type: 'image', source: { data: SECRET } }], structured: { stdout: SECRET, file: { content: SECRET }, answers: { q: SECRET } }, isError: true, spillPath: `/${SECRET}` }));
    expect(out).toMatchObject({ isError: true, content: '', structured: null, spillPath: null });
    expect(text(out)).not.toContain('SECRET');
  });

  it('what the agent told the person, a plan, a question and its answers are the conversation', () => {
    expect(saved('tool.use', use('mcp__to-human__message', { text: 'Done.', attachments: [SECRET] }))).toMatchObject({ toolName: 'mcp__to-human__message', input: { text: 'Done.' } });
    expect(saved('tool.use', use('ExitPlanMode', { plan: '# Plan', planFilePath: SECRET }))).toMatchObject({ input: { plan: '# Plan' } });
    const asked = saved('tool.use', use('AskUserQuestion', { questions: [{ question: 'Which?', header: 'DB', multiSelect: false, options: [{ label: 'A', description: 'a', preview: SECRET }] }] }));
    expect(asked).toMatchObject({ input: { questions: [{ question: 'Which?', header: 'DB', options: [{ label: 'A', description: 'a', preview: null }] }] } });
    expect(text(asked)).not.toContain('SECRET');
    expect(saved('tool.result', result({ content: SECRET, structured: { questions: [{ question: 'Which?' }], answers: { 'Which?': 'A', file: SECRET }, annotations: SECRET } }))).toMatchObject({ content: '', structured: { questions: [{ question: 'Which?' }], answers: { 'Which?': 'A' } } });
    expect(saved('tool.result', result({ structured: { questions: [], answers: { file: SECRET } } }))).toMatchObject({ structured: null });
  });
});

describe('a person’s message', () => {
  it('is itself when it is saved again', () => {
    const once = savedOf(event('user.message', user([{ type: 'text', text: 'See <a_b>x</a_b> this' }, { type: 'image', source: {} }, { type: 'document', title: 'My file · not saved on this Mac' }])))!;
    expect(savedOf(once)).toEqual(once);
    expect(text(once)).not.toContain('My file');
  });

  const said = (content: unknown, over: object = {}) => {
    const out = saved('user.message', user(content, over));
    return out === null ? null : (out.content as { type: string; text?: string; title?: string }[]).map((part) => part.text ?? `[${part.title}]`);
  };

  it('their words, and a chip for each thing that is not saved', () => {
    expect(said('Fix the login')).toEqual(['Fix the login']);
    expect(said([{ type: 'text', text: 'See this' }, { type: 'image', source: { data: SECRET } }, { type: 'document', title: SECRET, source: { data: SECRET } }])).toEqual([
      'See this', '[A picture · not saved on this Mac]', '[An attachment · not saved on this Mac]',
    ]);
  });

  it('a pasted text, a selection and any other tag go, closed or not', () => {
    expect(said(`Look:\n${wrapPasted('1a2b', `line\n${SECRET}`)}\nand fix it`)!.join('|')).toMatch(/^Look:\s+and fix it\|\[Pasted or added text/);
    expect(said(`<ide_selection>${SECRET}</ide_selection>why?`)).toEqual(['why?', '[Pasted or added text · not saved on this Mac]']);
    expect(said(`why?\n<system-reminder>${SECRET}`)).toEqual(['why?', '[Pasted or added text · not saved on this Mac]']);
    expect(said(`<file path="a">${SECRET}</file>`)).toEqual(['[Pasted or added text · not saved on this Mac]']);
  });

  it('what they pasted as if it were typed goes: a block of code, a run of lines no one types', () => {
    const file = Array.from({ length: 11 }, (_, i) => `KEY_${i}=${SECRET}`).join('\n');
    expect(said(`Why does this fail?\n\n${file}\n\nTell me first.`)).toEqual(['Why does this fail?\n\nTell me first.', '[Pasted or added text · not saved on this Mac]']);
    expect(said(`Look:\n\`\`\`\n${SECRET}\n${SECRET}\n\`\`\`\nand fix it`)!.join('|')).toMatch(/^Look:\s+and fix it\|\[Pasted or added text/);
    const list = Array.from({ length: 10 }, (_, i) => `- point ${i}`).join('\n');
    expect(said(`Do these:\n\n${list}\n\nand then:\n\n${list}`)).toEqual([`Do these:\n\n${list}\n\nand then:\n\n${list}`]);
  });

  it('a file pasted in a block of code is one, whatever tags it has', () => {
    for (const pasted of [`\`\`\`html\n<title>${SECRET}</title>\n${SECRET}\n\`\`\``, `\`\`\`\n\`\`\`js\n${SECRET}\n\`\`\``, `\`\`\`\n<a_b>${SECRET}</a_b>\n${SECRET}`]) {
      const out = said(`Look:\n${pasted}`)!;
      expect([out[0], out.join().includes('SECRET')]).toEqual(['Look:', false]);
    }
  });

  it('nothing of MAWS’s own sentences around their words: the command an approval quotes, whom a relay is for, what a joined comment is on', () => {
    const grant = consentMessage('command', `cat <<E\n${SECRET}\nE`);
    expect(said(grant)).toEqual(['[An approval · not saved on this Mac]']);
    expect(said(`${grant}\nand then stop`)).toEqual(['and then stop', '[An approval · not saved on this Mac]']);
    expect(said(`Reply to the cross-session message from ${SECRET} (${SECRET}@host) with SendMessage, to: "${SECRET}", sending exactly this text, ${RELAY_CONTINUE}On it.`)).toEqual(['On it.']);
    const comment = anchoredMessage({ anchor: { kind: 'file-line', label: SECRET, locator: SECRET, path: `/src/${SECRET}.ts`, line: 3 }, text: 'Rename this', destination: 'main', screenshot: false });
    for (const joined of [`${comment}\nAnd run it`, `First this\n${comment}`, `<maws_anchor ${SECRET}`]) {
      const out = said(joined)!.join('|');
      expect(out).toContain('What the comment is on');
      expect(out).not.toContain('SECRET');
    }
    expect(said(`${comment}\nAnd run it`)![0]).toMatch(/Rename this\s+And run it/);
  });

  it('words that only look like a tag stay', () => {
    expect(typedWords(typedWords('<a_b>x</a_b> <button> should be blue').text).cut).toBe(false); // what is left is read to its end
    for (const words of ['if a <b and c> d', 'use Map<string, number> here', 'x < y', 'the <button> is wide']) expect(typedWords(words)).toEqual({ text: words, cut: false });
  });

  it('a comment keeps its words and not what it is on, nor a line of a file quoted in it', () => {
    const anchor = { kind: 'file-line' as const, label: SECRET, locator: 'x', path: `/src/${SECRET}.ts`, line: 3 };
    const quoted = `\`${SECRET}\`\nRename this`; // as earlier builds wrote it
    const pasted = `${wrapPasted('1a2b', `\`${SECRET}\``)}\nRename this`;
    for (const words of ['Rename this', quoted, pasted]) {
      for (const wrote of [anchoredMessage({ anchor, text: words, destination: 'main', screenshot: false }), commentsMessage([{ anchor, text: words, screenshot: false }, { anchor, text: 'And this', screenshot: true }], 'thread')]) {
        expect(wrote).toContain(SECRET);
        const out = said(wrote)!;
        expect(out[0]).toContain('Rename this');
        expect(out.join()).not.toContain('SECRET');
        expect(out).toContain('[What the comment is on · not saved on this Mac]');
      }
    }
  });

  it('nothing of what the engine, a task, a shell line or another session put there', () => {
    expect(said(SECRET, { isSynthetic: true })).toBeNull();
    expect(said(SECRET, { origin: 'peer' })).toBeNull();
    expect(said(SECRET, { origin: 'local-command' })).toBeNull();
    expect(said(SECRET, { bash: { part: 'output', stdout: SECRET, stderr: '', exitCode: 0 } })).toBeNull();
    expect(said(SECRET, { arrival: [{ class: 'task' }] })).toBeNull();
  });

  it('a long text is its beginning, with how much is missing', () => {
    const [out] = said('a'.repeat(SAVED_TEXT + 1_436))!;
    expect(out!.length).toBeLessThanOrEqual(SAVED_TEXT);
    expect(out).toMatch(/1,500 more characters, not saved on this Mac$/);
    expect(said(out)).toEqual([out]);
  });
});

it('thinking and an error’s own text are no words of the agent', () => {
  expect(saved('assistant.block.complete', block({ type: 'thinking', thinking: SECRET }))).toBeNull();
  expect(saved('assistant.block.complete', block({ type: 'tool_use', input: SECRET }))).toBeNull();
  expect(saved('assistant.block.complete', block({ type: 'text', text: SECRET }, { isApiErrorMessage: true }))).toBeNull();
  expect(saved('assistant.block.complete', block({ type: 'text', text: 'Here is why', citations: SECRET }, { error: SECRET }))).toMatchObject({ block: { type: 'text', text: 'Here is why' } });
});

it('a file, a diff or output quoted in a reply is not saved, and its place says so; a command on one line is', () => {
  const block3 = (inside: string, mark = '```') => `${mark}diff\n${inside}\n${mark}`;
  const secret = `-${SECRET}\n+${SECRET}\n\n ${SECRET}`;
  expect(unquoted(`Here:\n${block3(secret)}\nDone.`)).toBe('Here:\n\n*3 lines not saved on this Mac*\n\nDone.');
  expect(unquoted(`Run \`pnpm test\`:\n${block3('pnpm test')}\nDone.`)).toContain('pnpm test\n```');
  for (const wrote of [`1. A step\n   ${block3(secret).replaceAll('\n', '\n   ')}`, `- ${block3(secret)}`, `> ${block3(secret).replaceAll('\n', '\n> ')}`, block3(`${secret}\n\`\`\`js\nx`, '~~~~'), `\`\`\`\n${secret}`]) {
    for (const out of [saved('assistant.block.complete', block({ type: 'text', text: wrote })), saved('tool.use', use('ExitPlanMode', { plan: wrote })), saved('tool.use', use('mcp__to-human__message', { text: wrote }))]) {
      expect(text(out)).not.toContain('SECRET');
      expect(text(out)).toContain('lines not saved on this Mac');
      expect(savedOf(out as unknown as SessionEvent)).toEqual(out);
    }
  }
});

it('the answers in a result are those of its question’s call, whatever else has their shape', () => {
  const answered = (toolUseId: string) => event('tool.result', result({ toolUseId, structured: { questions: [{ question: 'Which?' }, { question: 'Other?' }], answers: { 'Which?': SECRET, 'Other?': SECRET } } }), { id: `r-${toolUseId}` });
  const events = [event('tool.use', { ...use('AskUserQuestion', { questions: [{ question: 'Which?', header: '', options: [] }] }), toolUseId: 'q' }), answered('q'), event('tool.use', { ...use('mcp__x__y', {}), toolUseId: 'm' }), answered('m'), answered('none'), { kind: 'user.message' }, null];
  const out = savedAll(events) as unknown as { structured?: { answers: object } | null }[];
  expect(out.filter((one) => 'structured' in one).map(({ structured }) => structured?.answers ?? null)).toEqual([{ 'Which?': SECRET }, null, null]);
  expect(savedAll(out)).toEqual(out);
});

it('a conversation read from a transcript, as a terminal session’s is, is kept as one from its stream', () => {
  const ctx = createBackfillContext({ sessionId: 's1' as never, agentId: null });
  const row = (uuid: string, type: string, message: object) => ({ type, uuid, parentUuid: null, isSidechain: false, sessionId: 's1', cwd: '/w', timestamp: base.at, message });
  const events = [row('u1', 'user', { role: 'user', content: 'Fix the login' }), row('a1', 'assistant', { id: 'm1', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'On it.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: SECRET, description: 'Run it' } }], usage: {} })].flatMap((record) => recordToEvents(record as never, ctx));
  expect(events.some(({ id }) => id.includes('#'))).toBe(true);
  expect(savedAll(events).map(({ kind }) => kind)).toEqual(expect.arrayContaining(['user.message', 'assistant.block.complete', 'tool.use']));
  expect(savedAll(events).every((one) => SessionEventSchema.safeParse(one).success)).toBe(true);
});
