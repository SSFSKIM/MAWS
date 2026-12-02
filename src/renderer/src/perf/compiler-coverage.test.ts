// The React Compiler's coverage of the renderer (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2): the
// render-count gate counts commits as the compiled build makes them, and the compiler skips a component or hook it
// refuses without failing the build, so a file that stops compiling would raise the counts with nothing to say why.
// Every file under src/renderer/src is compiled as the shipped build compiles it (test/react-compiler.test.ts's way:
// @vitejs/plugin-react's babel, babel-plugin-react-compiler with no options), and the set of files where it refuses a
// function is held to the list below. A file that M3 to M7 touch on the streaming path is made to compile and leaves the
// list; the rest stay listed. A file that newly refuses fails here with the compiler's reasons.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { LoggerEvent } from 'babel-plugin-react-compiler';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const RENDERER = join(ROOT, 'src/renderer/src');
const babel = createRequire(createRequire(join(ROOT, 'package.json')).resolve('@vitejs/plugin-react'))('@babel/core') as typeof import('@babel/core');

/** The renderer files, relative to src/renderer/src, in which the compiler refuses at least one function at this head. */
const REFUSING = [
  'artifacts/design-system/DeleteSystemSheet.tsx',
  'composer/Composer.tsx',
  'composer/editor/Editor.tsx',
  'composer/frame/ProjectRow.tsx',
  'composer/frame/add-directory.ts',
  'composer/queue/QueueList.tsx',
  'customize/discover/read.ts',
  'delivery/SendToSheet.tsx',
  'engine-surface/PaneTool.tsx',
  'engine-surface/focus.ts',
  'engine-surface/site.ts',
  'harness/Harness.tsx',
  'lane-a/view/keep-place.ts',
  'library/MakeSomethingNew.tsx',
  'library/Rows.tsx',
  'machines-add/RunSheet.tsx',
  'panel/summary/PushState.tsx',
  'projects/ProjectsView.tsx',
  'request-card/WaitingCard.tsx',
  'request-card/preview/SandboxedPreview.tsx',
  'request-card/variants/Notice.tsx',
  'resume/ResumeChooser.tsx',
  'resume/preview.ts',
  'sessions/CleanupDialog.tsx',
  'sessions/RemoteSetupSheet.tsx',
  'settings-tab/ArtifactsSection.tsx',
  'settings-tab/BrowserSection.tsx',
  'settings-tab/BudgetSettings.tsx',
  'settings-tab/EngineSection.tsx',
  'shell/floating.ts',
  'side/BtwResize.tsx',
  'side/BtwView.tsx',
  'sidebar/AddProject.tsx',
  'sidebar/FolderField.tsx',
  'sidebar/HoverCard.tsx',
  'sidebar/LocationSheets.tsx',
  'sidebar/ProjectLocations.tsx',
  'sidebar/QuickReply.tsx',
  'statusline/ModeMenu.tsx',
  'tools/agents/subagents/RelayComposer.tsx',
  'tools/artifacts/List.tsx',
  'tools/artifacts/viewers/frames/HtmlFrame.tsx',
  'tools/code/files/FilesTool.tsx',
  'tools/code/review/FileBody.tsx',
  'tools/code/review/review-store.ts',
  'tools/code/viewer/FileViewer.tsx',
  'tools/dashboard/FileSources.tsx',
  'tools/document/DocumentPanel.tsx',
  'tools/document/comments.tsx',
  'tools/scm/PullRequestPart.tsx',
  'tools/session-info/SessionInfoView.tsx',
  'transcript/surface/Rows.tsx',
  'transcript/surface/Tools.tsx',
  'transcript/view/Transcript.tsx',
  'transcript/view/rows/AnswerActions.tsx',
  'transcript/view/rows/Divider.tsx',
  'transcript/view/rows/PeerComposer.tsx',
  'transcript/view/rows/Subagent.tsx',
  'transcript/view/rows/parts.tsx',
  'transcript/view/waiting-view.tsx',
  'usage/controls.ts',
  'widgets/ModelSelector.tsx',
  'widgets/RewindWidget.tsx',
  'widgets/skills/SkillsLibrary.tsx',
];

// The files the build compiles: every module but the suites, their support and declarations. A `.ts` file that names no
// hook holds nothing the compiler takes (a component in one would have to call a hook to be one; it has no JSX), so it
// is not parsed.
const sources = (): string[] =>
  readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split('\\').join('/'))
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|\.d\.ts$|(^|\/)test-support\//.test(file))
    .filter((file) => file.endsWith('.tsx') || /\buse[A-Z0-9]/.test(readFileSync(join(RENDERER, file), 'utf8')))
    .sort();

/** The compiler's refusals in one file, compiled as plugin-react's transform compiles it. */
function refusals(file: string): string[] {
  const events: LoggerEvent[] = [];
  const path = join(RENDERER, file);
  babel.transformSync(readFileSync(path, 'utf8'), {
    babelrc: false,
    configFile: false,
    root: ROOT,
    filename: path,
    code: false,
    parserOpts: { sourceType: 'module', allowAwaitOutsideFunction: true, plugins: ['jsx', 'typescript'] },
    // the logger only reports; it changes nothing the compiler does
    plugins: [['babel-plugin-react-compiler', { logger: { logEvent: (_: string | null, event: LoggerEvent) => events.push(event) } }]],
  });
  const reasons = events.flatMap((event) => {
    const where = 'fnLoc' in event ? `line ${event.fnLoc?.start.line ?? '?'}` : 'the file';
    if (event.kind === 'CompileError') return [`${where}: ${event.detail.reason}`];
    if (event.kind === 'CompileSkip') return [`${where}: skipped, ${event.reason}`];
    if (event.kind === 'PipelineError') return [`${where}: ${String(event.data)}`];
    return [];
  });
  return [...new Set(reasons)];
}

describe('the React Compiler compiles the renderer (perf-under-load M2)', () => {
  it('refuses a function only in the files listed, and in each of them', () => {
    const refusing = new Map(sources().flatMap((file) => {
      const reasons = refusals(file);
      return reasons.length > 0 ? [[file, reasons] as const] : [];
    }));
    // a file that newly refuses, with why; a listed file that compiles whole now leaves the list
    expect({
      newlyRefusing: Object.fromEntries([...refusing].filter(([file]) => !REFUSING.includes(file))),
      compilingWhole: REFUSING.filter((file) => !refusing.has(file)),
    }).toEqual({ newlyRefusing: {}, compilingWhole: [] });
  }, 300_000);
});
