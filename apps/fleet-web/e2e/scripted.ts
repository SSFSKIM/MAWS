// Scripted machines for the browser specs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b):
// machines of the rig's org that serve the store, as the hub's own suites script them (desk-hub's `StoreMachine` over
// RL1), listed by the org's admin, whose keys the rig's admin wrote (e2e/admin.ts), and the pinned tasks and sheets they
// store. Loaded through Vite's runner with the `@shared` alias (e2e/scripted-load.ts), since the hub's test support and
// the pins import what Playwright's own transform cannot load.
import { createHash } from 'node:crypto';
import type { Hex64, PressAnswer, SignedOrgState, SigningKey, StoreRecord, StoreStatus } from 'org-protocol';
import { FILE_KEPT_MS, MESSAGE_FILE_KIND, type FileReceipt, type MessageFileBody } from '@shared/inbox-store/file';
import { INBOX_KEPT_MS, INBOX_KIND, type InboxHead, type InboxMessage, type InboxText } from '@shared/inbox-store/records';
import type { SheetModel } from '@shared/sheet/model';
import { CLOSED_KIND, closedRecord } from '@shared/sheet/closed-store';
import { questionBody, questionBytes } from '@shared/sheet/store';
import type { BoardTask } from '@shared/task-board/model';
import { pinModel } from '../../../src/renderer/src/sheet/test-support/pin';
import { pinTask as pinned } from '../../../src/renderer/src/task-board/test-support/pin';
import { ADMIN, type LocalHub } from '../../desk-hub/test/support/local';
import type { TestDevice } from '../../desk-hub/test/support/org';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, wholeRecord } from '../../desk-hub/test/support/store-machine';

/** The admin's device and keys, as `deployment admin init` wrote them for the rig. */
export type AdminKeys = { device: string; channel: SigningKey; stepUp: SigningKey };

/** A sheet as a machine stores it: its model, kept by `keeper` (its own session where none is given), and the bytes of
 * the files of its open questions the machine still has. */
export type StoredSheet = { model: SheetModel; keeper?: string; files?: Uint8Array[] };

/** A question that closed, asked by the main session: answered with a pick, a text and a pasted picture. */
export type ClosedAnswer = { sheet: string; n: number; at: number; question: string; pick: string; text: string; picture: Uint8Array };

const hashOf = (bytes: Uint8Array): Hex64 => createHash('sha256').update(bytes).digest('hex');

/** One message of a session to the owner. `key` stands for it in a spec: its name at the hub is `nameOf(key)`. */
export type ScriptedMessage = Pick<InboxMessage, 'unread'> &
  Partial<Pick<InboxMessage, 'kind' | 'open' | 'replies'>> & { key: string; project: InboxHead['project']; session: InboxHead['sessions'][number]; at: number; text: string };

export const nameOf = (key: string): string => `m${createHash('sha256').update(key).digest('base64url').slice(0, 21)}`;

/** The records a Mac makes of them (src/services/messages/inbox.ts): a head a project and day, a text a session and day. */
function inboxRecords(messages: ScriptedMessage[]): StoreRecord[] {
  const heads = new Map<string, InboxHead>();
  const texts = new Map<string, InboxText>();
  for (const { key, project, session, at: said, text, kind = 'message', open = null, replies, unread } of messages) {
    const [name, at] = [nameOf(key), new Date(said).toISOString()];
    const day = at.slice(0, 10);
    const [head, words] = [`head/${day}/${project.id}/0`, `text/${day}/${project.id}/${session.id}/0`];
    if (!heads.has(head)) heads.set(head, { v: 1, is: 'head', day, project, sessions: [], messages: [] });
    if (!texts.has(words)) texts.set(words, { v: 1, is: 'text', day, words: [] });
    const { sessions, messages: told } = heads.get(head)!;
    if (!sessions.some(({ id }) => id === session.id)) sessions.push(session);
    told.push({ name, session: sessions.findIndex(({ id }) => id === session.id), kind, at, unread, answered: false, open, ...(replies !== undefined && { replies }), words: [words] });
    texts.get(words)!.words.push({ name, text });
  }
  return [...heads, ...texts].map(([id, body]) => wholeRecord(INBOX_KIND, id, body, { lapses: new Date(Date.parse(body.day) + INBOX_KEPT_MS).toISOString() }));
}

/** 7,000 messages of 9 MB over 28 days, of 35 sessions in 7 projects, each session's first of a day unread: as many as
 * the owner's Mac held when the page was designed. */
