// Board ticket 1120: the engine's install-join question, recognised only in the shape 2.1.337 sends it.
import { describe, expect, it } from 'vitest';
import { joinFrame, joinQuestionText, JOIN_ONE, JOIN_TWO_WITH_UPDATE } from '../../test/support/plugin-join-frames';
import { pluginJoinOf } from './plugin-join';

const requestOf = (frame: { request: Record<string, unknown> }) => frame.request;
type Question = { question: string; header: string; options: { label: string; description: string }[]; multiSelect: boolean };
const withQuestion = (patch: (q: Question) => Question) => {
  const frame = structuredClone(JOIN_ONE);
  const input = frame.request.input as { questions: Question[] };
  input.questions = [patch(input.questions[0]!)];
  return frame;
};

describe('pluginJoinOf: the install-join question as 2.1.337 asks it', () => {
  it('one plugin: its id, the question as the answer’s key and "Turn it on"', () => {
    expect(pluginJoinOf(requestOf(JOIN_ONE))).toEqual({
      question: 'Turn on the plugin e8-probe@e8-scratch?\n\nIt was installed while this session was open. This reloads your plugins, as /reload-plugins does.',
      answer: 'Turn it on',
      plugins: ['e8-probe@e8-scratch'],
    });
  });

  it('two plugins and the update clause: every id it names, "Turn them on"', () => {
    expect(pluginJoinOf(requestOf(JOIN_TWO_WITH_UPDATE))).toEqual({
      question: 'Turn on the plugins e8-probe@e8-scratch, e8-other@e8-scratch?\n\nThey were installed while this session was open. Turning them on also updates e8-base@e8-scratch, e8.dotted@e8-scratch. This reloads your plugins, as /reload-plugins does.',
      answer: 'Turn them on',
      plugins: ['e8-probe@e8-scratch', 'e8-other@e8-scratch', 'e8-base@e8-scratch', 'e8.dotted@e8-scratch'],
    });
  });

  it('one plugin with an update clause says "it" and keeps the singular label', () => {
    const frame = joinFrame(['e8-probe@e8-scratch'], ['e8-base@e8-scratch']);
    expect(pluginJoinOf(requestOf(frame))).toMatchObject({ answer: 'Turn it on', plugins: ['e8-probe@e8-scratch', 'e8-base@e8-scratch'] });
  });

  it('a question whose choices carry the engine’s optional `kind: "choice"` is the same question', () => {
    const frame = withQuestion((q) => ({ ...q, kind: 'choice' }));
    expect(pluginJoinOf(requestOf(frame))).toMatchObject({ plugins: ['e8-probe@e8-scratch'] });
  });
});

describe('pluginJoinOf: anything else is not the join question', () => {
  const misses: [string, () => { request: Record<string, unknown> }][] = [
    ['another tool', () => ({ request: { ...JOIN_ONE.request, tool_name: 'Bash' } })],
    ['a tool-use id that is not an engine confirm', () => ({ request: { ...JOIN_ONE.request, tool_use_id: 'toolu_01' } })],
    ['another metadata source', () => ({ request: { ...JOIN_ONE.request, input: { ...(JOIN_ONE.request.input as object), metadata: { source: 'plugin_install' } } } })],
    ['no metadata', () => ({ request: { ...JOIN_ONE.request, input: { questions: (JOIN_ONE.request.input as { questions: unknown }).questions } } })],
    ['the mods header', () => withQuestion((q) => ({ ...q, header: 'Mods' }))],
    ['other labels', () => withQuestion((q) => ({ ...q, options: [{ label: 'Not now', description: '' }, { label: 'Enable', description: '' }] }))],
    ['the choices in another order', () => withQuestion((q) => ({ ...q, options: [...q.options].reverse() }))],
    ['a third choice', () => withQuestion((q) => ({ ...q, options: [...q.options, { label: 'How does this work?', description: '' }] }))],
    ['the plural label for one plugin', () => withQuestion((q) => ({ ...q, options: [q.options[0]!, { label: 'Turn them on', description: '' }] }))],
    ['multi-select', () => withQuestion((q) => ({ ...q, multiSelect: true }))],
    ['another kind of question', () => withQuestion((q) => ({ ...q, kind: 'text' }) as Question)],
    ['reworded text', () => withQuestion((q) => ({ ...q, question: q.question.replace('installed while', 'added while') }))],
    ['a plugin named without its marketplace', () => withQuestion((q) => ({ ...q, question: joinQuestionText(['e8-probe']) }))],
    ['"plugin" with two ids', () => withQuestion((q) => ({ ...q, question: joinQuestionText(['a@m', 'b@m']).replace('plugins', 'plugin') }))],
    ['two questions', () => {
      const frame = structuredClone(JOIN_ONE);
      const input = frame.request.input as { questions: Question[] };
      input.questions = [input.questions[0]!, input.questions[0]!];
      return frame;
    }],
  ];
  it.each(misses)('%s', (_name, make) => {
    expect(pluginJoinOf(make().request)).toBeNull();
  });
});
