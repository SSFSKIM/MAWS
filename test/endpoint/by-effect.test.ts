// The endpoint's by-effect table (O10 M5; RL §5.5): one row for every by-effect command of the composed registry, a rule
// or an explicit `no-rule`, so a by-effect name the registry gains fails here until its effect has been read for remote
// use. The rules themselves are pure over the command's input (and, for an answer, the pending request's kind), so they
// are checked here directly; grades.test.ts drives them through a real channel.
import { describe, expect, it } from 'vitest';
import { gradeOf } from '@shared/ipc/grades';
import { REGISTRY } from '@shared/ipc/registry';
import { BY_EFFECT, NO_RULE, slashGrade, textGrade, type EffectReads } from '../../src/endpoint/by-effect';

const registryByEffect = Object.keys(REGISTRY.commands).filter((name) => {
  const spec = gradeOf(name);
  return typeof spec === 'object' && spec.byEffect;
});

/** Reads that answer the pending request's kind from a fixed table. */
const pending = (kinds: Record<string, string | null>): EffectReads => ({
  pendingKind: async (_session, request) => kinds[request] ?? null,
  holdsArtifactId: async () => false,
});
const none = pending({});

async function grade(name: string, input: Record<string, unknown>, reads: EffectReads = none) {
  const rule = BY_EFFECT[name];
  if (rule === undefined || rule === NO_RULE) return rule;
  return rule(input, reads);
}

describe('the table', () => {
  it('holds a row for every by-effect command the registry declares', () => {
    expect(registryByEffect.length).toBeGreaterThan(0);
    const missing = registryByEffect.filter((name) => !Object.hasOwn(BY_EFFECT, name));
    expect(missing).toEqual([]);
  });
});

describe('words and slash commands', () => {
  it('grades text by its slash command: plain text and the session-only and read-only commands converse, everything else manage', () => {
    expect(textGrade('hello')).toBe('converse');
    expect(textGrade('a / in the middle')).toBe('converse');
    for (const command of ['/model opus', '/effort high', '/fast', '/cost', '/context', '/status', '/help']) expect(textGrade(command), command).toBe('converse');
    for (const command of ['/compact', '/clear', '/rewind', '/resume', '/mcp', '/permissions', '/unknown-thing', '/Model x']) expect(textGrade(command), command).toBe('manage');
  });

  it('reads a command behind leading whitespace, and in any text block of a structured message', () => {
    expect(textGrade('  /clear')).toBe('manage');
    expect(textGrade('\n/compact keep it')).toBe('manage');
    expect(textGrade([{ type: 'text', text: 'see this' }, { type: 'text', text: '/clear' }])).toBe('manage');
    expect(textGrade([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } }, { type: 'text', text: 'what is it?' }])).toBe('converse');
  });

  it('grades send, steer, a queue edit and a side thread’s send to main by their text', async () => {
    for (const name of ['session.send', 'session.steer', 'session.queue.edit', 'side.sendToMain']) {
      expect(await grade(name, { content: 'hi' }), name).toBe('converse');
      expect(await grade(name, { content: '/clear' }), name).toBe('manage');
      expect(await grade(name, { content: '/model sonnet' }), name).toBe('converse');
    }
  });

  it('grades lane A’s `command` as the slash command it names, a leading slash or none', async () => {
    expect(slashGrade('model')).toBe('converse');
    expect(await grade('sminos.command', { session: 's', name: 'model', args: 'opus' })).toBe('converse');
    expect(await grade('sminos.command', { session: 's', name: '/clear' })).toBe('manage');
    expect(await grade('sminos.command', { session: 's', name: 'compact', args: 'keep the plan' })).toBe('manage');
  });

  it('grades lane A’s `send` by its text, as `session.send`’s: plain text converse, a slash command by its own grade', async () => {
    expect(await grade('sminos.send', { session: 's', text: 'please look at the tests' })).toBe('converse');
    expect(await grade('sminos.send', { session: 's', text: '/model sonnet' })).toBe('converse');
    expect(await grade('sminos.send', { session: 's', text: '/clear' })).toBe('manage');
    expect(await grade('sminos.send', { session: 's', text: ' /clear' })).toBe('manage');
    expect(await grade('sminos.send', { session: 's', text: '\n/compact keep the plan' })).toBe('manage');
    // A text that is no string is no message sminos takes: it is graded as the most it could be.
    expect(await grade('sminos.send', { session: 's' })).toBe('manage');
    expect(await grade('sminos.send', { session: 's', text: [{ type: 'text', text: 'hi' }] })).toBe('manage');
  });
});