export function manyMessages(now: number): { messages: ScriptedMessage[]; unread: Map<string, number> } {
  const [DAYS, SESSIONS, PROJECTS, A_DAY] = [28, 35, 7, 250];
  const noon = new Date(now).setUTCHours(12, 0, 0, 0); // no day's messages lie over a midnight
  const unread = new Map<string, number>();
  const messages = Array.from({ length: DAYS * A_DAY }, (_, n): ScriptedMessage => {
    const [day, of] = [Math.floor(n / A_DAY), n % A_DAY];
    const session = of % SESSIONS;
    const project = `many-${session % PROJECTS}`;
    const fresh = of < SESSIONS;
    if (fresh) unread.set(project, (unread.get(project) ?? 0) + 1);
    return {
      key: `many ${n}`,
      project: { id: project, name: `Project ${session % PROJECTS}` },
      session: { id: `5eed0000-0000-4000-8000-00000000${String(session).padStart(4, '0')}`, title: `Session ${session}` },
      at: noon - (DAYS - day) * 86_400_000 + of * 1_000,
      unread: fresh,
      text: `Report ${n}. ${'What was found, and what is next. '.repeat(37)}`,
    };
  });
  return { messages, unread };
}

export type Scripted = {
  ref: string;
  name: string;
  /** One whole sync of the machine's tasks, under the kind's `set`; `waits` the blocking tasks its status says wait (H5's
   * MS14), whose sum the hub gives the icon. `links`: the bytes of the copies the tasks link, by their ids. The Mac's MAWS
   * takes a file and a dismissal as presses. */
  tasks(tasks: BoardTask[], set: number, waits?: number, links?: Map<string, Uint8Array>): Promise<void>;
  /** One whole sync of the machine's sheets, under the question door's set; `waits` the questions it says wait. */
  sheets(sheets: StoredSheet[], waits?: number): Promise<void>;
  /** One whole sync of the machine's closed questions. */
  closed(answers: ClosedAnswer[]): Promise<void>;
  /** One whole sync of the machine's Messages page (the kind `inbox`), oldest first. */
  inbox(messages: ScriptedMessage[]): Promise<void>;
  /** One whole sync of the files the machine sent from its messages: none, and its messages' links open. */
  files(sent: { press: string; name: string; kind: MessageFileBody['kind']; bytes: Buffer }[]): Promise<void>;
  /** The machine takes the one `file` press handed to it, says that it sends the file, and sends it. */
  sendFile(file: { name: string; kind: MessageFileBody['kind']; bytes: Buffer }): Promise<{ message: string; path: string }>;
  /** The presses the hub hands the machine: each one handed from then on. */
  handed(): Promise<Array<{ press: { key: string; kind: string; record: string | null; lines: Array<{ key: string; act?: string; [field: string]: unknown }>; bytes: string[] } }>>;
  answer(answers: PressAnswer[]): Promise<void>;
  /** Moves the machine's store clock on by `ms`: its next call is heard then. */
  clockOn(ms: number): Promise<void>;
  close(): void;
};

const status = (set: number | null, waits?: { owners: string[]; count: number }[]): StoreStatus => ({ on: true, readOnly: false, set, private: [], ...(waits !== undefined && { waits }) });

