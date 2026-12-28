import type { RemoteLink } from './link';

/**
 * RW6: a Stop or an answer from its press to its act (`ActRequest.atOnce` holds the act itself): what it reads and waits
 * for first is asked over calls that outlast a channel, and what a person saw as they pressed may not. `held` is asked in
 * the step in which the act is made; before that, the channel's end is the control's: `lost`, at once.
 */
export async function onThisChannel<T>(link: Pick<RemoteLink, 'onChannel'>, run: (held: () => boolean) => Promise<T>, lost: () => T): Promise<T> {
  let ended = false;
  let made = false;
  let end!: () => void;
  const over = new Promise<void>((resolve) => (end = resolve));
  const off = link.onChannel((event) => {
    if (event !== 'lost') return;
    ended = true;
    end();
  });
  try {
    const ran = run(() => !ended && (made = true));
    return await Promise.race([ran, over.then(() => (made ? ran : lost()))]);
  } finally {
    off();
  }
}
