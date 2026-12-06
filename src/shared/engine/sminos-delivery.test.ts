// The receipt of a message sminos recorded (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, the receipt;
// M4): the ids of the messages a transcript row carries as delivered. The rows are the four shapes M0's fourth question
// found a guarded `send`'s message arriving as (.doperpowers/sde/2026-12-04-peer-sessions-design/m0-q4.md, "Does the
// delivered message carry its id"), written here by hand from that record with their words replaced, and the shapes the
// delivery reader already knew.
import { describe, expect, it } from 'vitest';
import { deliveredMessageIds, sminosMessageId } from './sminos-delivery';

const frame = (id: string, from = 'human') => `[sminos message from ${from} id=${id}]`;
const NOTE = '[sminos] A note from sminos on this machine, not from the sender above: it woke this session to deliver this.';

describe('the receipt of a sminos message', () => {
  it('reads the id a message frame names, and none from any other line', () => {
    expect(sminosMessageId(frame('ebd5fd84'))).toBe('ebd5fd84');
    expect(sminosMessageId(frame('0a1b2c3d', '"odd, alias"'))).toBe('0a1b2c3d');
    expect(sminosMessageId('[sminos chat p ab12:3 from human → @you]')).toBeNull();
    expect(sminosMessageId(`${frame('ebd5fd84')} and more`)).toBeNull();
    expect(sminosMessageId('id=ebd5fd84]')).toBeNull();
  });

  it('finds it in a woken thread’s prompt: a user row of origin human, the frame its first line', () => {
    const row = { type: 'user', uuid: 'u1', origin: { kind: 'human' }, promptSource: 'queued', queueSkipSlashCommands: true, message: { role: 'user', content: `${frame('ebd5fd84')}\nare you there?\n\n${NOTE}` } };
    expect(deliveredMessageIds(row)).toEqual(['ebd5fd84']);
  });

  it('finds it in a live idle thread’s prompt, which sminos submits as the person’s', () => {
    const row = { type: 'user', uuid: 'u2', origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: `${frame('c376b053')}\nare you there?` } };
    expect(deliveredMessageIds(row)).toEqual(['c376b053']);
  });

  it('finds it mid-turn in the plugin note the model reads, and not in the bridge’s mirror line beside it', () => {
    const note = { type: 'attachment', uuid: 'n3', attachment: { type: 'plugin_note', plugin: 'sminos', sentAs: 'system', content: [`${frame('68910c7d')}\nare you there?`] } };
    const mirror = { type: 'system', uuid: 's3', subtype: 'informational', content: `sminos: delivered: ${frame('68910c7d')} are you there?` };
    expect(deliveredMessageIds(note)).toEqual(['68910c7d']);
    expect(deliveredMessageIds(mirror)).toEqual([]);
  });

  it('finds it in the cross-session envelope a thread woken with no endpoint reads', () => {
    const body = `${frame('2f039e9b')}\nare you there?\n\n${NOTE}`;
    const row = { type: 'user', uuid: 'u4', origin: { kind: 'peer', from: 'unknown', name: 'human' }, message: { role: 'user', content: `Another Claude session sent a message:\n<cross-session-message from-name="human">\n${body}\n</cross-session-message>` } };
    expect(deliveredMessageIds(row)).toEqual(['2f039e9b']);
  });

  it('finds it in the rows the delivery reader already knew: a bridge append and a queued command', () => {
    const appended = { type: 'user', uuid: 'u5', isMeta: true, origin: { kind: 'plugin', name: 'sminos' }, message: { role: 'user', content: [{ type: 'text', text: `${frame('1234abcd')}\nwords` }] } };
    const queued = { type: 'attachment', uuid: 'q6', attachment: { type: 'queued_command', prompt: `${frame('5678ef01')}\nwords`, origin: { kind: 'plugin', name: 'sminos' } } };
    expect(deliveredMessageIds(appended)).toEqual(['1234abcd']);
    expect(deliveredMessageIds(queued)).toEqual(['5678ef01']);
  });

  // Only a row sminos's push can have made carries the message (sminos's own reader, `_delivered_text`): a frame the
  // person typed or pasted at a prompt's start, or another plugin's prompt, settles nothing while the message waits.
  it('finds none in a prompt sminos did not push: one the person typed or queued, another plugin’s, as the user or queued', () => {
    const text = `${frame('ebd5fd84')}\nare you there?`;
    const typed = { type: 'user', uuid: 'h1', origin: { kind: 'human' }, promptSource: 'user', message: { role: 'user', content: text } };
    const queuedByHand = { type: 'user', uuid: 'h2', origin: { kind: 'human' }, promptSource: 'queued', message: { role: 'user', content: text } };
    const asUser = { type: 'user', uuid: 'h3', origin: { kind: 'plugin', name: 'elsewhere', asUser: true }, message: { role: 'user', content: text } };
    const queued = { type: 'attachment', uuid: 'h4', attachment: { type: 'queued_command', prompt: text, origin: { kind: 'plugin', name: 'elsewhere' } } };
    for (const row of [typed, queuedByHand, asUser, queued]) expect(deliveredMessageIds(row)).toEqual([]);
  });

  it('reads past the receipt marker a push of sminos’s may open with, to the frame after it', () => {
    const marker = `[sminos receipt ${'a'.repeat(24)}.${'b'.repeat(16)} attempt 1]`;
    const row = { type: 'user', uuid: 'm1', origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: `${marker}\n${frame('c376b053')}\nare you there?` } };
    expect(deliveredMessageIds(row)).toEqual(['c376b053']);
  });

  // sminos's legacy push joins one writer's owed events in one text (`SendDelivery.runs`, frames after a blank line), but
  // leaves such a line in a writer's own words as written: a later frame cannot be told from a quote, so it settles
  // nothing (sminos's own `frame_landed` claims none). A receipt missed so leaves the line recorded, which fails closed.
  it('reads only the frame a pushed text opens with, never a later one after a blank line', () => {
    const batch = `${frame('0a0a0a0a')}\nthe earlier one\n\n${frame('ebd5fd84')}\nare you there?`;
    const live = { type: 'user', uuid: 'b1', origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: batch } };
    const note = { type: 'attachment', uuid: 'b2', attachment: { type: 'plugin_note', plugin: 'sminos', sentAs: 'system', content: [batch] } };
    const enveloped = { type: 'user', uuid: 'b3', origin: { kind: 'peer', from: 'unknown', name: 'human' }, message: { role: 'user', content: `Another Claude session sent a message:\n<cross-session-message from-name="human">\n${batch}\n</cross-session-message>` } };
    for (const row of [live, note, enveloped]) expect(deliveredMessageIds(row)).toEqual(['0a0a0a0a']);
  });

  it('finds none in a row that carries no message: another plugin’s note, a frame with nothing after it, a frame further down', () => {
    const other = { type: 'attachment', uuid: 'n7', attachment: { type: 'plugin_note', plugin: 'elsewhere', content: [`${frame('68910c7d')}\nwords`] } };
    const bare = { type: 'user', uuid: 'u8', origin: { kind: 'human' }, message: { role: 'user', content: frame('ebd5fd84') } };
    const quoted = { type: 'user', uuid: 'u9', origin: { kind: 'human' }, message: { role: 'user', content: `look at this:\n${frame('ebd5fd84')}\nwords` } };
    const answer = { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: `${frame('ebd5fd84')}\nwords` }] } };
    for (const row of [other, bare, quoted, answer]) expect(deliveredMessageIds(row)).toEqual([]);
  });
});
