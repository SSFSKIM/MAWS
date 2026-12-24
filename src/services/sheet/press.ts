// A Send pressed elsewhere, the sheet's side of it on this machine (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M4; QS10 to QS13): what the endpoint's `question` kind asks of the sheet's service, through mawsd's seam, to take a
// press to `sminos sheet put`. Each call is bounded and never rejects, and none interprets what sminos said beyond its
// own question: the kind reads the door's exit itself (QS11).
//
// The door's version is asked of the door (`sminos sheet version`, the set's README), never inferred from a version
// number, and kept by the token of the sminos that answered: its manifest's version beside the launcher, else the
// command file's identity, as Fleet View's channels service keeps its own (src/services/channels/service.ts). A
// definite answer (a set of 4 or more, or an earlier door: exit 2 with no JSON object printed) is kept; anything else is
// unknown and asked again. A press's put is run only where the command found is the one whose token admitted the press,
// so a sminos changed between the admission and the run (an older door rolled back in) runs nothing.
//
// The command is the one the sheet's locator finds (MAWS_SMINOS_CLI, or the enabled user plugin's; never the PATH), run
// with `execFile` and no shell, under the login shell's environment less the parent session's variables (the door refuses
// a caller that keeps them), SMINOS_HOME the reader's home. A press's put returns the run as it was (`putLines` reads a
// result into the app's words and takes lines of today's schema; a press's lines carry `press` and `bound`).
//
// Nothing logs content: an exit code and a cause, never what sminos printed.
import type { ShellSource } from '@shared/host/shell-env';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { isSheetSession, keeperOf } from '@shared/sheet/model';
import type { QuestionDoorSet, QuestionKeys, QuestionPutRun, QuestionStaged, QuestionStart } from '@shared/sheet/store-source';
import { boardEnvironment } from '../task-board/cli';
import { runSminos, type SminosCli } from './door';
import { stageUpload } from './files';
import { locateCommand, sminosToken, type LocateDeps } from './locate';
import { sheetRoot } from './reader';
import type { StoredRead } from './service';
import { SHEET_TIMING, type SheetTiming } from './timing';

export interface SheetPressesDeps {
  home: Promise<string>; // the sminos home the reader reads
  shell: ShellSource; // the login shell's environment, read at each run
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
  timing?: Partial<Pick<SheetTiming, 'probeMs' | 'putMs'>>;
  /** An exit code and a cause, never what sminos printed. */
  log?: (line: string) => void;
}

export interface SheetPresses {
  doorSet(): Promise<QuestionDoorSet>;
  start(storage: string): Promise<QuestionStart | null>;
  /** `stands`: the caller's launch look, asked synchronously once the command is found and before it is spawned; false starts nothing. */
  put(storage: string, lines: readonly Record<string, unknown>[], judged: { keeper: string; keeperGen: number }, token: string, stands: () => boolean): Promise<QuestionPutRun>;
  stage(storage: string, name: string, from: string, judged: { keeper: string; keeperGen: number }): Promise<QuestionStaged>;
  stop(): void;
}

/** The set a door must know to take a press (`QUESTION_DOOR_SET`, src/shared/sheet/store.ts, which this library does not import). */
const PRESS_SET = 4;

type Located = Pick<SminosCli, 'path' | 'env'> & { token: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * What one verified read of a record holds of `keys` (the source's `keys`): each key the model's `sent` lists, `queued`
 * where its entry is, else the entry less its `key` and `state`, which is the record's verdict (`laterVerdicts` first, as
 * the reader reads it). A press's line the step has not judged is in `sent` as queued (M2). `empty`: no open or hidden
 * question, no pending outcome and no closed entry, on which the door takes no press.
 */
export function keysOf(read: StoredRead, keys: readonly string[]): QuestionKeys {
  if (!read.fresh) return { is: 'busy' };
  if (read.is === 'none') return { is: 'none' };
  if (read.is === 'unreadable') return { is: 'unreadable' };
  const { model } = read;
  const wanted = new Set(keys);
  const found: Array<[string, 'queued' | Record<string, unknown>]> = [];
  const seen = new Set<string>();
  for (const entry of model.sent) {
    if (!wanted.has(entry.key) || seen.has(entry.key)) continue;
    seen.add(entry.key);
    if (entry.state === 'queued') found.push([entry.key, 'queued']);
    else found.push([entry.key, Object.fromEntries(Object.entries(entry).filter(([field]) => field !== 'key' && field !== 'state'))]);
  }
  const empty = model.open.length === 0 && model.hidden.length === 0 && model.pending.length === 0 && Object.keys(model.closed).length === 0;
  // each key its own entry, `__proto__` among them (a key the grammar admits)
  return { is: 'read', keeper: keeperOf(model), empty, keys: Object.fromEntries(found) };
}

/**
 * `keysOf` of a read of the record whose directory is `dir`, with `none` only where that directory itself is seen absent:
 * a directory there that reads as no record (its state.json between writes) is `busy`, a read to make again, never a
 * press's line gone or a record to answer `none` for.
 */
export async function storedKeys(dir: string, read: StoredRead, keys: readonly string[]): Promise<QuestionKeys> {
  const found = keysOf(read, keys);
  if (found.is !== 'none') return found;
  const absent = await lstat(dir).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
  );
  return absent ? found : { is: 'busy' };
}

