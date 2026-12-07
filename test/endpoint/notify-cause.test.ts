// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS15; the composite's section 8,
// "One notice, one road"): the older frame says `cause: 'question'` only for a `waiting` frame told because a sheet's
// question is fresh, where the requests' part did not rise in the same frame and the engine says the kind syncs on the
// present link. Every other frame is today's. H5 (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS9;
// acceptance 7): a `wrote` says `cause: 'message'` where the engine says the `message` kind syncs on the present link.
import { describe, expect, it } from 'vitest';
import type { NotifyFrame } from 'org-protocol';
import { Notifier, type NotifyContext } from '../../src/endpoint/notify';
import type { NotifiedFile, SheetCountedFile } from '../../src/endpoint/state/store';

const T1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';

/**
 * A notifier past its sheets' baseline, its frames kept whole; `syncs` is the engine's word for the `question` kind, and
 * `messages` for the `message` kind, neither given where `syncs` is absent.
 */
function world(syncs?: { value: boolean }, messages: { value: boolean } = { value: false }) {
  const frames: NotifyFrame[] = [];
  let up = true;
  const files: { notified: NotifiedFile; sheets: SheetCountedFile | null } = { notified: {}, sheets: null };
  const ctx: NotifyContext = {
    send: (frame) => {
      if (!up) return false;
      frames.push(frame);
      return frames.length;
    },
    listed: () => ({ project: 'p1' }),
    store: { read: () => files.notified, write: (next) => void (files.notified = next) },
    sheets: { read: () => files.sheets, write: (next) => void (files.sheets = next) },
    log: () => {},
    ...(syncs === undefined ? {} : { storeSyncs: (kind: 'question' | 'message') => (kind === 'question' ? syncs.value : messages.value) }),
  };
  const notifier = new Notifier(ctx);
  notifier.sheetSet(new Set());
  return {
    notifier,
    take: () => frames.splice(0),
    down: () => void (up = false),
    up: () => void (up = true),
  };
}

const raised = (request: string) => ({ kind: 'raised', session: T1, project: 'p1', sub: null, body: { request } });

describe('the older frame’s cause (QS15)', () => {
  it('is `question` on a frame for a sheet’s new question while the kind syncs', () => {
    const w = world({ value: true });
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'waiting', pending: 1, cause: 'question' }]);
  });

  it('is absent while the kind does not sync on the present link, and where no engine word is given', () => {
    for (const w of [world({ value: false }), world()]) {
      w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
      expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'waiting', pending: 1 }]);
    }
  });

  it('is absent on a frame in which the requests’ part also rose, and on a request’s own frame', () => {
    const w = world({ value: true });
    w.down();
    w.notifier.requestMessage(raised('r1'));
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.up();
    w.notifier.welcome();
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'waiting', pending: 2 }]);
    w.notifier.requestMessage(raised('r2'));
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'waiting', pending: 3 }]);
  });

  it('is absent on a settled frame', () => {
    const syncs = { value: true };
    const w = world(syncs);
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.take();
    w.notifier.sheet(T1, T1, [], [], 's2');
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'settled', pending: 0 }]);
  });
});

/** A to-human message of T1 at `seq`, as RL10 hands it on. */
const wrote = (seq: number) => ({ kind: 'host', session: T1, project: 'p1', sub: null, body: { event: { kind: 'message', writer: `mini/${T1}`, seq, text: 'Done.' } } });

describe('the older frame’s cause for a message (MS9)', () => {
  it('is `message` on a `wrote` while the message kind syncs, and absent while it does not or where no engine word is given', () => {
    const messages = { value: true };
    const w = world({ value: false }, messages);
    w.notifier.hostMessage(wrote(1));
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'wrote', pending: 0, cause: 'message' }]);
    messages.value = false;
    w.notifier.hostMessage(wrote(2));
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'wrote', pending: 0 }]);
    const none = world();
    none.notifier.hostMessage(wrote(1));
    expect(none.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'wrote', pending: 0 }]);
  });

  it('is told as the engine says it when a held `wrote` goes at a welcome, and never on another frame', () => {
    const messages = { value: false };
    const w = world({ value: false }, messages);
    w.down();
    w.notifier.hostMessage(wrote(1));
    w.up();
    w.notifier.welcome(); // the held ones go before this link's list of the kind is answered
    expect(w.take()).toEqual([{ t: 'notify', session: T1, project: 'p1', kind: 'wrote', pending: 0 }]);
    messages.value = true;
    w.notifier.sheet(T1, T1, ['q1'], ['q1'], 's1');
    w.notifier.requestMessage(raised('r1'));
    expect(w.take().map((frame) => frame.cause)).toEqual([undefined, undefined]);
  });
});
