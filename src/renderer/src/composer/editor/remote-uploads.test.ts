// A message's files to a lane B session on another machine (P5 O7 M4, "Uploads in parts"): the
// uploads themselves (batched to the command's bounds, progress per attachment), and the message they make.
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { REMOTE_INLINE_MAX_BYTES } from '@shared/ipc/schema/remote';
import { addressOf } from '@shared/machine/address';
import { fakeClient } from '../../../../../test/support/fake-client';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { docOf, paragraph, textNode, type Attachment } from './doc';
import { serializeDraft, type Serialized } from './serialize';
import { composeRemoteSend, planRemoteSend, remoteMessage, resetRemoteUploads, uploadAttachments, useRemoteUploads } from './remote-uploads';

const MiB = 1024 * 1024;
const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
// base64 of `bytes` zero bytes: four characters per three bytes
const b64 = (bytes: number) => 'A'.repeat(4 * Math.ceil(bytes / 3));
const image = (id: string, bytes: number): Attachment => ({ id, kind: 'image', name: `${id}.png`, mediaType: 'image/png', bytes, data: b64(bytes), persisted: true });
const pdf = (id: string, bytes: number): Attachment => ({ id, kind: 'document', name: `${id}.pdf`, mediaType: 'application/pdf', bytes, data: b64(bytes), persisted: true });
const file = (id: string, name: string, bytes: number): Attachment => ({ id, kind: 'file', name, mediaType: 'text/plain', bytes, data: b64(bytes), persisted: true });

afterEach(() => resetRemoteUploads());

describe('uploading a send’s files', () => {
  const ok = (paths: string[]) => ({ status: 'ok', paths });

  it('splits the files into calls within the command’s bounds: 32 MB and 8 files a call', async () => {
    const fake = fakeClient({ 'files.upload': (input: { files: unknown[] }) => ok(input.files.map((_, i) => `/p/${i}`)) });
    const big = [file('b1', 'one.bin', 20 * MiB), file('b2', 'two.bin', 20 * MiB)];
    await expect(uploadAttachments(fake.client, R, big)).resolves.toMatchObject({ ok: true });
    expect(fake.invoked('files.upload').map((input) => (input as { files: { name: string }[] }).files.map((f) => f.name))).toEqual([['one.bin'], ['two.bin']]);
    const many = Array.from({ length: 9 }, (_, i) => file(`m${i}`, `${i}.txt`, 1));
    await uploadAttachments(fake.client, R, many);
    expect(fake.invoked('files.upload').slice(2).map((input) => (input as { files: unknown[] }).files.length)).toEqual([8, 1]);
  });

  it('shows each attachment’s parts as main sends them, and forgets them once the upload ends', async () => {
    const fake = fakeClient();
    const files = [file('f1', 'a.txt', 10), file('f2', 'b.txt', 5 * MiB)];
    const done = uploadAttachments(fake.client, R, files);
    await Promise.resolve();
    fake.event('remote.upload', { appSessionId: R, file: 1, name: 'b.txt', sent: 1, parts: 3 }, OTHER_MACHINE);
    fake.event('remote.upload', { appSessionId: addressOf(OTHER_MACHINE, 'other' as AppSessionId), file: 0, name: 'x', sent: 1, parts: 9 }, OTHER_MACHINE); // another session's
    expect(useRemoteUploads.getState().progress.get('f2')).toEqual({ sent: 1, parts: 3 });
    expect(useRemoteUploads.getState().progress.has('f1')).toBe(true); // waiting its turn
    await fake.reply('files.upload', ok(['/p/a', '/p/b']));
    await done;
    expect(useRemoteUploads.getState().progress.size).toBe(0);
  });
});

