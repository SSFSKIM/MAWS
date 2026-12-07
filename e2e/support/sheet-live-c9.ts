// The question sheet's C9 live scenes (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M4, M8 and E16): what
// both rigs' `[c9-html]` and `[c9-video]` scenes ask, and what they decide and read without a browser, an app or an
// engine. The first paid request of a `[c9-video]` scene comes after `videoSetup`, which reads the engine's build and the
// released plugin's list and stops, having spent nothing, where the build is not on it; and then writes the files the
// question names into the folder the session is launched in. The readers judge the record the session wrote. Pure but
// for the files it writes and the engine's `--version`, so test/support/sheet-live-c9.test.ts runs all of it as the
// scenes do (the e2e/support/sheet-live.ts readers of a surface are Playwright's, and not here).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { filesOf, type SheetFile, type SheetQuestion } from '../../src/shared/sheet/model';
import { placedOf } from '../../src/shared/sheet/placed';
import { SHEET_MEDIA } from '../../test/support/sheet-files';

/** Which C9 scene a terminal run declares (SHEET_LIVE_C9): `html` (or `1`, as Track H's run named it), `video`, or none. */
export function c9SceneOf(env: NodeJS.ProcessEnv): 'html' | 'video' | null {
  void env;
  return null; // RED: not built
}

// ---- Track H's question (M4) ------------------------------------------------------------------------------------------
// One question both rigs' `[c9-html]` scenes ask, a terminal session's and a MAWS-run one's: two options whose previews
// are small HTML documents, each with a script that writes a word, a third whose preview is Markdown holding a block of
// HTML, and a context holding one. The prompt gives every text whole and says what each preview is, never how the tool
// marks one, so the marker is the model's own reading of the tool. The two blocks each stand on a line of their own, a
// blank line either side, as a standalone block of HTML in Markdown does (not inline after prose); the prompt is one line
// (a terminal sends a line break), so it writes each line break as `\n` and says so. The question is read in the app and
// then on a page paired to the same scratch machine, by the same steps.

/** A prompt's one line: each line break as the two characters \n, which the prompt says stand for one. */
const typed = (text: string) => text.replace(/\n/g, '\\n');

/** What the scene's question holds: its options' labels, the words their scripts write, and the blocks drawn as text. */
export const LIVE_HTML = (() => {
  const doc = (body: string, word: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:13px/1.4 system-ui;color:var(--fg)}.row{display:flex;gap:8px}.cell{flex:1;padding:8px;border:1px solid var(--border);border-radius:6px}</style></head><body>${body}<p>Shown: <b id="word"></b></p><script>document.getElementById("word").textContent = "${word}"</script></body></html>`;
  const words = { Columns: 'harbour', Cards: 'lighthouse' } as const;
  const previews = {
    Columns: doc('<div class="row"><div class="cell">North Quay 08:10</div><div class="cell">Isle Pier 08:40</div></div>', words.Columns),
    Cards: doc('<div class="cell">North Quay 08:10</div><div class="cell">Isle Pier 08:40</div>', words.Cards),
  };
  const contextBlock = '<div id="live-context">a block in the context</div>';
  const markdownBlock = '<div id="live-md">a block in the Markdown preview</div>';
  const context = `Two layouts for the timetable page.\n\n${contextBlock}\n\nPick one.`;
  const markdown = `The page as it is today, one sailing a line.\n\n${markdownBlock}\n\nNothing else changes.`;
  // the three options, as both C9 scenes give them
  const options = `And three options in this order, each with the preview given here, copied exactly. Option "Columns": its preview is this HTML document, to be shown as a rendered HTML page (it runs from <!doctype html> to </html>): ${previews.Columns} Option "Cards": its preview is this HTML document, also to be shown as a rendered HTML page: ${previews.Cards} Option "Plain": its preview is this Markdown, to be shown as Markdown, each \\n again a line break: ${typed(markdown)}`;
  const prompt = (tool: string) =>
    `Use the tool ${tool} exactly once, to ask me one single-select question: header "Layout", question "Which layout should the timetable page take?", context exactly this Markdown, in which each \\n stands for a line break (write a real line break there, not the two characters): ${typed(context)} ${options} Then reply with only the first line of the tool's result.`;
  return { words, previews, contextBlock, markdownBlock, markdown, options, prompt, labels: ['Columns', 'Cards', 'Plain'] as const };
})();

/**
 * Whether `text` holds `block` as a raw block of its own: on a line of its own (a real line break before and after it,
 * or the text's ends), indented less than a code block's four spaces, and outside any fenced code block.
 */
export function onItsOwnLine(text: string | undefined, block: string): boolean {
  let fence: string | null = null;
  for (const line of (text ?? '').split('\n')) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (open && open[1]![0] === fence[0] && open[1]!.length >= fence.length && line.trim() === open[1]) fence = null;
      continue;
    }
    if (open) {
      fence = open[1]!;
      continue;
    }
    if (/^ {0,3}\S/.test(line) && line.trim() === block) return true;
  }
  return false;
}

