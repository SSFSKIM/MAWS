// RW6: what a person does with a message that did not simply go: send it again, take its words back, or let it go. Each
// has one winner in main, whatever window or box pressed, and acts only once main says it won.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { isAddress, machineOf } from '@shared/machine/address';
import { useSessions } from '../stores/sessions';
import { isRemoteLaneA, remoteMachineName } from '../lane-a/remote-session';
import { LANE_A_WORDS } from '../session/controls/lane-a';
import { attachmentsOf } from '../composer/editor/doc';
import { giveBackWords, warn } from '../composer/editor/controller';
import { serializeDraft } from '../composer/editor/serialize';
import { appendHistory, goFromBox } from '../composer/editor/submit';
import { isRemoteLaneB } from '../lane-b/remote-session';
import { heldWords, portSends, sessionControls } from '../session/controls/controls-for';
import { conversationOf, runsWhere } from '../sessions/runs-where';
import { applyIntent, cancelLost, forgetIntent, intentOf } from '../stores/intents';
import { pressAgain, type Go } from './press';
import { rowsGiven } from './rows';
import { boxDocOf, plainText, waitedText, wordsIn, type IntentDoc } from './words';

/** The words back where they are typed: into the session's box, or by `give` into the plain field of the surface that sent them, which takes only what it could have sent. Settles once they are there. */
export type Give = (text: string) => void;
async function giveBack(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  const words = wordsIn(intent);
  if (words === null) return;
  const plain = give === undefined ? null : plainText(words);
  if (plain !== null) return give!(plain);
  await giveBackWords(client, intent.to as AppSessionId, boxDocOf(words), intent.draft, intent.less);
}

/** Whether main did as asked. If not, it had it otherwise first, or, `why`, couldn't write it down, and it stands as it did. */
async function won({ id }: Intent, asked: Promise<{ ok: true; value: { won: boolean; why?: string | undefined } } | { ok: false }>): Promise<boolean> {
  const answer = await asked;
  if (answer.ok && answer.value.won) return true;
  if (answer.ok && answer.value.why !== undefined) warn(answer.value.why);
  else lost(id);
  return false;
}

/** It had gone out, unless this window has heard of another end since. */
function lost(id: string): void {
  const stands = intentOf(id)?.stands;
  if (stands === 'ready' || stands === 'waits' || stands === 'out') cancelLost(id);
}

export async function cancelMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (!(await won(intent, client.invoke('intent.cancel', { id: intent.id, press: intent.press })))) return;
  if (intent.stands === 'waits') return; // the choice is undone, and the line keeps the words
  if (intent.doubt) return; // its first attempt may have arrived: the line goes on saying so, and keeps the words
  forgetIntent(intent.id);
  void giveBack(client, intent, give);
}

/** Its words are the caller's from here; false: they are not, and the person is told why. */
export async function takeWords(client: MawsBridge, intent: Intent): Promise<boolean> {
  if (!(await won(intent, client.invoke('intent.close', { id: intent.id, press: intent.press, as: 'edit' })))) return false;
  forgetIntent(intent.id);
  return true;
}
/** Its words are where the person has them: main lets go of what it kept of one that waited. */
export const boxed = (client: MawsBridge, { id }: Intent): void => void client.invoke('intent.boxed', { id });

export async function editMessage(client: MawsBridge, intent: Intent, give?: Give): Promise<void> {
  if (await takeWords(client, intent)) void giveBack(client, intent, give).then(() => boxed(client, intent));
}

/** The line goes; main keeps the record while a terminal may still take the message in, and until its stored draft is cleared (./connect.ts). */
export async function dismissMessage(client: MawsBridge, intent: Intent): Promise<void> {
  if (!(await won(intent, client.invoke('intent.close', { id: intent.id, press: intent.press, as: 'dismiss' })))) return;
  const held = intentOf(intent.id);
  if (held !== undefined) applyIntent({ ...held, hidden: true });
}

/** "Send when X is back": how it stands from there is main's to say, as it is where nothing could be kept. */
export async function waitForMachine(client: MawsBridge, intent: Intent): Promise<void> {
  const goes = waitedText(intent);
  if (goes !== null) await client.invoke('intent.wait', { id: intent.id, press: intent.press, goes });
}

/** Settles once the message is this window's to send, or another's: how it goes from there is its line's to say. `resume`: Resume & send (RW10 G2). */
export async function sendMessageAgain(client: MawsBridge, intent: Intent, resume?: true): Promise<void> {
  const words = wordsIn(intent);
  if (words === null) return;
  const to = intent.to as AppSessionId;
  const pressedAt = Date.now();
  const conversation = conversationOf(to);
  const go = goOf(client, to, words, intent.after, intent.less);
  const answer = await client.invoke('intent.again', { id: intent.id, press: intent.press, pressedAt, conversation, rows: rowsGiven(to) });
  if (!answer.ok || !answer.value.won) return;
  const { press } = answer.value;
  const again: Intent = { ...intent, press, stands: 'ready', why: null, code: null, asking: false, hold: null, pressedAt, waitable: false, until: null, back: false };
  // unless main's word of the new press came first, which can already be its end
  if (intentOf(intent.id)?.press !== press) applyIntent(again);
  void pressAgain(client, again, conversation, go, { back: () => void giveBack(client, intent) }, resume);
}

function goOf(client: MawsBridge, appSessionId: AppSessionId, words: IntentDoc, after: boolean, less: boolean): Go {
  // This new press names the terminal shown now, not a launch learned while intent.again was answering.
  const files = words.from === 'box' ? attachmentsOf(words.doc).length > 0 : typeof words.content !== 'string' && words.content.some((block) => block.type !== 'text');
  const remote = isAddress(appSessionId) && machineOf(appSessionId) !== client.localMachine;
  const terminal = isRemoteLaneA(appSessionId);
  if (remote && (files || less) && !terminal && (less || (!useSessions.getState().listed.has(appSessionId) && !useSessions.getState().records.has(appSessionId)))) {
    return async () => ({ disposition: 'refused', started: false, reason: LANE_A_WORDS.checkingMedia(remoteMachineName(appSessionId)) });
  }
  const shown = remote && (files || less) ? sessionControls(appSessionId, client) : undefined;
  if (words.from === 'content') {
    const send = portSends(client, appSessionId, words.content, words.options, shown);
    // Inline edits keep the display and wire content, not the paste bindings. Only plain words agree.
    const { origin, display, when } = words.options;
    if (origin !== 'composer' || when !== 'after' || display === undefined || display !== words.content || !isRemoteLaneB(appSessionId)) return send;
    return async (press) => {
      const result = await send(press);
      if (result.disposition === 'sent' || result.disposition === 'queued') appendHistory(client, appSessionId, { display, pastedContents: {} }, null, press.conversation);
      return result;
    };
  }
  return (press) => {
    const controls = shown === undefined ? sessionControls(appSessionId, client) : shown;
    if (controls === null) return Promise.resolve({ disposition: 'refused', started: false, reason: heldWords(appSessionId) });
    const cwd = runsWhere(appSessionId);
    // as it was pressed: a message once, whatever it begins with
    const s = serializeDraft(words.doc, { sessionId: conversationOf(appSessionId), cwd, literal: true });
    return goFromBox(client, controls, { appSessionId, s, doc: words.doc, cwd, ...(after && { when: 'after' as const }) })(press);
  };
}
