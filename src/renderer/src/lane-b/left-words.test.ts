// RW11 H3: what a person wrote for a session of a removed machine and never sent, each thing once (./left-words.ts).
import { beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Intent } from '@shared/ipc/schema/intent';
import { addressOf } from '@shared/machine/address';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { docOf, paragraph } from '../composer/editor/doc';
import { draftOf, leaveWritten, rememberedDraft, rememberRemoteDraft, resetRemoteDrafts } from '../composer/editor/drafts';
import { useIntents } from '../stores/intents';
import { NOT_SENT_HERE, wordsLeftHere } from './left-words';
import { saveRemoteDraft } from './remote-drafts';

const S = addressOf(OTHER_MACHINE, 'one' as AppSessionId);
const doc = (text: string) => docOf([paragraph({ type: 'text', text })]);
const messages = (...given: Partial<Intent>[]) =>
  useIntents.setState({ intents: new Map(given.map((m, i) => [String(i), { id: String(i), kind: 'message', to: S, machine: 'Studio', why: null, hidden: false, draft: null, text: null, ...m } as Intent])) });
beforeEach(() => (resetRemoteDrafts(), messages()));

it('a message on its way as the machine went is one nobody can say arrived', () => {
  messages({ stands: 'out', text: 'run it' });
  expect(wordsLeftHere(S)).toEqual([{ said: 'Studio can’t say whether this arrived', text: 'run it' }]);
});

it('a draft that is a message’s own words is that message’s to say, dismissed or not', () => {
  rememberRemoteDraft(S, doc('run it'));
  const draft = rememberedDraft(S)!.updatedAt;
  messages({ stands: 'not-sent', text: 'run it', draft });
  expect(wordsLeftHere(S)).toEqual([{ said: NOT_SENT_HERE, text: 'run it' }]);
  messages({ stands: 'unknown', text: 'run it', draft, hidden: true });
  expect(wordsLeftHere(S)).toEqual([]);
  messages({ stands: 'not-sent', text: null, draft }); // its line hasn't the words: the draft has
  expect(wordsLeftHere(S)).toEqual([{ said: NOT_SENT_HERE, text: 'run it' }]);
});

it('the newest save not yet taken is what stands, a clear too', () => {
  leaveWritten(S, 'as the box closed');
  const { client } = fakeClient({ 'session.saveDraft': () => new Promise(() => {}) } as never);
  void saveRemoteDraft(client, S, draftOf(doc('given back since'), new Date().toISOString()), () => {});
  expect(wordsLeftHere(S).map(({ text }) => text)).toEqual(['given back since']);
  void saveRemoteDraft(client, S, null, () => {});
  expect(wordsLeftHere(S)).toEqual([]);
});
