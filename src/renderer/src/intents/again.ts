// RW6: what a person does with a message that did not simply go: send it again, take its words back, or let it go. Each
// has one winner in main, whatever window or box pressed, and acts only once main says it won.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { boxOf, giveBackWords } from '../composer/editor/controller';
import { clearLineDraft } from '../composer/editor/line-draft';
import { serializeDraft } from '../composer/editor/serialize';
import { goFromBox } from '../composer/editor/submit';
import { heldWords, portSends, sessionControls } from '../session/controls/controls-for';
import { conversationOf, runsWhere } from '../sessions/runs-where';
import { applyIntent, cancelLost, forgetIntent, intentOf } from '../stores/intents';
import { pressAgain, type Go } from './press';
import { boxDocOf, plainText, wordsIn, type IntentDoc } from './words';

/** The words back where they are typed: into the session's box, or by `give` into the plain field of the surface that sent them, which takes only what it could have sent. */
export type Give = (text: string) => void;
function giveBack(client: MawsBridge, intent: Intent, give?: Give): void {
  const words = wordsIn(intent);
  if (words === null) return;
  const plain = give === undefined ? null : plainText(words);
  if (plain !== null) give!(plain);
  else giveBackWords(client, intent.to as AppSessionId, boxDocOf(words), intent.draft);
}

const won = async (asked: Promise<{ ok: true; value: { won: boolean } } | { ok: false }>): Promise<boolean> => {
  const answer = await asked;
  return answer.ok && answer.value.won;
};

export async function cancelMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (!(await won(client.invoke('intent.cancel', { id: intent.id, press: intent.press })))) return cancelLost(intent.id);
  if (intent.doubt) return; // its first attempt may have arrived: the line goes on saying so, and keeps the words
  forgetIntent(intent.id);
  giveBack(client, intent, give);
}

/** Its words are the caller's from here; false: somebody else let the message go first. */
export async function takeWords(client: MawsBridge, intent: Intent): Promise<boolean> {
  if (!(await won(client.invoke('intent.close', { id: intent.id, press: intent.press, as: 'edit' })))) return false;
  forgetIntent(intent.id);
  return true;
}
export async function editMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (!(await takeWords(client, intent))) return;
  const { less, draft } = intent;
  if (!less || draft === null) return giveBack(client, intent, give);
  await clearLineDraft(client, intent.to as AppSessionId, draft); // it holds the files too, which are in the session
  giveBack(client, { ...intent, draft: null }, give);
}

/** The line goes; main keeps the record while a terminal may still take the message in, and until its stored draft is cleared (./connect.ts). */
export async function dismissMessage(client: MawsBridge, intent: Intent): Promise<void> {
  if (!(await won(client.invoke('intent.close', { id: intent.id, press: intent.press, as: 'dismiss' })))) return;
  const held = intentOf(intent.id);
  if (held !== undefined) applyIntent({ ...held, hidden: true });
}

/** Settles once the message is this window's to send, or another's: how it goes from there is its line's to say. */
export async function sendMessageAgain(client: MawsBridge, intent: Intent): Promise<void> {
  const words = wordsIn(intent);
  if (words === null) return;
  const to = intent.to as AppSessionId;
  const pressedAt = Date.now();
  const conversation = conversationOf(to);
  const answer = await client.invoke('intent.again', { id: intent.id, press: intent.press, pressedAt, conversation });
  if (!answer.ok || !answer.value.won) return;
  const { press } = answer.value;
  const again: Intent = { ...intent, press, stands: 'ready', why: null, code: null, asking: false, hold: null, pressedAt };
  // unless main's word of the new press came first, which can already be its end
  if (intentOf(intent.id)?.press !== press) applyIntent(again);
  void pressAgain(client, again, conversation, goOf(client, to, words, intent.after), boxOf(client, to, boxDocOf(words), intent.draft));
}

function goOf(client: MawsBridge, appSessionId: AppSessionId, words: IntentDoc, after: boolean): Go {
  if (words.from === 'content') return portSends(client, appSessionId, words.content, words.options);
  return (press) => {
    const controls = sessionControls(appSessionId, client);
    if (controls === null) return Promise.resolve({ disposition: 'refused', started: false, reason: heldWords(appSessionId) });
    const cwd = runsWhere(appSessionId);
    // as it was pressed: a message once, whatever it begins with
    const s = serializeDraft(words.doc, { sessionId: conversationOf(appSessionId), cwd, literal: true });
    return goFromBox(client, controls, { appSessionId, s, doc: words.doc, cwd, ...(after && { when: 'after' as const }) })(press);
  };
}