/** The rig's org, as its admin's device signs its successors: a machine listed in it, owned by the admin, serves the store. */
export async function scriptedOrg(hub: LocalHub, keys: AdminKeys): Promise<{ machine(name: string): Promise<Scripted> }> {
  const { head } = (await (await hub.fetchAs(ADMIN, '/api/org/state')).json()) as { head: SignedOrgState };
  const admin = head.state.members.find((member) => member.email === ADMIN)!;
  const device: TestDevice = { device: admin.devices.find((entry) => entry.id === keys.device)!, channel: keys.channel, stepUp: keys.stepUp };
  const org = TestOrg.of(hub, admin.id, device, { pub: head.state.root.recoveryPub } as SigningKey, head);
  const waitsOf = (waits: number | undefined) => (waits === undefined ? undefined : waits === 0 ? [] : [{ owners: [admin.id], count: waits }]);
  return {
    async machine(name) {
      const m = await StoreMachine.listed(org, name);
      await m.ready();
      const scripted: Scripted = {
        ref: m.ref,
        name,
        async tasks(tasks, set, waits, links = new Map()) {
          const record = (task: BoardTask) => wholeRecord('task', task.id, { v: 1, task, wakesMaws: false, takesFiles: true, takesDismiss: true }, { bytes: (task.links ?? []).map((link) => ({ sha256: link.id, size: link.bytes, type: link.kind })) });
          await m.sync('task', tasks.map(record), links, { status: status(set, waitsOf(waits)) });
        },
        async inbox(messages) {
          await m.sync(INBOX_KIND, inboxRecords(messages), new Map(), { status: status(null) });
        },
        async files(sent) {
          const hashed = sent.map((file) => ({ ...file, sha256: createHash('sha256').update(file.bytes).digest('hex') }));
          const records = hashed.map(({ press, name, kind, bytes, sha256 }) =>
            wholeRecord(MESSAGE_FILE_KIND, `file/${press}`, { v: 1, name, kind, bytes: bytes.length, changedAt: '2026-12-30T10:00:00.000Z' } satisfies MessageFileBody, { lapses: new Date(Date.now() + FILE_KEPT_MS).toISOString(), bytes: [{ sha256, size: bytes.length, type: kind }] }));
          await m.sync(MESSAGE_FILE_KIND, records, new Map(hashed.map(({ sha256, bytes }) => [sha256, bytes])), { status: status(null) });
        },
        async sendFile(file) {
          for (let tries = 0; tries < 60; tries += 1) {
            const asked = (await scripted.handed()).map(({ press }) => press).find(({ lines }) => lines[0]!.act === 'file');
            if (asked === undefined) {
              await new Promise((resolve) => setTimeout(resolve, 250));
              continue;
            }
            const { key, message, path } = asked.lines[0]!;
            await scripted.answer([{ v: 1, key: asked.key, at: new Date().toISOString(), part: 'receipt', receipt: { v: 1, key, act: 'file', record: `file/${asked.key}` } satisfies FileReceipt }]);
            await scripted.files([{ press: asked.key, ...file }]);
            return { message: message as string, path: path as string };
          }
          throw new Error('no press asked for a file');
        },
        async sheets(sheets, waits) {
          const held = new Map(sheets.flatMap(({ files = [] }) => files.map((bytes) => [hashOf(bytes), bytes] as const)));
          const records = sheets.map(({ model, keeper }) => {
            const body = questionBody(model, keeper ?? model.session, Object.fromEntries(model.open.map((question) => [question.id, 'a'.repeat(64)])));
            // A sheet kept by another session is that session's, read by the owners its envelope names: the admin
            const bytes = questionBytes(model, [...held.keys()]).filter(({ sha256 }) => held.has(sha256));
            return wholeRecord('question', model.session, body, keeper === undefined ? { bytes } : { bytes, whose: { of: 'session', session: keeper, project: null, owners: [admin.id] } });
          });
          await m.sync('question', records, held, { status: status(4, waitsOf(waits)) });
        },
        async closed(answers) {
          const files = new Map<Hex64, Uint8Array>();
          const records = answers.map(({ sheet, n, at: closedAt, question, pick, text, picture }) => {
            const [id, at, sha256, path] = [`q${n}`, new Date(closedAt).toISOString(), hashOf(picture), `uploads/maws-${n}.png`];
            files.set(sha256, picture);
            const head = { id, how: 'answered' as const, at };
            return closedRecord(
              { session: sheet, keeper: sheet, keeperGen: 0, formerKeepers: [] },
              {
                line: { ...head, question, receipt: pick },
                closed: { ...head, kept: 'whole', question: { id, revision: 1, asker: 'main', question, options: [{ label: pick }], multiSelect: false, askedAt: at, callId: `call-${n}`, references: [], handle: id }, answer: { picks: [pick], text, images: [path], at } },
                short: { ...head, kept: 'start', asker: 'main', question },
                files: [{ sha256, size: picture.byteLength, type: 'image/png' }],
                pictures: [{ path, sha256, type: 'image/png' }],
              },
              { of: 'machine' },
            );
          });
          await m.sync(CLOSED_KIND, records, files, { status: status(null) });
        },
        async handed() {
          const answered = await m.presses();
          if (answered.status !== 200) throw new Error(`presses: ${answered.status} ${JSON.stringify(answered.body)}`);
          return answered.body.presses as Awaited<ReturnType<Scripted['handed']>>;
        },
        async answer(answers) {
          const answered = await m.answers(answers);
          if (answered.status !== 200 || (answered.body.confirmed as unknown[]).length !== answers.length) throw new Error(`answers: ${answered.status} ${JSON.stringify(answered.body)}`);
        },
        async clockOn(ms) {
          await hub.storeClock(m.ref, ms);
        },
        close: () => m.close(),
      };
      return scripted;
    },
  };
}

/** A task of the Task Board's pinned list, with what a spec changes of it. */
export const pinTask = (changes: Partial<BoardTask>, id: string): BoardTask => pinned(changes, id);

/** A sheet of the question sheet's pin, under another storage session where given. */
export function pinSheet(name: string, session?: string): SheetModel {
  const model = pinModel(name, 'before')!;
  return session === undefined ? model : { ...model, session };
}
