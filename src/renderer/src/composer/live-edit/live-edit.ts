// The mounted message box's side of `prompt.edit` (U4 of the mod client repair; ./sync.ts is the round trips). Told only
// for a session whose engine is attached on this Mac through a host that keeps the typed text out of its journal. An
// answer that rewrote the box goes in as one transaction, a step of its own in the undo history, moved past whatever the
// person did since it was asked; where they changed the very words it rewrites, theirs stand and it is dropped, the box as
// it now is being told next. While an input method composes nothing is told and nothing is put in (Korean is typed so).
import type { Editor } from '@tiptap/core';
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history';
import type { Node as ProseNode } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { listenToLaunch } from '../../lane-b/open-launch'; // RW5
import { remoteUnavailableOf } from '../../lane-b/remote-unavailable';
import { useSessions } from '../../stores/sessions';
import { hardBreak, textNode } from '../editor/doc';
import { closeSuggestions, suggesting } from '../editor/extensions';
import { flatten, offsetAt, posAt, splicesTo, type Flat } from './flat';
import { isPainted, painted } from './paint';
import { DraftSync, type Answer, type Box, type Change, type PromptKey } from './sync';

const ANSWER = 'composerModAnswer'; // on a transaction an answer made
const COMPOSED_MS = 50; // ProseMirror reads the last of a composition from the page a moment after it ends
const KEY_MS = 100; // how long after its key an edit is still that key's

const NAMED: Readonly<Record<string, string>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end',
  Enter: 'return', Tab: 'tab', Backspace: 'backspace', Delete: 'delete', ' ': 'space',
};
/** A key as the engine names it; null for one that names no edit. */
export function promptKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey'>): PromptKey | null {
  const key = NAMED[event.key] ?? ([...event.key].length === 1 ? event.key : null);
  return key === null ? null : { key, ...(event.ctrlKey && { ctrl: true as const }), ...(event.shiftKey && { shift: true as const }), ...((event.metaKey || event.altKey) && { meta: true as const }) };
}

const boxOf = (doc: ProseNode, head: number): Box => {
  const flat = flatten(doc);
  return { text: flat.text, cursor: offsetAt(flat, head) };
};
const plain = (text: string): string => text.replace(/\r\n?/g, '\n');

interface Sent {
  doc: ProseNode;
  flat: Flat;
  cursor: number;
  since: Mapping; // what the person did to it after it was sent
  acted: boolean; // they did something, were it only to move the caret
  replaced: boolean; // the app put another document in its place, or the person undid or redid what it was told of
}

/** The answer as a transaction over the box as it now stands; null when it cannot go in without changing what came after it. */
export function rewriting(state: EditorState, sent: Pick<Sent, 'doc' | 'flat' | 'since' | 'acted'>, answer: Pick<Answer, 'text' | 'cursor'>): Transaction | null {
  const { flat } = sent;
  const splices = splicesTo(flat, plain(answer.text));
  if (splices === null) return null;
  const { tr } = state;
  for (const { start, end, insert } of splices.reverse()) {
    const [from, to] = [posAt(flat, start), posAt(flat, end)];
    // words that go in between two others go nowhere once either is gone: it may be what they were for
    if (from === to && (sent.since.mapResult(from, 1).deletedBefore || sent.since.mapResult(from, 1).deletedAfter)) return null;
    // what was typed at either edge stays outside
    const at = sent.since.map(from, to > from ? 1 : -1);
    const until = to > from ? sent.since.map(to, -1) : at;
    if (until < at || !state.doc.slice(at, until).eq(sent.doc.slice(from, to))) return null;
    const nodes = insert.split('\n').flatMap((line, i) => [...(i > 0 ? [hardBreak()] : []), ...(line === '' ? [] : [textNode(line)])]);
    if (nodes.length === 0) tr.delete(at, until);
    else tr.replaceWith(at, until, nodes.map((node) => state.schema.nodeFromJSON(node)));
  }
  if (!sent.acted) {
    const now = flatten(tr.doc);
    if (now.text !== plain(answer.text)) return null;
    tr.setSelection(TextSelection.create(tr.doc, posAt(now, plain(answer.text.slice(0, answer.cursor)).length)));
  }
  return tr;
}

export interface LiveEditDeps {
  client: MawsBridge;
  appSessionId: AppSessionId;
  editor: Editor;
  /** Whether the document is being set by the app and not by the person. */
  isApp(): boolean;
  /** Whether the box is not the person's draft now, or takes no typing: a send on its way, a history entry, dictation's open words. */
  isHeld(): boolean;
  /** Dispatches as the app does: saved as the draft, and no edit the person made. */
  put(tr: Transaction): void;
}

export class LiveEdits {
  private readonly sync: DraftSync;
  private readonly offs: (() => void)[] = [];
  private on = false;
  private sent: Sent | null = null;
  private key: { key: PromptKey; at: number } | null = null;
  private composedAt = -Infinity;
  private head: number; // where the caret stands, for the box as it was before the next change