describe('the other rows', () => {
  it('grades an answer by the pending request’s kind: a question converse, a permission, plan, dialog or elicitation approve', async () => {
    const reads = pending({ q: 'question.requested', ask: 'maws.ask.opened', p: 'permission.requested', plan: 'plan.requested', d: 'dialog.requested', e: 'elicitation.requested' });
    const question = { kind: 'question', answers: { 'Which?': 'A' } };
    expect(await grade('session.answer', { requestId: 'q', answer: question }, reads)).toBe('converse');
    expect(await grade('session.answer', { requestId: 'ask', answer: question }, reads)).toBe('converse');
    for (const id of ['p', 'plan', 'd', 'e']) expect(await grade('session.answer', { requestId: id, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }, reads), id).toBe('approve');
    // An answer that calls a pending permission a question is graded by what is pending.
    expect(await grade('session.answer', { requestId: 'p', answer: question }, reads)).toBe('approve');
    // Nothing pending: the answer's own kind (the host will answer `not_pending`).
    expect(await grade('session.answer', { requestId: 'gone', answer: question }, reads)).toBe('converse');
    expect(await grade('session.answer', { requestId: 'gone', answer: { kind: 'dialog', behavior: 'completed' } }, reads)).toBe('approve');
  });

  // RW10 G10: what it also does takes its own grade, whatever is pending (a plan's own answer is `approve`)
  it('takes manage for a plan’s answer that names the mode after it, or clears the conversation', async () => {
    const reads = pending({ plan: 'plan.requested' });
    const plan = (fields: Record<string, unknown>) => ({ requestId: 'plan', answer: { kind: 'plan', outcome: 'implement', feedback: null, ...fields } });
    expect(await grade('session.answer', plan({}), reads)).toBe('approve');
    expect(await grade('session.answer', plan({ outcome: 'keep_planning', feedback: 'smaller' }), reads)).toBe('approve');
    for (const more of [{ mode: 'acceptEdits' }, { mode: 'default' }, { outcome: 'clear_and_implement' }]) {
      expect(await grade('session.answer', plan(more), reads), JSON.stringify(more)).toBe('manage');
      expect(await grade('session.answer', { ...plan(more), requestId: 'gone' }, reads), 'nothing pending').toBe('manage');
    }
  });

  it('grades Fast alone as `/fast` is, and has no rule for any other flag', async () => {
    for (const fastMode of [true, false, null]) expect(await grade('session.applyFlagSettings', { settings: { fastMode } })).toBe('converse');
    for (const settings of [{}, { fastMode: 'yes' }, { fastMode: true, permissions: { additionalDirectories: ['/'] } }, { permissions: { allow: ['Bash'] } }, null]) {
      expect(await grade('session.applyFlagSettings', { settings }), JSON.stringify(settings)).toBe(NO_RULE);
    }
  });

  it('grades an acquire by what its options change: the model or effort converse, anything else manage', async () => {
    expect(await grade('session.acquire', { reason: 'send' })).toBe('converse');
    expect(await grade('session.acquire', { reason: 'resume', options: { model: 'opus', effort: 'high' } })).toBe('converse');
    expect(await grade('session.acquire', { reason: 'resume', options: { gateway: 'direct' } })).toBe('manage');
    expect(await grade('session.acquire', { reason: 'resume', options: { trust: { decision: 'trust' } } })).toBe('manage');
  });
});
