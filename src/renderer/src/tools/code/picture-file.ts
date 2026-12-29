// The file of a picture a message to the person links, read for the transcript to draw (transcript/view/markdown/
// pictures.tsx). The read is the file viewer's own (`files.read`), with the daemon's refusals: on this Mac a file inside
// the session's folders, or one outside them that the session's transcript itself links (`named`, src/services/files/
// named.ts), which is what a press on the link opens; on another machine a file inside the session's folders alone, since
// there a path outside them is opened only by an act of the person's (`files.readOutside`), which this is not.
import type { AppSessionId } from '@shared/graph/ids';
import { workingFolder } from '@shared/sessions/working-folder';
import { machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { filesAt } from '../../ipc/place';
import { heldRecord } from '../../lane-a/terminal-records';
import { dataUrl, isInlineImage } from './viewer/kinds';

const FIRST = 1024 * 1024; // most pictures whole; it says a larger one's size before that is read

// What macOS asks the person about before an app reads it (`PROTECTED_FOLDERS`, @shared/machine/home-folders, and other
// volumes): a message drawn is no reason to ask, so a picture there stays its link unless the session itself works there
const ASKED_ABOUT = /^(\/Users\/[^/]+\/(?:Desktop|Documents|Downloads|Pictures|Movies|Music|Library)|\/Volumes\/[^/]+)\//i;
function wouldAsk(appSessionId: AppSessionId, path: string): boolean {
  const folder = ASKED_ABOUT.exec(path)?.[1];
  if (folder === undefined) return false;
  const record = heldRecord(appSessionId);
  return record === null || !`${workingFolder(record).path}/`.toLowerCase().startsWith(`${folder}/`.toLowerCase());
}

/** The picture's `data:` source, or null where the session may not read the file, it is gone, no picture, or too large. */
export async function readPicture(appSessionId: AppSessionId, path: string): Promise<string | null> {
  if (wouldAsk(appSessionId, path)) return null;
  const files = filesAt(appSessionId);
  const named = machineOf(appSessionId) === ipc.localMachine ? { named: true as const } : {};
  const read = async (length: number) => {
    const answer = await files.read({ path, offset: 0, length, ...named });
    return answer.ok && isInlineImage(answer.value.mime, answer.value.bytes) ? answer.value : null;
  };
  const first = await read(FIRST);
  const whole = first?.truncated === true ? await read(first.bytes) : first;
  return whole === null || whole.truncated ? null : dataUrl(whole.mime, whole.encoding, whole.content);
}
