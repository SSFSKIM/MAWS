// An option's HTML preview on a seeded record, for the app's and the page's e2e (the question sheet's C9, its MAWS plan's
// M2 and §I7): the three mockups written for C9 (test/fixtures/sheet/html-previews/) as an agent marks them, and a
// reporting document as an option's preview, which reports from inside its frame what it could reach (B7's
// `reportingBlock`, test/support/task-board-html.ts) and, a moment after the first press on any of its links, posts a
// second address with no press of its own. Every question is in the record's stored shape; every word is invented.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reportingBlock, type ReportingBlock } from './task-board-html';

const PREVIEWS = join(__dirname, '../fixtures/sheet/html-previews');
const mockup = (name: string) => readFileSync(join(PREVIEWS, `${name}.html`), 'utf8');

/** The three mockups, each a whole document with its own style and script. */
export const MOCKUPS = {
  sidebar: mockup('settings-sidebar'),
  tabs: mockup('settings-tabs'),
  dashboard: mockup('usage-dashboard'),
} as const;

/** For each mockup, an element its own script draws, which is there only once the script has run. */
export const MOCKUP_RAN = { sidebar: '#rows > *', tabs: '[role="tab"]', dashboard: '#tiles > *' } as const;
/** Each mockup's own `<title>`, which no response of the page's origin may carry but the read's model. */
export const MOCKUP_TITLES = Object.values(MOCKUPS).map((html) => /<title>([^<]+)<\/title>/.exec(html)![1]!);

/** A Markdown preview and a context, each holding a block of HTML, which a surface draws as its text. */
export const MARKDOWN_BLOCK = '<div id="markdown-block" style="color: red">a block in Markdown</div>';
export const CONTEXT_BLOCK = '<div id="context-block"><script>window.__contextRan = 1</script>a block in the context</div>';

type Stored = Record<string, unknown>;
const stored = (n: number, rest: Stored): Stored => ({
  id: `q${n}`,
  revision: 1,
  asker: 'main',
  askedAt: `2026-12-06T09:${String(n).padStart(2, '0')}:00.000Z`,
  callId: `toolu_01Mockup${String(n).padStart(4, '0')}`,
  multiSelect: false,
  references: [],
  ...rest,
});

/**
 * The settings question: the sidebar mockup recommended, the tabs mockup, and a third option whose Markdown preview
 * holds a block; its context holds one too.
 */
export const settingsQuestion = (n = 1): Stored =>
  stored(n, {
    header: 'Settings',
    question: 'Which layout should the settings page take?',
    context: ['Two directions, each a running mockup.', '', CONTEXT_BLOCK, '', 'Pick the one to build.'].join('\n'),
    options: [
      { label: 'Sidebar', description: 'Sections down the left, one page each', recommended: true, preview: MOCKUPS.sidebar, previewFormat: 'html' },
      { label: 'Tabs', description: 'Sections across the top, as cards', preview: MOCKUPS.tabs, previewFormat: 'html' },
      { label: 'Keep today’s page', description: 'One long page', preview: `One long page, as today.\n\n${MARKDOWN_BLOCK}` },
    ],
  });

/** The usage question: the dashboard mockup recommended, and an option with no preview. */
export const dashboardQuestion = (n = 2): Stored =>
  stored(n, {
    header: 'Usage',
    question: 'Which way should the usage page lead?',
    options: [
      { label: 'Chart first', description: 'The month’s chart, then the table', recommended: true, preview: MOCKUPS.dashboard, previewFormat: 'html' },
      { label: 'Table first', description: 'The table alone, as today' },
    ],
  });

/**
 * The timing question (M4's figure, §I7): the three mockups as its three options, so a pick of any one shows a preview of
 * another label and makes that option's frame anew (a pick of an option with no preview would keep the recommended one's).
 */
export const timingQuestion = (n: number): Stored =>
  stored(n, {
    header: 'Timing',
    question: 'Which of the three should the first screen be?',
    options: [
      { label: 'Sidebar', recommended: true, preview: MOCKUPS.sidebar, previewFormat: 'html' },
      { label: 'Tabs', preview: MOCKUPS.tabs, previewFormat: 'html' },
      { label: 'Dashboard', preview: MOCKUPS.dashboard, previewFormat: 'html' },
    ],
  });
/** A question whose previews are Markdown alone, which keeps the two columns from 560 px. */
export const markdownQuestion = (n: number): Stored =>
  stored(n, {
    header: 'Wording',
    question: 'Which wording should the banner use?',
    options: [
      { label: 'Short', recommended: true, preview: 'Saved.' },
      { label: 'Long', preview: 'Your changes were saved a moment ago.' },
    ],
  });

/** A question of plain options whose context is long, to stand below a preview and scroll it away. */
export const longQuestion = (n: number): Stored =>
  stored(n, {
    header: `Part ${n}`,
    question: `Which way should part ${n} go?`,
    context: Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of part ${n}, which says nothing that matters here.`).join('\n\n'),
    options: [{ label: `Way ${n}a`, recommended: true }, { label: `Way ${n}b` }],
  });

/** The address a reporting preview posts with no press, a moment after its first press. */
export const AGAIN_PATH = '/again';
/** What a reporting preview writes to its console as it posts that address: the witness that the post was made. */
export const AGAIN_SENT = 'sealed-block-again-sent';

/**
 * A reporting document (`reportingBlock`'s, numbered 1, so its option is the question's first), which 1.5 s after a
 * press on its last link posts `<again>/again` to open, with no press of its own: inside the press's activation, from
 * a frame that has opened one link and seen no focus leave it since.
 */
export function reportingPreview(block: ReportingBlock & { again: string }): string {
  const last = JSON.stringify((block.links ?? []).at(-1) ?? '');
  const again = JSON.stringify(`${block.again}${AGAIN_PATH}`);
  return [
    reportingBlock(block),
    '<script>',
    `document.addEventListener('click', (event) => { const link = event.target instanceof Element ? event.target.closest('a') : null; if (link !== null && link.getAttribute('href') === ${last}) setTimeout(() => { parent.postMessage({ sealedFrame: 1, open: ${again} }, '*'); console.log(${JSON.stringify(AGAIN_SENT)}); }, 1500); }, true);`,
    '</script>',
  ].join('\n');
}

/** A question whose first option's preview is a reporting document, and whose second's is a small one. */
export const reportingQuestion = (preview: string, n = 1): Stored =>
  stored(n, {
    header: 'Seal',
    question: 'Which of these may run?',
    options: [
      { label: 'The reporting one', recommended: true, preview, previewFormat: 'html' },
      { label: 'A small one', preview: '<p id="small">a small mockup</p>', previewFormat: 'html' },
    ],
  });
