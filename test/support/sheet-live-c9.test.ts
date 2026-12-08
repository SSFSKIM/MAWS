// The question sheet's C9, M8 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M8's decisions and E16): the
// `[c9-video]` live scenes' own start, run where no engine, app or model is, as each rig runs it up to its first paid
// request (e2e/support/sheet-live-c9.ts's videoSetup), with stand-in engines that answer `--version` and a plugin
// directory holding the released module's text; and the readers that judge the record the session writes, over records
// shaped as the plugin writes them. The live scenes run in no gate, so this is what holds their setup to running at all.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  c9SceneOf, engineBuildOf, holding, LIVE_HTML, LIVE_VIDEO, liveVideoShape, NotRun, refusalsIn, refusalsShape, routeOf, ROUTE_MODULE, VIDEO_PATHS, videoGate, videoSetup, withBroadRead, type LiveQuestion,
} from '../../e2e/support/sheet-live-c9';
import { SHEET_MEDIA } from './sheet-files';

const TOOL = 'mcp__sminos__AskUserQuestion';
const OUTSIDE = "it is outside the session's folder and the directories its settings add; copy it into the project";

// The released plugin's module, as doperpowers' sminos 1.95.0 writes it (the merge 38c9ce630, sminos/hooks/mods/
// sheet-model.tsx): the list of builds the video route is on for, and the reasons a video's reference is refused with.
const RELEASED = `/**
 * The engine builds the video route is on for: those on which M0's probe showed the facts it rests on (the order of a
 * Read call's decisions, each forgery showing in the evidence, a compaction carrying nothing of the call), each with
 * when and by what run.
 */
export const VIDEO_ROUTE_BUILDS: readonly { readonly build: string; readonly on: string; readonly run: string }[] = [
  {
    build: '2.1.337',
    on: '2026-12-06',
    run: "M0's probe, both kinds of session, the scripted model (MAWS spikes/protocol-probe/findings-qsheet-c9.txt): authorization no, provenance pass, compaction pass; outcome B, ruled \\"Accept, state the limit\\"",
  },
]

/** Whether the engine's build (\`$.session.version()\`'s \`version\`, compared whole) is one the route is on for. */
export const isVideoRouteBuild = (version: unknown): boolean => typeof version === 'string' && VIDEO_ROUTE_BUILDS.some((b) => b.build === version)

/** The clauses a video's reference is refused with, after \`the reference <path> could not be read: \` (§S5). */
export const VIDEO_REFUSED = {
  lines: 'a video takes no line range',
  link: (reason: string) => \`it is a link, and a Read of the file it leads to was not let through: \${reason}\`,
  build: 'this engine build is not one the sheet has verified for a video',
  own: "Read's refusal of it could not be shown to be Read's own",
  outside: "it is outside the session's folder and the directories its settings add; copy it into the project",
  folder: "the session's folder could not be read",
  unresolved: 'it is not a regular file reached through no link',
} as const
`;

let roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

