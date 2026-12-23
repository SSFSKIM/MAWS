// A task's line on a session's surfaces of this app, whichever Mac the task is on (the hosted store's H8, docs/doperpowers/
// plans/2026-12-22-hosted-store-h8-app.md, section 6): another Mac's opens in Tasks where the Tasks page has it. Apart from
// ./BoardLine.tsx, which the desk bundles and which knows no other Mac's tasks.
import type { AttentionItem } from '@shared/graph/attention';
import { taskOfItem } from '@shared/attention/board-item';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useOtherMacs } from '../task-board-app/other-macs';
import type { TranscriptActions } from '../transcript/view/context';
import { BoardLine } from './BoardLine';

/** Whether the task of a board item of another Mac's is on the Tasks page. */
export const useOtherBoard = (id: string): boolean =>
  useOtherMacs(({ macs }) => {
    const task = isAddress(id) ? taskOfItem(id) : null;
    const mac = task === null ? undefined : macs.find((entry) => entry.ref === machineOf(id));
    return mac !== undefined && mac.copy.on && !mac.copy.gone && mac.read.card(task!) !== 'none';
  });

export function TaskLine({ item, actions }: { item: AttentionItem; actions: Pick<TranscriptActions, 'openTaskBoard'> }) {
  return <BoardLine item={item} local={ipc.localMachine} there={useOtherBoard(item.id)} actions={actions} />;
}