export function createSheetPresses(deps: SheetPressesDeps): SheetPresses {
  const timing = { probeMs: SHEET_TIMING.probeMs, putMs: SHEET_TIMING.putMs, ...deps.timing };
  const log = deps.log ?? (() => {});
  for (const input of [deps.home, deps.configHome]) input.catch(() => {}); // each awaited only when a call runs
  let stopped = false;
  let kept: Exclude<QuestionDoorSet, { is: 'unknown' }> | null = null; // the door's last definite answer, by its token

  /** The command, resolved once so the file whose token is proved is the file run; null where none is found. */
  async function find(): Promise<Located | null> {
    const inputs = await Promise.all([deps.shell.read(), deps.configHome, deps.home]).catch(() => null);
    if (inputs === null) return null;
    const [shell, configHome, home] = inputs;
    const env = boardEnvironment(shell);
    const found = await locateCommand({ env: deps.env, shell: env, configHome, ...deps.locate });
    if ('reason' in found) return null;
    const path = await realpath(found.path).catch(() => null);
    if (path === null) return null;
    return { path, env: { ...env, SMINOS_HOME: home }, token: await sminosToken(path) };
  }

  /** One run within what is left before `deadline`; null where the bound passed first. */
  async function run(at: Located, args: readonly string[], input: string, deadline: number) {
    const left = deadline - Date.now();
    return left <= 0 ? null : runSminos(at, args, input, left);
  }

  return {
    async doorSet() {
      if (stopped) return { is: 'unknown' };
      const deadline = Date.now() + timing.probeMs;
      try {
        const at = await find();
        if (at === null) return { is: 'unknown' };
        if (kept?.token === at.token) return kept;
        const ran = await run(at, ['sheet', 'version'], '', deadline);
        if (ran === null || !ran.started || ran.timedOut) return { is: 'unknown' };
        const said = parsed(ran.stdout);
        if (ran.code === 2 && !isObject(said)) return (kept = { is: 'earlier', token: at.token }); // its parser does not know the verb
        if (ran.code === 0 && isObject(said) && isCount(said.set) && said.set >= PRESS_SET) return (kept = { is: 'set', set: said.set, token: at.token });
        log(`sheet: \`sminos sheet version\` named no set a press can reach (exit ${ran.code ?? 'none'})`);
        return { is: 'unknown' };
      } catch (error) {
        log(`sheet: \`sminos sheet version\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { is: 'unknown' };
      }
    },

    async start(storage) {
      if (stopped || !isSheetSession(storage)) return null;
      const deadline = Date.now() + timing.probeMs;
      try {
        const at = await find();
        if (at === null) return null;
        const ran = await run(at, ['sheet', 'version', '--session', storage], '', deadline);
        if (ran === null || !ran.started || ran.timedOut || ran.code !== 0) return null;
        const said = parsed(ran.stdout);
        if (!isObject(said) || typeof said.keeper !== 'string' || !isSheetSession(said.keeper) || typeof said.running !== 'boolean') return null;
        if (said.startSet !== null && !isCount(said.startSet)) return null;
        return { keeper: said.keeper, running: said.running, startSet: said.startSet };
      } catch (error) {
        log(`sheet: \`sminos sheet version --session\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return null;
      }
    },

    async put(storage, lines, judged, token, stands) {
      if (stopped || !isSheetSession(storage) || !isSheetSession(judged.keeper) || !isCount(judged.keeperGen) || lines.length === 0) return { started: false };
      const deadline = Date.now() + timing.putMs;
      try {
        const at = await find();
        if (at === null) return { started: false };
        if (at.token !== token) {
          log('sheet: a press was not handed to `sminos sheet put`: the installed sminos is not the one whose door admitted it');
          return { started: false };
        }
        const input = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
        if (!stands()) return { started: false }; // the caller's launch look, with no await from here to the spawn
        const ran = await run(at, ['sheet', 'put', '--session', storage, '--keeper', judged.keeper, '--keeper-gen', String(judged.keeperGen)], input, deadline);
        if (ran === null || !ran.started) return { started: false };
        if (ran.timedOut) return { started: true, timedOut: true, code: null, stdout: '' };
        return { started: true, timedOut: false, code: ran.code, stdout: ran.stdout };
      } catch (error) {
        log(`sheet: \`sminos sheet put\` could not be run for a press (${error instanceof Error ? error.name : typeof error})`);
        return { started: false };
      }
    },

    async stage(storage, name, from, judged) {
      if (stopped || !isSheetSession(storage)) return 'failed';
      const home = await deps.home.catch(() => null);
      if (home === null) return 'failed';
      // the record by its storage session exactly, never through an address a keeper is
      return stageUpload(join(sheetRoot(home), storage), name, from, judged).catch((): QuestionStaged => 'failed');
    },

    stop() {
      stopped = true;
    },
  };
}
