// MAWS #1131 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-61): the sminos home of an adopted engine
// whose launch names none, which is any engine launched before Landing 4 (launch.ts `launchSminosHome`), proven by what
// the running engine's own sminos wrote, never inferred from configuration (which may have changed since it registered).
// sminos's bridge, a child of the engine that inherits its environment, writes `<home>/bridge/<engine session id>.parent`
// as it starts, beside its socket, naming its parent's engine record: `{"record": "<config dir>/sessions/<engine
// pid>.json", "child": <its own pid>}` (doperpowers `sminos/skills/sminos/scripts/sminos_bridge.py`, `parent_path`; it
// removes the file as it exits). One in the home MAWS uses, under the session's engine session id, whose record is the
// adopted engine's pid's, says this running process loaded sminos with that home. Anything else leaves the home
// unknown: no such file, one that cannot be read or is not JSON, one that names no record, or another pid's.
import { basename, join } from 'node:path';
import { readBoundedFile } from '../services/fs/bounded-file';

export const BRIDGE_PARENT_MAX_BYTES = 64 * 1024; // a record path and a pid

/** The adopted engine the proof is for: its engine session id and its process. */
export interface AdoptedEngine {
  engineSessionId: string;
  pid: number;
}

/** The proven home, or what kept it from being proven, for the caller's log. */
export type AdoptedHome = { home: string } | { kept: string };

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // sminos's own rule for a bridge's name

/** Whether `home` (the one MAWS uses; null: none) holds the bridge record of this running engine; never rejects. */
export async function adoptedSminosHome(engine: AdoptedEngine, home: string | null): Promise<AdoptedHome> {
  if (home === null) return { kept: 'MAWS uses no sminos home' };
  if (!SESSION_ID.test(engine.engineSessionId)) return { kept: `its engine session id ${engine.engineSessionId} is not one sminos names a bridge by` };
  const path = join(home, 'bridge', `${engine.engineSessionId}.parent`);
  let text: string;
  try {
    text = await readBoundedFile(path, { maxBytes: BRIDGE_PARENT_MAX_BYTES, noLink: true, ownOnly: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kept: `no sminos bridge record at ${path}` };
    return { kept: `${path} could not be read (${error instanceof Error ? error.message : String(error)})` };
  }
  let parent: unknown;
  try {
    parent = JSON.parse(text);
  } catch {
    return { kept: `${path} is not JSON` };
  }
  const record = typeof parent === 'object' && parent !== null && !Array.isArray(parent) && Object.hasOwn(parent, 'record') ? (parent as { record: unknown }).record : undefined;
  if (typeof record !== 'string') return { kept: `${path} names no engine record` };
  if (basename(record) !== `${engine.pid}.json`) return { kept: `${path} names the engine record ${record}, not pid ${engine.pid}'s` };
  return { home };
}