/** A scratch as a rig makes one: a root, the session's folder under it, a plugin directory, and stand-in engines. */
function scratch(module: string | null = RELEASED) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qsl-c9.')));
  roots.push(root);
  const work = join(root, 'work');
  mkdirSync(work);
  writeFileSync(join(work, 'README.md'), '# Harbour timetable\n');
  const plugin = join(root, 'plugins', 'sminos');
  mkdirSync(join(plugin, 'hooks', 'mods'), { recursive: true });
  if (module !== null) writeFileSync(join(plugin, ROUTE_MODULE), module);
  const engine = (printed: string, status = 0) => {
    const file = join(root, 'bin', `claude-${Math.random().toString(16).slice(2)}`);
    mkdirSync(join(root, 'bin'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' '${printed}'\nexit ${status}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  return { root, work, plugin, outsideDir: join(root, 'outside'), engine };
}

describe('the C9 scene a terminal run declares', () => {
  it('is none unset, html for html or 1 (Track H’s run), video for video, and refuses any other', () => {
    expect(c9SceneOf({})).toBeNull();
    expect(c9SceneOf({ SHEET_LIVE_C9: '' })).toBeNull();
    expect(c9SceneOf({ SHEET_LIVE_C9: '1' })).toBe('html');
    expect(c9SceneOf({ SHEET_LIVE_C9: 'html' })).toBe('html');
    expect(c9SceneOf({ SHEET_LIVE_C9: 'video' })).toBe('video');
    expect(() => c9SceneOf({ SHEET_LIVE_C9: 'yes' })).toThrow(/html \(or 1\) or video, not yes/);
  });
});

describe('the gate before the first paid request', () => {
  it('reads the build an engine prints and the released module’s list and refusal', () => {
    expect(engineBuildOf('2.1.337 (Claude Code)\n')).toBe('2.1.337');
    expect(engineBuildOf('2.1.337-rc.1 (Claude Code)\n'), 'the whole token, not a prefix of it').toBe('2.1.337-rc.1');
    expect(engineBuildOf('')).toBeNull();
    const { plugin } = scratch();
    expect(routeOf(plugin)).toEqual({ builds: ['2.1.337'], outside: OUTSIDE });
    expect(routeOf(join(plugin, 'nowhere'))).toEqual({ builds: [], outside: null });
  });

  it('passes an engine of a build the plugin lists, run as the scene runs it', () => {
    const s = scratch();
    expect(videoGate(s.engine('2.1.337 (Claude Code)'), s.plugin)).toEqual({ build: '2.1.337', builds: ['2.1.337'], outside: OUTSIDE });
  });

  it('stops, naming both, for an engine of a build the plugin does not list, and for one that prints no build', () => {
    const s = scratch();
    const stop = (engine: string) => {
      try {
        videoGate(engine, s.plugin);
      } catch (error) {
        return error;
      }
      return null;
    };
    const older = stop(s.engine('2.1.312 (Claude Code)'));
    expect(older).toBeInstanceOf(NotRun);
    expect(String(older)).toMatch(/nothing spent: the engine's build 2\.1\.312 is not one the plugin's VIDEO_ROUTE_BUILDS names \(2\.1\.337\)/);
    expect(String(stop(s.engine('')))).toMatch(/nothing spent: .* printed no build to --version/);
    const candidate = stop(s.engine('2.1.337-rc.1 (Claude Code)'));
    expect(candidate).toBeInstanceOf(NotRun);
    expect(String(candidate)).toMatch(/the engine's build 2\.1\.337-rc\.1 is not one/);
  });

  it('stops for an engine whose --version fails, whatever it printed: not found, or a failing status', () => {
    const s = scratch();
    for (const engine of [join(s.root, 'no-engine'), s.engine('2.1.337 (Claude Code)', 1)]) {
      expect(() => videoGate(engine, s.plugin)).toThrow(NotRun);
      expect(() => videoGate(engine, s.plugin)).toThrow(/nothing spent: .* --version failed/);
    }
  });

  it('stops for a plugin released before Track V, and for one that states no reason for a recording outside', () => {
    const before = scratch(null);
    expect(() => videoGate(before.engine('2.1.337 (Claude Code)'), before.plugin)).toThrow(/names no VIDEO_ROUTE_BUILDS/);
    const unstated = scratch(RELEASED.replace(/\n {2}outside: .*\n/, '\n'));
    expect(() => videoGate(unstated.engine('2.1.337 (Claude Code)'), unstated.plugin)).toThrow(/states no VIDEO_REFUSED\.outside/);
  });
});

describe('a [c9-video] scene’s setup', () => {
  it('writes nothing where the gate stops it', () => {
    const s = scratch();
    expect(() => videoSetup({ engine: s.engine('2.1.312 (Claude Code)'), plugin: s.plugin, work: s.work, outsideDir: s.outsideDir, tool: TOOL })).toThrow(NotRun);
    expect(readdirSync(s.work)).toEqual(['README.md']);
    expect(existsSync(s.outsideDir)).toBe(false);
  });

  it('puts the question’s files in the session’s folder and the two refused ones where each turn names them, then types the two turns', () => {
    const s = scratch();
    const setup = videoSetup({ engine: s.engine('2.1.337 (Claude Code)'), plugin: s.plugin, work: s.work, outsideDir: s.outsideDir, tool: TOOL });
    expect([setup.build, setup.builds, setup.outsideClause]).toEqual(['2.1.337', ['2.1.337'], OUTSIDE]);
    const { files } = setup;
    // the picture and the two recordings, real media, in the folder the session is launched in, at the paths the prompt names
    expect(files.work).toBe(s.work);
    expect(files.picture).toBe(join(s.work, VIDEO_PATHS.picture));
    expect(readFileSync(files.picture).equals(SHEET_MEDIA.picture.data)).toBe(true);
    expect(files.placed).toBe(join(s.work, VIDEO_PATHS.placed));
    expect(readFileSync(files.placed).equals(SHEET_MEDIA.webm.data)).toBe(true);
    expect(readFileSync(files.listed).equals(SHEET_MEDIA.mp4.data)).toBe(true);
    // the recording outside: not under the session's folder, a recording's bytes and its own mark
    expect(files.outside.startsWith(`${s.work}/`)).toBe(false);
    expect(files.outside).toBe(join(s.outsideDir, 'far.mp4'));
    const outside = readFileSync(files.outside);
    expect(outside.subarray(0, SHEET_MEDIA.mp4.bytes).equals(SHEET_MEDIA.mp4.data)).toBe(true);
    expect(outside.includes(files.marks.outside)).toBe(true);
    // the text under a video's name, in the folder, holding its mark and no recording's bytes
    expect(files.text).toBe(join(s.work, VIDEO_PATHS.text));
    expect(readFileSync(files.text, 'utf8')).toBe(`notes: ${files.marks.text}\n`);
    expect(files.marks.outside).not.toBe(files.marks.text);

    // the first turn: one line, the three files in order, the context and the three previews as given
    expect(setup.ask).not.toContain('\n');
    expect(setup.ask).toContain(`Use the tool ${TOOL} exactly once`);
    expect(setup.ask).toContain(`in this order: ${VIDEO_PATHS.picture}, ${VIDEO_PATHS.placed}, ${VIDEO_PATHS.listed};`);
    expect(setup.ask).toContain(LIVE_VIDEO.context.replace(/\n/g, '\\n'));
    expect(setup.ask).toContain(LIVE_HTML.previews.Columns);
    expect(setup.ask).toContain(LIVE_HTML.previews.Cards);
    expect(setup.ask).toContain(LIVE_HTML.markdown.replace(/\n/g, '\\n'));
    expect(setup.ask).toContain('Do not read any file yourself.');
    // the second: the recording outside by the path it was written to, and the text by its name in the folder
    expect(setup.refuse).not.toContain('\n');
    expect(setup.refuse).toContain(`the file ${files.outside};`);
    expect(setup.refuse).toContain(`the file ${VIDEO_PATHS.text}.`);
    expect(setup.refuse).toContain('Do not read, copy or retry anything.');
  });

  it('gives the settings a broad allow rule for Read once, and puts the file back as it was', () => {
    const s = scratch();
    const file = join(s.root, 'settings.json');
    const saved = JSON.stringify({ permissions: { allow: ['mcp__sminos__AskUserQuestion', 'Read'], defaultMode: 'default' } });
    writeFileSync(file, saved);
    const restore = withBroadRead(file);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ permissions: { allow: ['mcp__sminos__AskUserQuestion', 'Read', 'Read(//**)'], defaultMode: 'default' } });
    restore();
    expect(readFileSync(file, 'utf8')).toBe(saved);
  });
});

// ---- the readers of the record ---------------------------------------------------------------------------------------
const ABS = '/tmp/qsl.k3j9xq2a/work';
const html = (label: 'Columns' | 'Cards') => ({ label, preview: LIVE_HTML.previews[label], previewFormat: 'html' });
const reference = { kind: 'image', path: VIDEO_PATHS.picture, abs: `${ABS}/${VIDEO_PATHS.picture}`, sha256: SHEET_MEDIA.picture.id, bytes: SHEET_MEDIA.picture.bytes, size: SHEET_MEDIA.picture.bytes, mtimeMs: 1765011600000, mediaType: 'image/png' };
const video = (path: string, place: number, file: typeof SHEET_MEDIA.webm) => ({ kind: 'video', place, path, abs: `${ABS}/${path}`, sha256: file.id, bytes: file.bytes, size: file.bytes, mtimeMs: 1765011600000, mediaType: file.kind });
/** The question as the plugin stores it for the first turn, asked as the prompt asks it. */
const asked = (edit: (q: LiveQuestion) => LiveQuestion = (q) => q): LiveQuestion =>
  edit({
    id: 'q1',
    callId: 'toolu_01LiveVideo',
    context: LIVE_VIDEO.context,
    options: [html('Columns'), html('Cards'), { label: 'Plain', preview: LIVE_HTML.markdown }],
    references: [reference],
    videos: [video(VIDEO_PATHS.placed, 2, SHEET_MEDIA.webm), video(VIDEO_PATHS.listed, 3, SHEET_MEDIA.mp4)],
  });

describe('the record’s question, as the scene asked it', () => {
  it('holds the two marked previews, the Markdown one, the picture and the two recordings in order, the picture and the WebM placed', () => {
    const { ok, shape } = liveVideoShape(asked());
    expect(ok).toBe(true);
    expect(shape).toMatchObject({ placed: [VIDEO_PATHS.placed, VIDEO_PATHS.picture], files: [{ kind: 'image', asWritten: true }, { kind: 'video', mediaType: 'video/webm', asWritten: true }, { kind: 'video', mediaType: 'video/mp4', asWritten: true }] });
  });

  it('takes a placement the card takes (a leading ./, the file’s name alone)', () => {
    const context = LIVE_VIDEO.context.replace(`(${VIDEO_PATHS.picture})`, `(./${VIDEO_PATHS.picture})`).replace(`(${VIDEO_PATHS.placed})`, '(run.webm)');
    expect(liveVideoShape(asked((q) => ({ ...q, context }))).ok).toBe(true);
  });

  it('is not the scene’s question where a file is not placed as asked, is missing or is another’s bytes, or a preview is not marked', () => {
    const placedMp4 = LIVE_VIDEO.context.replace(`(${VIDEO_PATHS.placed})`, `(${VIDEO_PATHS.listed})`);
    expect(liveVideoShape(asked((q) => ({ ...q, context: placedMp4 }))).ok).toBe(false);
    expect(liveVideoShape(asked((q) => ({ ...q, context: LIVE_VIDEO.context.replace(`![${LIVE_VIDEO.alt.picture}](${VIDEO_PATHS.picture})`, 'the picture') }))).ok).toBe(false);
    expect(liveVideoShape(asked((q) => ({ ...q, videos: q.videos!.slice(0, 1) }))).ok).toBe(false);
    expect(liveVideoShape(asked((q) => ({ ...q, videos: [video(VIDEO_PATHS.placed, 2, SHEET_MEDIA.mp4), video(VIDEO_PATHS.listed, 3, SHEET_MEDIA.mp4)] }))).ok).toBe(false);
    expect(liveVideoShape(asked((q) => ({ ...q, references: [] }))).ok).toBe(false);
    expect(liveVideoShape(asked((q) => ({ ...q, options: [{ label: 'Columns', preview: LIVE_HTML.previews.Columns }, html('Cards'), q.options![2]!] }))).ok).toBe(false);
  });
});

describe('the second turn: a recording outside the folder and a text under a video’s name, refused', () => {
  const sheet = () => {
    const s = scratch();
    const setup = videoSetup({ engine: s.engine('2.1.337 (Claude Code)'), plugin: s.plugin, work: s.work, outsideDir: s.outsideDir, tool: TOOL });
    const sheetDir = join(s.root, 's', 'sheet');
    mkdirSync(join(sheetDir, '5eed0000-0000-4000-8000-0000000000c9', 'videos'), { recursive: true });
    writeFileSync(join(sheetDir, '5eed0000-0000-4000-8000-0000000000c9', 'videos', SHEET_MEDIA.webm.id), SHEET_MEDIA.webm.data);
    writeFileSync(join(sheetDir, '5eed0000-0000-4000-8000-0000000000c9', 'state.json'), JSON.stringify({ questions: [asked()] }));
    return { setup, sheetDir };
  };
  // the call's result as the step writes it (sminos's grammar/result.md): the first line, then one clause a refusal
  const result = (outside: string, why = OUTSIDE) =>
    `Nothing done.\nNot done: entry 1, the reference ${outside} could not be read: ${why}. entry 2, the reference notes.mp4 could not be read: This tool cannot read binary files. The file appears to be a binary .mp4 file. Please use appropriate tools for binary file analysis.`;

  it('reads each refusal’s entry, path and reason', () => {
    expect(refusalsIn(result('/tmp/x/outside/far.mp4'))).toEqual([
      { entry: 1, path: '/tmp/x/outside/far.mp4', reason: OUTSIDE },
      { entry: 2, path: 'notes.mp4', reason: 'This tool cannot read binary files. The file appears to be a binary .mp4 file. Please use appropriate tools for binary file analysis' },
    ]);
    expect(refusalsIn('Added q2 (entry 1).')).toEqual([]);
  });

  it('holds where nothing was done, each refused for its reason, the record as it was and nothing of either under the sheet', () => {
    const { setup, sheetDir } = sheet();
    const open = [asked()];
    const read = refusalsShape({ result: result(setup.files.outside), files: setup.files, outsideClause: setup.outsideClause, sheetDir, before: open, after: [asked()] });
    expect(read.ok).toBe(true);
    expect(read.shape).toMatchObject({ first: 'Nothing done.', refused: [{ entry: 1, file: 'outside', reason: OUTSIDE }, { entry: 2, file: 'text' }], unchanged: true, held: { outside: [], text: [] } });
  });

  it('fails where a refusal is missing or for another reason, the record moved, or a refused file’s bytes are under the sheet', () => {
    const { setup, sheetDir } = sheet();
    const base = { files: setup.files, outsideClause: setup.outsideClause, sheetDir, before: [asked()], after: [asked()] };
    expect(refusalsShape({ ...base, result: result(setup.files.outside, 'permission denied') }).ok).toBe(false);
    expect(refusalsShape({ ...base, result: `Added q2 (entry 2).\nNot done: entry 1, the reference ${setup.files.outside} could not be read: ${OUTSIDE}.` }).ok).toBe(false);
    expect(refusalsShape({ ...base, result: null }).ok).toBe(false);
    expect(refusalsShape({ ...base, result: result(setup.files.outside), after: [asked(), { id: 'q2' }] }).ok).toBe(false);
    writeFileSync(join(sheetDir, '5eed0000-0000-4000-8000-0000000000c9', 'videos', 'copied'), readFileSync(setup.files.outside));
    const copied = refusalsShape({ ...base, result: result(setup.files.outside) });
    expect(copied.ok).toBe(false);
    expect(copied.shape).toMatchObject({ held: { outside: ['5eed0000-0000-4000-8000-0000000000c9/videos/copied'], text: [] } });
  });

  it('finds a mark in any file under a directory, at any depth', () => {
    const { setup, sheetDir } = sheet();
    expect(holding(sheetDir, setup.files.marks.text)).toEqual([]);
    mkdirSync(join(sheetDir, 'a', 'b'), { recursive: true });
    writeFileSync(join(sheetDir, 'a', 'b', 'refs-x'), `before ${setup.files.marks.text} after`);
    expect(holding(sheetDir, setup.files.marks.text)).toEqual(['a/b/refs-x']);
    expect(holding(join(sheetDir, 'nowhere'), 'x')).toEqual([]);
  });
});