  constructor(private readonly deps: LiveEditDeps) {
    const { client, appSessionId, editor } = deps;
    this.head = editor.state.selection.head;
    this.sync = new DraftSync({
      read: () => (this.isComposing() || deps.isHeld() ? null : boxOf(editor.state.doc, editor.state.selection.head)),
      sent: () => {
        const { doc, selection } = editor.state;
        const flat = flatten(doc);
        this.sent = { doc, flat, cursor: offsetAt(flat, selection.head), since: new Mapping(), acted: false, replaced: false };
      },
      send: async (box, { by, key }) => {
        const result = await client.invoke('session.ui.draftEdit', { appSessionId, ...box, by, ...(key && { key }) });
        return result.ok ? result.value : null;
      },
      show: (answer, change) => this.show(answer, change),
      soon: (run) => void requestAnimationFrame(run),
    });
    const onTransaction = ({ transaction }: { transaction: Transaction }) => this.changed(transaction);
    editor.on('transaction', onTransaction);
    const dom = editor.view.dom;
    const onKey = (event: KeyboardEvent) => {
      const key = event.isComposing ? null : promptKey(event);
      this.key = key && { key, at: performance.now() };
    };
    const onComposed = () => {
      this.composedAt = performance.now();
      setTimeout(() => this.sync.resume(), COMPOSED_MS + 1);
    };
    dom.addEventListener('keydown', onKey, true);
    dom.addEventListener('compositionend', onComposed);
    const look = () => this.attached();
    this.offs.push(
      () => editor.off('transaction', onTransaction),
      () => dom.removeEventListener('keydown', onKey, true),
      () => dom.removeEventListener('compositionend', onComposed),
      useSessions.subscribe((s, before) => void (s.engine !== before.engine && look())),
      listenToLaunch(client, { appSessionId, kinds: ['plugin.invalidate'] }, { events: ({ how, events }) => {
        if (this.on && how !== 'whole' && events.some((event) => event.kind === 'plugin.invalidate' && event.instances === undefined)) this.sync.listen();
      }, part() {} /* as the whole */, readAgain: () => void (this.on && this.sync.listen()) }),
    );
    look();
  }

  /** The box is the person's again, with no change of it to say so. */
  resume(): void {
    this.sync.resume();
  }

  stop(): void {
    this.sync.stop();
    for (const off of this.offs.splice(0)) off();
  }

  private attached(): void {
    const { appSessionId } = this.deps;
    const status = useSessions.getState().engine.get(appSessionId);
    const on = status?.process === 'ready' && status.uiSurface?.textWithheld === true && remoteUnavailableOf(appSessionId, 'session.ui.draftEdit') === null;
    if (on === this.on) return;
    this.on = on;
    this.sent = null;
    this.sync.restart();
  }

  private isComposing(): boolean {
    return this.deps.editor.view.composing || performance.now() - this.composedAt < COMPOSED_MS;
  }

  private changed(tr: Transaction): void {
    const before = this.head;
    this.head = tr.selection.head;
    if (!this.on || !this.sync.listening || tr.getMeta(ANSWER) !== undefined || (!tr.docChanged && this.head === before)) return;
    const app = this.deps.isApp();
    if (this.sent) {
      this.sent.acted = true;
      if (app || (tr.docChanged && isHistoryTransaction(tr))) this.sent.replaced = true;
      else this.sent.since.appendMapping(tr.mapping);
    }
    const key = !app && tr.getMeta('paste') === undefined && this.key && performance.now() - this.key.at < KEY_MS ? this.key.key : undefined;
    this.key = null;
    this.sync.changed({ by: app ? 'app' : 'person', ...(key && { key }), ...(isHistoryTransaction(tr) && { undo: true }) }, () => boxOf(tr.before, before));
  }

  private show(answer: Answer, change: Change): 'shown' | 'later' {
    const { editor } = this.deps;
    if (this.isComposing()) return 'later';
    const { sent } = this;
    this.sent = null;
    if (sent === null || sent.replaced || editor.isDestroyed || this.deps.isHeld()) return 'shown';
    const { state } = editor;
    const text = plain(answer.text);
    const moves = !change.undo && (text !== sent.flat.text || (!sent.acted && answer.cursor !== sent.cursor));
    const tr = moves ? rewriting(state, sent, answer) : state.tr;
    if (tr === null) return 'shown';
    const now = flatten(tr.doc);
    // the runs are over the answer's own words: with others in the box they wait for the next answer
    const paints = now.text === text && (answer.runs.length > 0 || isPainted(editor));
    if (paints) painted(tr, now, answer.runs);
    if (!moves && !paints) return 'shown';
    if (tr.docChanged) closeHistory(tr).scrollIntoView();
    const listed = suggesting(editor);
    this.deps.put(tr.setMeta(ANSWER, true));
    // and what the person types next is a step of its own too, not one with the mod's
    if (tr.docChanged) editor.view.dispatch(closeHistory(editor.state.tr).setMeta(ANSWER, true));
    if (tr.docChanged && !listed) closeSuggestions(editor); // words a mod wrote open no list
    return 'shown';
  }
}
