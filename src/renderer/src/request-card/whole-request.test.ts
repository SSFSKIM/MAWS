// What a session card may put beside its own Allow (./whole-request.ts): the whole of a small call, or nothing.
import { describe, expect, it } from 'vitest';
import { permission } from './test-requests';
import { wholeRequest } from './whole-request';

const bash = (input: Record<string, unknown>, over = {}) => wholeRequest(permission({ input, ...over }));

describe('the whole of a request', () => {
  it('is a command as written, with the call’s own account of it', () => {
    expect(bash({ command: 'git push origin release', description: 'Push the release', timeout: 60_000 }, { description: 'Push the release' })).toEqual({ ask: 'Run a command for at most 1m', text: 'git push origin release', why: 'Push the release' });
    expect(bash({ command: 'ls', description: 'List it' }, { description: null })?.why, 'a terminal’s, which gives it with the call alone').toBe('List it');
    expect(bash({ command: 'npm run dev', run_in_background: true })).toMatchObject({ ask: 'Run a command in the background' });
  });

  it('is every argument of a tool that only reads', () => {
    expect(wholeRequest(permission({ toolName: 'Grep', input: { pattern: 'TODO', path: '/srv/acme', output_mode: 'content' } }))?.text).toBe('TODO\npath: /srv/acme\noutput_mode: content');
    expect(wholeRequest(permission({ toolName: 'WebFetch', input: { url: 'https://example.com/a', prompt: 'Read it' } }))?.text).toBe('https://example.com/a\nprompt: Read it');
  });

  it.each([
    ['longer than eight lines', permission({ input: { command: 'echo a\n'.repeat(9) } })],
    ['long on one line', permission({ input: { command: 'x'.repeat(400) } })],
    ['wide characters, two columns each', permission({ input: { command: `echo ${'가'.repeat(150)}` } })],
    ['an argument the card does not say', permission({ input: { command: 'ls', dangerouslyDisableSandbox: true } })],
    ['a character that hides or turns the text', permission({ input: { command: 'ls \u202Etxt.exe' } })],
    ['a zero-width character', permission({ input: { command: 'rm\u200B -rf build' } })],
    ['a space that is another character', permission({ input: { command: 'rm -rf\u00A0build' } })],
    ['a reason that turns the text', permission({ input: { command: 'ls' }, decisionReason: 'safe \u202Etxt' })],
    ['a carriage return', permission({ input: { command: 'rm -rf build\recho safe' } })],
    ['a file change', permission({ toolName: 'Write', input: { file_path: '/a', content: 'b' } })],
    ['an MCP tool', permission({ toolName: 'mcp__web__fetch', input: { url: 'https://example.com' } })],
    ['an agent', permission({ toolName: 'Task', input: { prompt: 'Do it' } })],
    ['one the engine sets to no', permission({ defaultToNo: true })],
    ['one that wants its own surface', permission({ requiresUserInteraction: true })],
    ['an argument that is not a plain value', permission({ toolName: 'WebSearch', input: { query: 'q', allowed_domains: ['a.example'] } })],
    ['no request read', null],
  ])('is not shown for %s', (_what, request) => expect(wholeRequest(request)).toBeNull());

  it('counts an argument that is off or empty as none', () => expect(bash({ command: 'ls', dangerouslyDisableSandbox: false, note: '' })).not.toBeNull());
});
