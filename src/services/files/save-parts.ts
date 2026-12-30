// X10: one pool per machine spine, shared by folder and session saves. No paths opened, no writes here. The ordinary
// save runs with the last part's ledger claim only after we have exactly the bytes the sender named.
import type { HandlerOp } from '@shared/ipc/client';
import { FILES_WRITE_MAX_BYTES, type SavePart } from '@shared/ipc/schema/files';
import { IncomingParts } from '@shared/transfer/incoming';

export class SaveParts extends IncomingParts {
  constructor() {
    super(FILES_WRITE_MAX_BYTES);
  }

  take(who: Pick<HandlerOp, 'member' | 'device'>, target: object, part: SavePart): string | { status: 'more'; offset: number } {
    const answer = this.accept(who, target, part);
    return Buffer.isBuffer(answer) ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(answer) : answer;
  }
}
