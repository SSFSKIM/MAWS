// What a cut leaves of a text, for whoever reads the light event itself. That the app's readers make the same present of
// it is `src/engine-host/light-launch.test.ts`'s to hold.
import { describe, expect, it } from 'vitest';
import { ev } from '../../../test/support/events';
import { LIGHT_HEAD, lightOf } from './light-event';

const long = (start: string) => start.padEnd(LIGHT_HEAD + 500, ' words');

describe('the light form of an event', () => {
  it('cuts each long text to a head, says where and how long each was, and is the event itself where nothing is long', () => {
    const text = long('Said');
    const lines = Array.from({ length: 100 }, (_, n) => `+ line ${n}`);
    const event = ev('tool.result', { content: [{ type: 'text', text }, { type: 'text', text: 'short' }], structured: { filePath: '/a.ts', structuredPatch: [{ oldStart: 3, lines }] } });
    const light = lightOf(event);
    expect(light).toEqual({
      ...event,
      content: [{ type: 'text', text: text.slice(0, LIGHT_HEAD) }, { type: 'text', text: 'short' }],
      structured: { filePath: '/a.ts', structuredPatch: [{ oldStart: 3, lines: lines.slice(0, 26) }] },
      light: [['content.0.text', text.length], ['structured.structuredPatch.0.lines', lines.join('\n').length]],
    });
    const short = ev('tool.result', { content: 'short' });
    expect(lightOf(short)).toBe(short);
  });

  it('never ends a head inside a character', () => {
    const light = lightOf(ev('notice.posted', { text: `${'a'.repeat(LIGHT_HEAD - 1)}🙂${'b'.repeat(500)}` }));
    expect(light).toEqual(expect.objectContaining({ text: 'a'.repeat(LIGHT_HEAD - 1) }));
  });

  it('keeps a path and a link whole, a hook’s answer JSON, and the name of a sender beside the words cut from its message', () => {
    const path = `/${'a folder/'.repeat(60)}file.ts`;
    const url = `https://example.com/${'a'.repeat(600)}`;
    expect(lightOf(ev('tool.use', { input: { file_path: path, url } }))).not.toHaveProperty('light');

    const hook = { ...ev('notice.posted'), kind: 'hook.finished', hookId: 'h', hookName: 'n', hookEvent: 'PreToolUse', outcome: 'success', exitCode: 0, stdout: JSON.stringify({ reason: long('Because'), decision: 'block' }), stderr: '' } as never;
    expect(JSON.parse((lightOf(hook) as unknown as { stdout: string }).stdout)).toEqual({ reason: long('Because').slice(0, LIGHT_HEAD), decision: 'block' });

    const words = 'Hello'.padEnd(3000, ' words');
    const said = (text: string) => `Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/a.sock" from-name="reader">\n${text}\n</cross-session-message>\n\nReply with SendMessage.`;
    expect(lightOf(ev('user.message', { content: said(words) }))).toEqual(expect.objectContaining({ content: said(words.slice(0, 1024)) }));
    const line = `[sminos chat project 1234abcd:7 from ${'a-long-alias-'.repeat(30)}, owned by person → @you]\n`; // a delivery with no envelope
    expect(lightOf(ev('user.message', { content: line + words }))).toEqual(expect.objectContaining({ content: line + words.slice(0, 1024) }));
  });
});
