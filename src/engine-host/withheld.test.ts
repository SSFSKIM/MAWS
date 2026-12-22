// The mod client repair's U2: no journal row holds the text a person typed into a mod's field or the message box, or
// selected, whichever way it crossed and however late its answer came; everything else in the row is as it crossed.
import { describe, expect, it } from 'vitest';
import type { StdinFrame } from '@shared/wire/frames';
import { handshakeResponder, INIT_RESPONSE, scriptedSession } from './conformance/session-harness';
import { uiInput } from './controls';
import { WithheldText } from './withheld';

const TYPED = 'hunter2 is typed';
const HELD = '[withheld: 16 characters]';
const request = (id: string, body: Record<string, unknown>) => ({ type: 'control_request', request_id: id, request: body });
const answer = (id: string, response: Record<string, unknown>) => ({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });

// The host's request and the engine's answer, as their rows hold them
function rows(ask: Record<string, unknown>, reply: Record<string, unknown>) {
  const held = new WithheldText();
  const out = held.row('out', request('r', ask)) as ReturnType<typeof request>;
  const back = held.row('in', answer('r', reply)) as ReturnType<typeof answer>;
  return { ask: out.request, reply: back.response.response };
}

describe('what a journal row withholds', () => {
  it('a field: what was typed or chosen, and the value its answer echoes', () => {
    for (const subtype of ['ui_input', 'ui_select']) {
      expect(rows({ subtype, plugin: 'p', handle: 3, value: TYPED }, { handled: true, element: 'reply', value: TYPED })).toEqual({
        ask: { subtype, plugin: 'p', handle: 3, value: HELD }, reply: { handled: true, element: 'reply', value: HELD },
      });
    }
  });

  it('the message box: a live edit with its key and its answer, and a read', () => {
    expect(rows({ subtype: 'ui_prompt_edit', text: TYPED, cursor: 4, key: { key: 'z', shift: true }, by: 'person' }, { text: TYPED, cursor: 4, decorations: [{ start: 0, end: 7 }] })).toEqual({
      ask: { subtype: 'ui_prompt_edit', text: HELD, cursor: 4, key: { key: '[withheld: 1 characters]', shift: true }, by: 'person' },
      reply: { text: HELD, cursor: 4, decorations: [{ start: 0, end: 7 }] },
    });
    const held = new WithheldText();
    for (const [subtype, reply, row] of [
      ['ui_prompt_read', { text: TYPED, cursor: 2 }, { text: HELD, cursor: 2 }],
      ['ui_read_selection', { text: TYPED, instance_id: 'm-1' }, { text: HELD, instance_id: 'm-1' }],
    ] as const) {
      held.row('in', request(subtype, { subtype }));
      expect(held.row('out', answer(subtype, reply))).toEqual(answer(subtype, row));
    }
  });

  it("a Client's input and messages, a menu's selection, and what stands in a drawn Input", () => {
    expect(rows({ subtype: 'ui_client_press', element: 'e', event: { type: 'input', kind: 'change', value: TYPED } }, { handled: true, reached: { kind: 'change', value: TYPED } })).toEqual({
      ask: { subtype: 'ui_client_press', element: 'e', event: { type: 'input', kind: 'change', value: HELD } }, reply: { handled: true, reached: { kind: 'change', value: HELD } },
    });
    const message = rows({ subtype: 'ui_message', client: 'c', data: { said: TYPED } }, { handled: true, props: { said: TYPED } });
    expect(JSON.stringify(message)).not.toContain('hunter2');
    expect(message.ask.client).toBe('c');
    const tree = (value: string) => ({ type: 'Box', props: {}, children: ['a label', { type: 'Input', props: { key: 'reply', label: 'Reply', value } }] });
    expect(rows({ subtype: 'ui_render', component: 'ContextMenu', props: { row: { text: 'kept' }, selection: { text: TYPED } } }, { tree: tree(TYPED), props: { selection: { text: TYPED } }, hooked: true })).toEqual({
      ask: { subtype: 'ui_render', component: 'ContextMenu', props: { row: { text: 'kept' }, selection: { text: HELD } } }, reply: { tree: tree(HELD), props: { selection: { text: HELD } }, hooked: true },
    });
  });

  it('what a mod itself writes is kept, and so is every frame with nothing withheld, unchanged', () => {
    const held = new WithheldText();
    for (const [id, body, reply] of [
      ['1', { subtype: 'ui_prompt_fill', text: TYPED }, { filled: true }],
      ['2', { subtype: 'ui_copy', text: TYPED }, { copied: true }],
      ['3', { subtype: 'get_settings' }, { text: TYPED, cursor: 1 }], // a known request's answer is read by its request alone
    ] as const) {
      const asked = request(id, body);
      const answered = answer(id, reply);
      expect(held.row('in', asked)).toBe(asked);
      expect(held.row('out', answered)).toBe(answered);
    }
    const user = { type: 'user', message: { role: 'user', content: TYPED } };
    expect(held.row('out', user)).toBe(user);
  });

  it('an answer whose request was never seen (after an adoption) is withheld by its shape', () => {
    const held = new WithheldText();
    for (const reply of [{ text: TYPED, cursor: 1 }, { text: TYPED, instance_id: 'm' }, { handled: true, value: TYPED }, { handled: true, reached: { value: TYPED } }, { handled: true, props: { a: TYPED } }, { tree: { type: 'Input', props: { value: TYPED } }, hooked: true }]) {
      expect(JSON.stringify(held.row('in', answer('gone', reply)))).not.toContain('hunter2');
    }
  });

  it('withholding twice changes nothing more, and an empty text stays empty', () => {
    const held = new WithheldText();
    const once = held.row('out', request('r', { subtype: 'ui_input', value: TYPED }));
    expect(held.row('out', once)).toBe(once);
    expect(rows({ subtype: 'ui_input', value: '' }, { handled: false }).ask.value).toBe('');
  });
});

describe("a session's journal", () => {
  it('holds none of what was typed while the engine is sent and answers the whole of it, a late answer included', async () => {
    const { session, transport, journal } = scriptedSession({
      responder: handshakeResponder({
        initialize: () => ({ response: { ...INIT_RESPONSE, capabilities: ['ui_surface_v1'] } }),
        ui_attach: () => ({ response: { surfaces: ['desktop'] } }),
        ui_panes: () => ({ response: { panes: [] } }),
      }),
    });
    await session.start();
    const written = (subtype: string) => transport.writes.find((w): w is Extract<StdinFrame, { type: 'control_request' }> => w.type === 'control_request' && w.request.subtype === subtype)!;
    const asked = uiInput(session.control!, { plugin: 'p', handle: 1, kind: 'change', value: TYPED, surface: 'desktop', client_id: 'maws-main' }, { timeoutMs: 20 });
    await expect(asked).rejects.toThrow();
    expect(written('ui_input').request).toMatchObject({ value: TYPED });
    transport.push(answer(written('ui_input').request_id, { handled: true, value: TYPED }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const text = JSON.stringify(journal.rows);
    expect(text).toContain('"ui_input"');
    expect(journal.rows.filter((row) => JSON.stringify(row).includes(HELD))).toHaveLength(2);
    expect(text).not.toContain('hunter2');
  });
});