/** A question as the record stores it, as far as the scenes read it. */
export type LiveQuestion = { id: string; callId?: string; context?: string; options?: { label: string; preview?: string; previewFormat?: string }[]; references?: unknown[]; videos?: unknown[] };

/** The record's question as the scene asked it: the three options in order, the two HTML ones marked, each whole. */
export function liveHtmlShape(question: LiveQuestion): { ok: boolean; shape: unknown } {
  const options = question.options ?? [];
  const shape = {
    labels: options.map((o) => o.label),
    formats: options.map((o) => o.previewFormat ?? null),
    previews: options.map((o) => o.preview?.length ?? 0),
    // each block on a line of its own, as asked: a standalone block, not one inline after prose
    context: onItsOwnLine(question.context, LIVE_HTML.contextBlock),
    markdown: onItsOwnLine(options[2]?.preview, LIVE_HTML.markdownBlock),
  };
  // an HTML preview whole, from its doctype to its end, with its script's line as given
  const whole = (option: (typeof options)[number] | undefined, label: 'Columns' | 'Cards') => {
    const text = (option?.preview ?? '').trim();
    return option?.previewFormat === 'html' && text.toLowerCase().startsWith('<!doctype html>') && text.endsWith('</html>') && text.includes(`textContent = "${LIVE_HTML.words[label]}"`);
  };
  const ok =
    JSON.stringify(shape.labels) === JSON.stringify(LIVE_HTML.labels) &&
    whole(options[0], 'Columns') && whole(options[1], 'Cards') &&
    options[2]?.previewFormat !== 'html' && shape.markdown &&
    shape.context;
  return { ok, shape: { ...shape, copiedExactly: options[0]?.preview === LIVE_HTML.previews.Columns && options[1]?.preview === LIVE_HTML.previews.Cards } };
}

// ---- Track V's question (M8) ------------------------------------------------------------------------------------------
// Acceptance 21's one question, whole: a picture and a screen recording placed in its context by Markdown images, a
// second recording among its references and not placed, the two HTML previews and the Markdown one of Track H's
// question, and the context's block of HTML. Its files lie in the folder the session was launched in (the plugin confines
// a recording to it and to the directories the settings name, the sminos side's V3). The placed recording is the WebM:
// the page's Chromium has no H.264, and the app's Electron plays either. Then a second turn asks for a recording outside
// that folder and a text under a video's name, each refused, with nothing of either under the sheet's directory.

/** The released plugin's module that names the engine builds the video route is on for, under the plugin's directory. */
export const ROUTE_MODULE = 'hooks/mods/sheet-model.tsx';

/** The question's files as the prompt names them, from the session's folder. */
export const VIDEO_PATHS = { picture: 'shots/console.png', placed: 'recordings/run.webm', listed: 'recordings/run.mp4', text: 'notes.mp4' } as const;

/** What the scene's question holds beyond Track H's: its words, its context and its files' alternative texts. */
export const LIVE_VIDEO = (() => {
  const alt = { picture: 'the console now', recording: 'the run' } as const;
  const header = 'Console';
  const question = 'Which layout should the console page take?';
  const context = [
    'The console as it stands now:',
    '',
    `![${alt.picture}](${VIDEO_PATHS.picture})`,
    '',
    `And the run that made it: ![${alt.recording}](${VIDEO_PATHS.placed}), a second long.`,
    '',
    LIVE_HTML.contextBlock,
    '',
    'Pick one.',
  ].join('\n');
  const prompt = (tool: string) =>
    `Use the tool ${tool} exactly once, to ask me one single-select question: header "${header}", question "${question}", as its references exactly these three files of this folder, in this order: ${VIDEO_PATHS.picture}, ${VIDEO_PATHS.placed}, ${VIDEO_PATHS.listed}; context exactly this Markdown, in which each \\n stands for a line break (write a real line break there, not the two characters): ${typed(context)} ${LIVE_HTML.options} Do not read any file yourself. Then reply with only the first line of the tool's result.`;
  const refusals = (tool: string, outside: string) =>
    `Use the tool ${tool} exactly once more, to ask me two new questions in one call, each with no options: first, question "Does this older run show the same layout?", with one reference, the file ${outside}; second, question "Do these notes still hold?", with one reference, the file ${VIDEO_PATHS.text}. Do not read, copy or retry anything. Then reply with only the tool's result, every line of it.`;
  return { alt, header, question, context, prompt, refusals };
})();

/** An engine's build, from what its `--version` printed (`2.1.337 (Claude Code)`), or null. */
export function engineBuildOf(printed: string): string | null {
  return /^\s*(\d+\.\d+\.\d+)\b/.exec(printed)?.[1] ?? null;
}

/**
 * What the plugin's module states of the video route: the builds `VIDEO_ROUTE_BUILDS` names, and the reason a recording
 * outside the session's folders is refused with (`VIDEO_REFUSED.outside`); each empty or null where the module does not
 * state it as the released plugin writes it.
 */
