// Scripted machines for the browser specs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b):
// machines of the rig's org that serve the store, as the hub's own suites script them (desk-hub's `StoreMachine` over
// RL1), listed by the org's admin, whose keys the rig's admin wrote (e2e/admin.ts), and the pinned tasks and sheets they
// store. Loaded through Vite's runner with the `@shared` alias (e2e/scripted-load.ts), since the hub's test support and
// the pins import what Playwright's own transform cannot load.
import type { PressAnswer, SignedOrgState, SigningKey, StoreStatus } from 'org-protocol';
import type { SheetModel } from '@shared/sheet/model';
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

export type Scripted = {
  ref: string;
  name: string;
  /** One whole sync of the machine's tasks, under the kind's `set`. */
  tasks(tasks: BoardTask[], set: number): Promise<void>;
  /** One whole sync of the machine's sheets, under the question door's set. */
  sheets(sheets: StoredSheet[]): Promise<void>;
  /** The presses the hub hands the machine: each one handed from then on. */
  handed(): Promise<Array<{ press: { key: string; record: string; lines: Array<{ key: string; act?: string }> } }>>;
  answer(answers: PressAnswer[]): Promise<void>;
  /** Moves the machine's store clock on by `ms`: its next call is heard then. */
  clockOn(ms: number): Promise<void>;
  close(): void;
};

const status = (set: number): StoreStatus => ({ on: true, readOnly: false, set, private: [] });

/** The rig's org, as its admin's device signs its successors: a machine listed in it, owned by the admin, serves the store. */
export async function scriptedOrg(hub: LocalHub, keys: AdminKeys): Promise<{ machine(name: string): Promise<Scripted> }> {
  const { head } = (await (await hub.fetchAs(ADMIN, '/api/org/state')).json()) as { head: SignedOrgState };
  const admin = head.state.members.find((member) => member.email === ADMIN)!;
  const device: TestDevice = { device: admin.devices.find((entry) => entry.id === keys.device)!, channel: keys.channel, stepUp: keys.stepUp };
  const org = TestOrg.of(hub, admin.id, device, { pub: head.state.root.recoveryPub } as SigningKey, head);
  return {
    async machine(name) {
      const m = await StoreMachine.listed(org, name);
      await m.ready();
      return {
        ref: m.ref,
        name,
        async tasks(tasks, set) {
          await m.sync('task', tasks.map((task) => wholeRecord('task', task.id, { v: 1, task, wakesMaws: false })), new Map(), { status: status(set) });
        },
        async sheets(sheets) {
          const records = sheets.map(({ model, keeper }) => {
            const body = questionBody(model, keeper ?? model.session, Object.fromEntries(model.open.map((question) => [question.id, 'a'.repeat(64)])));
            // A sheet kept by another session is that session's, read by the owners its envelope names: the admin
            return wholeRecord('question', model.session, body, keeper === undefined ? {} : { whose: { of: 'session', session: keeper, project: null, owners: [admin.id] } });
          });
          await m.sync('question', records, new Map(), { status: status(4) });
        },
        async handed() {
          const answered = await m.presses();
          if (answered.status !== 200) throw new Error(`presses: ${answered.status} ${JSON.stringify(answered.body)}`);
          return answered.body.presses as Array<{ press: { key: string; record: string; lines: Array<{ key: string; act?: string }> } }>;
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
