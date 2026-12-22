// HTML in a task's body for the browser and the app suites (the Task Board's B7, docs/doperpowers/plans/2026-12-02-
// task-board-b7-files-html.md, M6's Proves): blocks an agent could write, each opening a frame, which report from inside
// their frame what they could reach and draw what a spec reads there. Every block is one HTML block of CommonMark's (it
// opens with `<div` and holds no blank line), so the board runs each in one frame. What a block reports it writes into
// its own `#report` as JSON and to its console as `REPORT` and the JSON; the frame's console reaches a Playwright page's
// `console` event, so a spec reads it with no evaluation in the frame.

/** The marker of a block's console report. */
export const REPORT = 'sealed-block-report ';

/** A link's height in a block, and its place: the links stand one under another from the frame's top-left corner. */
export const LINK_PX = 24;
/** Where a block's `i`-th link is pressed, from the frame's top-left corner. */
export const linkPoint = (i: number) => ({ x: 20, y: i * LINK_PX + LINK_PX / 2 });

export interface ReportingBlock {
  links?: string[]; // each a link of its own, in order from the top
  // fetched at load: `page`, the surface's own origin (its `/api/tasks`); `https` and `http`, the rig's servers by a
  // public-looking name (each at `/ok`); `local`, the rig's https server by its loopback address (at `/local`)
  tries?: { page?: string; https?: string; http?: string; local?: string };
  unasked?: string; // an address its script posts as an opening right after load, with no press
}

/**
 * A block whose script, at load, tries what `tries` names and what a frame must be refused (its parent's document, the
 * top's address, storage, cookies, the app's bridge, a window), and reports each; with its links above, and a word in
 * the board's accent below.
 */
export function reportingBlock(block: ReportingBlock): string {
  const links = (block.links ?? []).map((href, i) => `<a id="link-${i}" href="${href}" style="display: block; height: ${LINK_PX}px; line-height: ${LINK_PX}px; margin: 0; padding: 0 8px;">link ${i}</a>`);
  const settings = JSON.stringify({ tries: block.tries ?? {}, unasked: block.unasked ?? null });
  return [
    '<div id="block" style="margin: 0;">',
    ...links,
    '<p id="words" style="margin: 8px;">The block’s words, <span id="accent" style="color: var(--accent);">in its accent</span>.</p>',
    '<pre id="report" style="margin: 8px; white-space: pre-wrap;">waiting</pre>',
    '<script>',
    '(async () => {',
    `  const settings = ${settings};`,
    '  const report = {};',
    '  const violations = [];',
    "  document.addEventListener('securitypolicyviolation', (event) => violations.push(event.effectiveDirective + ' ' + event.blockedURI));",
    "  const attempt = (name, run) => { try { const value = run(); report[name] = value === undefined ? 'ran' : 'gave ' + String(value); } catch (error) { report[name] = 'refused: ' + error.name; } };",
    "  const fetched = async (name, url) => { try { const answer = await fetch(url); report[name] = 'answered ' + answer.status + ' ' + (await answer.text()); } catch (error) { report[name] = 'failed: ' + error.name; } };",
    "  if (settings.unasked) setTimeout(() => parent.postMessage({ sealedFrame: 1, open: settings.unasked }, '*'), 300);",
    '  report.origin = self.origin;',
    "  attempt('parentDocument', () => parent.document.title);",
    "  attempt('topLocationRead', () => top.location.href);",
    "  attempt('localStorage', () => localStorage.length);",
    "  attempt('cookie', () => document.cookie);",
    "  attempt('appBridge', () => typeof window.maws);",
    "  attempt('windowOpen', () => (window.open('https://example.com/popup') === null ? 'null' : 'a window'));",
    "  const { page, https, http, local } = settings.tries;",
    "  if (page) await fetched('pageTasks', page + '/api/tasks');",
    "  if (https) await fetched('https', https + '/ok');",
    "  if (http) await fetched('http', http + '/ok');",
    "  if (local) await fetched('local', local + '/local');",
    "  await new Promise((resolve) => setTimeout(resolve, 200)); // a refused fetch rejects before its violation's event is dispatched",
    '  report.violations = violations;',
    '  report.done = true;',
    "  document.getElementById('report').textContent = JSON.stringify(report);",
    `  console.log(${JSON.stringify(REPORT)} + JSON.stringify(report));`,
    '})();',
    '</script>',
    '</div>',
  ].join('\n');
}

/** A block whose content grows by 150 px every 100 ms from 40 px to 2,000 px, past a frame's bound. */
export const GROWING_BLOCK = [
  '<div id="growing" style="margin: 0;">',
  '<div id="grows" style="height: 40px; background: var(--accent);"></div>',
  '<script>',
  "let tall = 40; const grow = setInterval(() => { tall += 150; document.getElementById('grows').style.height = tall + 'px'; if (tall >= 2000) clearInterval(grow); }, 100);",
  '</script>',
  '</div>',
].join('\n');

/** A small block of its own, for a body of many. */
export const smallBlock = (i: number) => `<div style="padding: 4px;">block ${i}</div>`;

/** A sentence of tags: two the board draws as elements, three it draws as their text, the image never asked for. */
export const TAGS_SENTENCE = 'Text with <span style="color: #c00; position: fixed">red</span> and <b>bold</b>, then <span onclick="alert(1)">clicked</span> <img src="https://images.example.com/x.png"> <a href="https://example.com/a">a link</a>.';

/** The transcript's case of a tag alone on a line, as a board's body holds it. */
export const TO_HUMAN = '<to-human>\nOne paragraph with **bold**\n</to-human>';

/**
 * A block as an agent writes one to show states in colour (the Task Board's B7, M8: the owner's pictures): a table in
 * the board's own colours by the frame's variables, one state in an orange of its own.
 */
export const STATES_BLOCK = [
  '<table style="border-collapse: collapse; margin: 4px 0;">',
  '<tr><th style="text-align: left; padding: 4px 16px 4px 0; color: var(--fg-muted);">Key</th><th style="text-align: left; padding: 4px 0; color: var(--fg-muted);">State</th></tr>',
  '<tr><td style="padding: 4px 16px 4px 0; border-top: 1px solid var(--border);">signing-2026</td><td style="padding: 4px 0; border-top: 1px solid var(--border); color: var(--accent);">rotated</td></tr>',
  '<tr><td style="padding: 4px 16px 4px 0; border-top: 1px solid var(--border);">signing-2025</td><td style="padding: 4px 0; border-top: 1px solid var(--border); color: #c2410c;">kept for a week</td></tr>',
  '</table>',
].join('\n');

/** The owner's pictures' body (M8): a picture between two steps, a frame, and a sentence with a coloured word. */
export const PICTURES_BODY = [
  '1. Open the console and sign in.',
  '',
  '   ![the console](console.png)',
  '',
  '2. Press Rotate, then check the keys:',
  '',
  STATES_BLOCK,
  '',
  'The old key stays <span style="color: #c00">active</span> for a week after the rotation.',
].join('\n');
