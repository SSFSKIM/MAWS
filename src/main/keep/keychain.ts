// The login Keychain for what this Mac keeps encrypted (sealed-store.ts), through Electron's safeStorage and its
// asynchronous calls alone, so a question macOS puts to the person holds up nothing (RW6). Under MAWS_E2E the sealer
// proves the mock keychain and a scratch profile before each call, or refuses (../connectors/legacy-custody.ts).
//
// `usable` proves it by a round trip, once: a sealer that answers with the text itself, as some of safeStorage's fallbacks
// do, is none. Electron asks macOS once a launch: a Keychain that was denied stays so until the next one.
import type { ConnectorOAuthSealer } from '@shared/connectors/sealer';
import type { Keychain } from './sealed-store';

const PROBE = 'maws-kept probe';
const ID = 'maws-kept';

export function keychainOver(sealer: ConnectorOAuthSealer, log: (line: string) => void): Keychain {
  let proved: Promise<boolean> | null = null;
  const prove = async (): Promise<boolean> => {
    if (!(await sealer.available())) return false;
    const sealed = await sealer.seal(PROBE, ID);
    if (sealed.includes(PROBE)) throw new Error('it leaves the text readable');
    return (await sealer.open(sealed, ID)).text === PROBE;
  };
  return {
    usable() {
      proved ??= prove()
        .catch((error: Error) => {
          log(`the Keychain can't be used: ${error.message}`);
          return false;
        })
        .then((ok) => {
          if (!ok) proved = null;
          return ok;
        });
      return proved;
    },
    seal: async (text) => {
      const sealed = await sealer.seal(text, ID);
      if (sealed.includes(text)) throw new Error('the Keychain left the text readable');
      return sealed;
    },
    open: (sealed) => sealer.open(sealed, ID),
  };
}