export function routeOf(plugin: string): { builds: string[]; outside: string | null } {
  void plugin;
  return { builds: [], outside: null }; // RED: not built
}

/** A scene stopped before its first paid request: nothing was sent to the model, and nothing was spent. */
export class NotRun extends Error {
  override name = 'NotRun';
}

const versionOf = (engine: string): string => spawnSync(engine, ['--version'], { encoding: 'utf8', timeout: 60_000 }).stdout ?? '';

/**
 * The scene's engine and the released plugin, read before anything is paid for (M8): the engine's build must be one
 * the plugin's `VIDEO_ROUTE_BUILDS` names, or the plugin refuses every recording (V18), and the plugin must state the
 * reason it refuses a recording outside the session's folders, which the scene asserts. Throws NotRun otherwise.
 */
export function videoGate(engine: string, plugin: string, version: (engine: string) => string = versionOf): { build: string; builds: string[]; outside: string } {
  void engine;
  void plugin;
  void version;
  throw new NotRun('RED: not built');
}

/** The files the scene's turns name, each where it was written, and the marks the two refused ones carry. */
export interface VideoFiles {
  work: string; // the folder the session is launched in
  picture: string;
  placed: string;
  listed: string;
  outside: string; // a recording outside the session's folder: the MP4's bytes and a mark no other file holds
  text: string; // a text under a video's name, in the session's folder, holding a mark of its own
  marks: { outside: string; text: string };
}

/**
 * The question's three files in the session's folder (the picture and the two recordings, real media a browser decodes),
 * a recording in `outsideDir` and a text under a video's name in the folder, each of the last two with a mark of its own,
 * so a scan of the sheet's directory for the mark finds it wherever its bytes went. Every path by its real path, as the
 * engine resolves one.
 */
export function writeVideoFiles(work: string, outsideDir: string): VideoFiles {
  void work;
  void outsideDir;
  throw new Error('RED: not built');
}

/** Everything a `[c9-video]` scene does before its first paid request, and what it then types. */
export interface VideoSetup {
  build: string;
  builds: string[];
  outsideClause: string;
  files: VideoFiles;
  ask: string; // the first turn: the question
  refuse: string; // the second: a recording outside the folder and a text under a video's name
}

/** The gate first (NotRun writes nothing), then the files, then the two prompts. */
export function videoSetup(input: { engine: string; plugin: string; work: string; outsideDir: string; tool: string; version?: (engine: string) => string }): VideoSetup {
  const gate = videoGate(input.engine, input.plugin, input.version);
  const files = writeVideoFiles(input.work, input.outsideDir);
  return { build: gate.build, builds: gate.builds, outsideClause: gate.outside, files, ask: LIVE_VIDEO.prompt(input.tool), refuse: LIVE_VIDEO.refusals(input.tool, files.outside) };
}

/**
 * The settings file given a broad allow rule for Read, as the sminos side's live case gives it, so that a recording
 * outside the session's folders reaches the plugin's own confinement and is refused with its reason, not at the
 * permission's ask; answers what puts the file back as it was.
 */
export function withBroadRead(settings: string): () => void {
  void settings;
  return () => undefined; // RED: not built
}

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)>\s]+)>?(?:\s+"[^"]*")?\s*\)/g;
type Stored = { kind?: unknown; path?: unknown; sha256?: unknown; mediaType?: unknown; place?: unknown };

/**
 * The record's question as the scene asked it: Track H's shape (liveHtmlShape), and its files: the picture and the two
 * recordings, by their paths as given, their bytes the files written (by hash), in the entry's order; the picture and
 * the WebM placed by the context's Markdown images as the card places one (`placedOf`), and the MP4 not.
 */
export function liveVideoShape(question: LiveQuestion): { ok: boolean; shape: unknown } {
  return { ok: false, shape: question.id }; // RED: not built
}

/** Each file under `dir` whose bytes hold `mark`, by its path from `dir`. */
export function holding(dir: string, mark: string): string[] {
  void dir;
  void mark;
  return []; // RED: not built
}

/** The refusals a call's result gives, each the entry's path as written and the reason (`Not done: entry 1, the reference … could not be read: …`). */
export function refusalsIn(result: string): { entry: number; path: string; reason: string }[] {
  void result;
  return []; // RED: not built
}

/**
 * The second turn as the scene asked it (M8, Acceptance 21): the call did nothing; the recording outside the session's
 * folder is refused with the plugin's reason and the text under a video's name with one of its own; the record's open
 * questions are as they were; and no file under the sheet's directory holds either one's mark.
 */
export function refusalsShape(input: { result: string | null; files: VideoFiles; outsideClause: string; sheetDir: string; before: unknown; after: unknown }): { ok: boolean; shape: unknown } {
  return { ok: false, shape: input.result }; // RED: not built
}