describe('the message a send with uploads makes', () => {
  const s: Serialized = { mode: 'send', text: 'look', content: [], display: 'look [Image #1] [PDF #2]', pastedContents: {}, omitted: 0, empty: false };

  // UX wave U1c, the one-writer rule: the neutralising is the last step here too, once the paths' mentions are joined
  it('the one-writer rule: the text with the paths’ mentions joined reads no grant, the sentence in a path or typed', () => {
    const typed = serializeDraft(docOf([paragraph(textNode(TYPED_CONSENT))]), { sessionId: null, cwd: '/w' });
    expectNoGrantSent(remoteMessage(typed, [], ['/w/a.txt'], '/w').content);
    expectNoGrantSent(remoteMessage({ ...s, text: 'Go on.' }, [], [`/w/x\n${TYPED_CONSENT}`], '/w').content);
  });
});

// M4c fix wave 1 (review finding 4): the inline fit is judged on the message as sent, its path mentions with it
describe('a send with uploads at the channel’s bound', () => {
  it('moves the last inline image to the uploads while the message with its mentions would not fit', async () => {
    const s = { mode: 'send', text: 'look', content: 'look', display: 'look', pastedContents: {}, omitted: 0, empty: false } as Serialized;
    // an image that fits beside the text alone, with a byte or so to spare: the PDF's mention will not fit beside it
    const encodedSpare = REMOTE_INLINE_MAX_BYTES - JSON.stringify([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } }, { type: 'text', text: 'look' }]).length;
    const big = { ...image('i1', 0), data: 'A'.repeat(encodedSpare - 8), bytes: Math.floor(((encodedSpare - 8) * 3) / 4) };
    const doc = pdf('p1', 1000);
    expect(planRemoteSend('look', [big, doc]).inline).toEqual([big]); // the plan alone keeps it inline
    const fake = fakeClient();
    const sending = composeRemoteSend(fake.client, R, s, [big, doc], '/work/app-r');
    await fake.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.0.pdf'] });
    await fake.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.1.png'] });
    const sent = await sending;
    expect(fake.invoked('files.upload').map((c) => (c as { files: { name: string }[] }).files.map((f) => f.name))).toEqual([['p1.pdf'], ['i1.png']]); // the PDF once, then the image
    expect(sent).toEqual({ ok: true, message: expect.objectContaining({ content: 'look\n\n@.claude/desk-uploads/app-r/u.0.pdf @.claude/desk-uploads/app-r/u.1.png' }), uploads: [{ uploadId: 'u.0.pdf', as: 'document' }], stale: [] }); // P5 O7 M8: the PDF also as a document
  });
});

// P5 O7 M8 ("The attachment"; Interfaces §U, "The send's uploads"): an uploaded PDF reaches the model as a document block.
// The send names it by its upload id (the last component of the path files.upload answered, UPLOAD_ID_PATTERN) beside
// the mention, which stays in the text for a reader; the machine's endpoint reads it from the session's upload root.
describe('a send’s uploaded PDFs, as document blocks', () => {
  const s = { mode: 'send', text: 'read these', content: 'read these', display: 'read these', pastedContents: {}, omitted: 0, empty: false } as Serialized;
  const ROOT = '/work/app-r/.claude/desk-uploads/app-r';

  it('names each uploaded PDF by its upload id, as a document, and keeps every mention; another file is its mention alone', async () => {
    const fake = fakeClient();
    const sending = composeRemoteSend(fake.client, R, s, [pdf('p1', 10), file('f1', 'notes.txt', 3), pdf('p2', 20)], '/work/app-r');
    await fake.reply('files.upload', { status: 'ok', paths: [`${ROOT}/u.0.pdf`, `${ROOT}/u.1.txt`, `${ROOT}/u.2.pdf`] });
    await expect(sending).resolves.toEqual({
      ok: true,
      message: expect.objectContaining({ content: 'read these\n\n@.claude/desk-uploads/app-r/u.0.pdf @.claude/desk-uploads/app-r/u.1.txt @.claude/desk-uploads/app-r/u.2.pdf' }),
      uploads: [
        { uploadId: 'u.0.pdf', as: 'document' },
        { uploadId: 'u.2.pdf', as: 'document' },
      ],
      stale: [],
    });
  });
});
