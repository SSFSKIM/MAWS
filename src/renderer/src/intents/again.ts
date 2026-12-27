// RW6: what a person does with a message that did not simply go: send it again, take its words back, or let it go. Each
// has one winner in main, whatever window or box pressed, and acts only once main says it won.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { giveBackWords } from '../composer/editor/controller';
import { clearLineDraft } from '../composer/editor/line-draft';
import { serializeDraft } from '../composer/editor/serialize';
import { goFromBox } from '../composer/editor/submit';
import { heldWords, portSends, sessionControls } from '../session/controls/controls-for';
import { conversationOf, runsWhere } from '../sessions/runs-where';
import { applyIntent, cancelLost, forgetIntent, intentOf } from '../stores/intents';
import { pressAgain, type Go } from './press';
import { boxDocOf, wordsIn, type IntentDoc } from './words';

/** The words back where they are typed: into the session's box, or by `give` into the field of the surface that sent them. */
export type Give = (text: string) => void;
function giveBack(client: MawsBridge, intent: Intent, give?: Give): void {
  const words = wordsIn(intent);
  if (words === null) return;
  if (give !== undefined && words.from === 'content') give(intent.text ?? '');
  else giveBackWords(client, intent.to as AppSessionId, boxDocOf(words), intent.draft);
}

const won = async (asked: Promise<{ ok: true; value: { won: boolean } } | { ok: false }>): Promise<boolean> => {
  const answer = await asked;
  return answer.ok && answer.value.won;
};

export async function cancelMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (!(await won(client.invoke('intent.cancel', { id: intent.id })))) return cancelLost(intent.id);
  if (intent.doubt) return; // its first attempt may have arrived: the line goes on saying so, and keeps the words
  forgetIntent(intent.id);
  giveBack(client, intent, give);
}

export async function editMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (!(await won(client.invoke('intent.close', { id: intent.id })))) return;
  forgetIntent(intent.id);
  giveBack(client, intent, give);
}

export async function dismissMessage(client: MawsBridge, intent: Intent): Promise<void> {
  if (!(await won(client.invoke('intent.close', { id: intent.id })))) return;
  forgetIntent(intent.id);
  if (intent.draft !== null) await clearLineDraft(client, intent.to as AppSessionId, intent.draft);
}

export async function sendMessageAgain(client: MawsBridge, intent: Intent): Promise<void> {
  const words = wordsIn(intent);
  const pressedAt = Date.now();
  if (words === null || !(await won(client.invoke('intent.again', { id: intent.id, pressedAt })))) return;
  // unless main's word of the new press came first, which can already be its end
  if (intentOf(intent.id)?.pressedAt !== pressedAt) applyIntent({ ...intent, stands: 'ready', why: null, code: null, asking: false, hold: null, pressedAt });
  await pressAgain(client, intent, goOf(client, intent.to as AppSessionId, words), () => giveBack(client, intent));
}

function goOf(client: MawsBridge, appSessionId: AppSessionId, words: IntentDoc): Go {
  if (words.from === 'content') return portSends(client, appSessionId, words.content, words.options);
  return (press) => {
    const controls = sessionControls(appSessionId, client);
    if (controls === null) return Promise.resolve({ disposition: 'refused', started: false, reason: heldWords(appSessionId) });
    const cwd = runsWhere(appSessionId);
    // as it was pressed: a message once, whatever it begins with
    const s = serializeDraft(words.doc, { sessionId: conversationOf(appSessionId), cwd, literal: true });
    return goFromBox(client, controls, { appSessionId, s, doc: words.doc, cwd, ...(words.when !== undefined && { when: words.when }) })(press);
  };
}
