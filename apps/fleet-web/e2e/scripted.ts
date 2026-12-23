// Scripted machines for the browser specs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b):
// machines of the rig's org that serve the store, as the hub's own suites script them (desk-hub's `StoreMachine` over
// RL1), listed by the org's admin, whose keys the rig's admin wrote (e2e/admin.ts), and the pinned tasks and sheets they
// store. Loaded through Vite's runner with the `@shared` alias (e2e/scripted-load.ts), since the hub's test support and
// the pins import what Playwright's own transform cannot load.
import { streamWriter, type PressAnswer, type SignedOrgState, type SigningKey, type StoreStatus } from 'org-protocol';
import type { ChannelBody, FleetRow } from '@shared/fleet/records';
import type { SheetModel } from '@shared/sheet/model';
import { messageRecord, replyRecord } from '@shared/message-store/records';
import { questionBody } from '@shared/sheet/store';
import type { BoardTask } from '@shared/task-board/model';
import { pinModel } from '../../../src/renderer/src/sheet/test-support/pin';
import { pinTask as pinned } from '../../../src/renderer/src/task-board/test-support/pin';
import { ADMIN, type LocalHub } from '../../desk-hub/test/support/local';
import type { TestDevice } from '../../desk-hub/test/support/org';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, wholeRecord } from '../../desk-hub/test/support/store-machine';

/** The admin's device and keys, as `deployment admin init` wrote them for the rig. */
export type AdminKeys = { device: string; channel: SigningKey; stepUp: SigningKey };

/** A sheet as a machine stores it: its model, kept by `keeper` (its own session where none is given). */
export type StoredSheet = { model: SheetModel; keeper?: string };

/** A session as Fleet View's `session` kind carries it (FV2's records): its row, with its lane. */
export type ScriptedSession = Partial<FleetRow> & { session: string; lane?: 'A' | 'B' };
/** A message of a session's stream (H5's MS4), or one of the owner's kept replies (MS17) where `reply` names its key;
 *  `stub`: sent as one too large to send, its text the stub's title. */
export type ScriptedMessage = { project: string; session: string; seq: number; text: string; from?: string; at?: string; notice?: string; reply?: string; stub?: boolean };

/** What waits on the owner, as a kind's status says it (H5's MS14): the icon's count is the hub's sum of them. */
export type Waits = number | 'none';

export type Scripted = {
  ref: string;
  name: string;
  /** One whole sync of the machine's tasks, under the kind's `set`; `waits` the blocking tasks it says wait. */
  tasks(tasks: BoardTask[], set: number, waits?: Waits): Promise<void>;
  /** One whole sync of the machine's sheets, under the question door's set; `waits` the questions it says wait. */
  sheets(sheets: StoredSheet[], waits?: Waits): Promise<void>;
  /** One whole sync of the machine's sessions (FV2's `session` kind). */
  sessions(sessions: ScriptedSession[]): Promise<void>;
  /** One whole sync of the machine's channels (FV2's `channel` kind), its channel door at `set`. */
  channels(channels: ChannelBody[], set: number): Promise<void>;
  /** One sync of the machine's message streams (H5's `message` kind). */
  messages(messages: ScriptedMessage[]): Promise<void>;
  /** The presses the hub hands the machine: each one handed from then on. */
  handed(): Promise<Array<{ press: { key: string; kind: string; record: string | null; lines: Array<{ key: string; act?: string; [field: string]: unknown }> } }>>;
  answer(answers: PressAnswer[]): Promise<void>;
  /** Moves the machine's store clock on by `ms`: its next call is heard then. */
  clockOn(ms: number): Promise<void>;
  close(): void;
};

const status = (set: number | null, waits?: { owners: string[]; count: number }): StoreStatus => ({ on: true, readOnly: false, set, private: [], ...(waits === undefined ? {} : { waits: [waits] }) });

/** The rig's org, as its admin's device signs its successors: a machine listed in it, owned by the admin, serves the store. */
export async function scriptedOrg(hub: LocalHub, keys: AdminKeys): Promise<{ machine(name: string): Promise<Scripted> }> {
  const { head } = (await (await hub.fetchAs(ADMIN, '/api/org/state')).json()) as { head: SignedOrgState };
  const admin = head.state.members.find((member) => member.email === ADMIN)!;
  const device: TestDevice = { device: admin.devices.find((entry) => entry.id === keys.device)!, channel: keys.channel, stepUp: keys.stepUp };
  const org = TestOrg.of(hub, admin.id, device, { pub: head.state.root.recoveryPub } as SigningKey, head);
  const waitsOf = (waits: Waits | undefined) => (waits === undefined || waits === 'none' ? undefined : { owners: [admin.id], count: waits });
  return {
    async machine(name) {
      const m = await StoreMachine.listed(org, name);
      await m.ready();
      return {
        ref: m.ref,
        name,
        async tasks(tasks, set, waits) {
          await m.sync('task', tasks.map((task) => wholeRecord('task', task.id, { v: 1, task, wakesMaws: false })), new Map(), { status: status(set, waitsOf(waits)) });
        },
        async sessions(sessions) {
          const at = new Date().toISOString();
          const records = sessions.map(({ lane, ...row }) =>
            wholeRecord('session', row.session, { v: 1, read_at: at, lane: lane ?? 'A', appSessionId: lane === 'B' ? `app-${row.session}` : null, row: { machine: name, state: 'idle', ...row } }, { whose: { of: 'session', session: row.session, project: null, owners: [admin.id] } }),
          );
          await m.sync('session', records, new Map(), { status: status(null) });
        },
        async channels(channels, set) {
          await m.sync('channel', channels.map((body) => wholeRecord('channel', body.id, body)), new Map(), { status: status(set) });
        },
        async messages(messages) {
          // as the endpoint makes them (src/endpoint/message/kind.ts): a session's writer `<machine>/<session>`, a kept
          // reply's that writer for the admin alone; each stream its own sync's list
          const records = messages.map((message) => {
            const writer = `${name}/${message.session}`;
            const at = message.at ?? new Date().toISOString();
            if (message.reply !== undefined) {
              return replyRecord({ project: message.project, writer: streamWriter(writer, [admin.id]), seq: message.seq, session: message.session, member: admin.id, key: message.reply, at, text: message.text, journaled: at });
            }
            const whose = { of: 'session' as const, session: message.session, project: message.project, owners: [admin.id] };
            const notice = message.notice === undefined ? null : { line: message.notice, ...(message.from === undefined ? {} : { alias: message.from }) };
            const record = messageRecord({ project: message.project, writer, seq: message.seq, session: message.session, from: message.from ?? '', text: message.text, at, src: null, journaled: new Date().toISOString(), notice }, whose, Date.now());
            return message.stub === true ? { envelope: record.envelope, body: { stub: 'too-large', title: message.text, state: 'message' } } : record;
          });
          await m.sync('message', records, new Map(), { form: 'streams', status: status(1) });
        },
        async sheets(sheets, waits) {
          const records = sheets.map(({ model, keeper }) => {
            const body = questionBody(model, keeper ?? model.session, Object.fromEntries(model.open.map((question) => [question.id, 'a'.repeat(64)])));
            // A sheet kept by another session is that session's, read by the owners its envelope names: the admin
            return wholeRecord('question', model.session, body, keeper === undefined ? {} : { whose: { of: 'session', session: keeper, project: null, owners: [admin.id] } });
          });
          await m.sync('question', records, new Map(), { status: status(4, waitsOf(waits)) });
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
