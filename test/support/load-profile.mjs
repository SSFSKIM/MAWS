// The load scene's stream planner (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, "The
// profiles"; Interfaces §B, the stub's contract): the one place that says what a `load:<profile>:<seconds>` directive
// emits. test/support/latency-engine-stub.mjs plays the plan, frame by frame, and the scene counts against it, so the
// two can never disagree. Plain Node ESM: the stub imports it as a script, TypeScript through load-profile.d.mts. No
// `import.meta`: the e2e scene imports it through Playwright's CommonJS transform, so the profile's path is the caller's
// (`PROFILE_FIXTURE` under test/fixtures).
//
// A plan is a list of timed steps, each one frame of a kind (`kindOf`, the key the stub's counts file uses), opened by
// the turn's start (the prompt's lifecycle, the turn's `system` init and status, the prompt's echo) and ended by a
// closing at the directive's end. `realistic` plays the profile's cycle of stream rows per active second, row j of
// second i at i·1000 + ⌊j·1000/n⌋ ms, through rounds of `round.rows` rows: the content rows spread evenly among pings,
// each round one message of a thinking block, a text block and a tool-input block, then the tool's result. Its closing
// finishes the round under way, if its message has started, then answers with a short final message. `burst` streams
// `deltasPerSecond` text deltas a second, all in one text block, of a markdown text carrying one code fence and then
// prose; its closing completes that block. Both end with the `result` and the prompt's completed lifecycle.
//
// Counting: a whole directive of `seconds` emits every step of `planDirective(…, seconds)`; one cut off emits the steps
// before its closing whose time is at most the time played. The stub records as `playedSeconds` the time of the last
// step it wrote, and writes every step of one time in one go, so `expectedFrames(…, playedSeconds, { complete: false })`
// is exactly what it has written so far. Counts are additive over time: the steps at most `b` are those at most `a`
// and those in (a, b].
import { readFileSync } from 'node:fs';

export const PROFILE_FIXTURE = 'load/stream-profile.json';
export const BURST_FENCE_LAST_LINE = 'burst-fence-last-line';
const DIRECTIVE = /^load:([a-z]+):(\d+(?:\.\d+)?)(?::(noappend))?$/;
const DELTA = 'stream_event:content_block_delta:';
const FALLBACK_SESSION = '00000000-0000-4000-8000-000000000000';

export function readProfiles(path) {
  const profiles = JSON.parse(readFileSync(path, 'utf8'));
  if (profiles.version !== 1) throw new Error(`${path}: stream profile version ${profiles.version}, not 1`);
  const { round } = profiles.realistic;
  const content = contentRows(round);
  if (content >= round.rows) throw new Error(`${path}: a round of ${round.rows} rows cannot hold its ${content} content rows`);
  return profiles;
}

// `load:<profile>:<seconds>`, with `:noappend` for a play that writes nothing to disk (the appends diagnostic)
export function parseDirective(text) {
  const match = DIRECTIVE.exec(text.trim());
  return match ? { profile: match[1], seconds: Number(match[2]), append: match[3] !== 'noappend' } : null;
}

// The one file a session's tool rounds keep rewriting, relative to its folder
export const toolFileOf = (sessionId) => `load-scratch/${sessionId.slice(0, 8)}.md`;
// Whether a directive's k-th tool result (from 1) carries the profile's image: one in `every`, half a period in, counted
// within the directive, so a replay of a directive carries its images where it did whatever ran before it in the process,
// and a directive of n results carries n / every of them rounded to the nearest whole image.
export const carriesImage = (k, every) => k % every === Math.floor(every / 2) % every;

// A frame's counts key: its type; a stream row's event, a delta's subtype beside it; a system row's subtype
export function kindOf(frame) {
  if (frame.type === 'stream_event') return frame.event.type === 'content_block_delta' ? `${DELTA}${frame.event.delta.type}` : `stream_event:${frame.event.type}`;
  if (frame.type === 'system') return `system:${frame.subtype}`;
  return frame.type;
}

const WORDS = 'the build step reads each module and writes its output beside it then checks the result against the recorded list before the next one starts'.split(' ');
// Synthetic text of exactly `n` characters, varied by `seed`
function fill(seed, n) {
  let out = '';
  for (let i = 0; out.length < n; i += 1) out += `${WORDS[(seed * 7 + i * 3) % WORDS.length]} `;
  return out.slice(0, n);
}
// `text` cut into `parts` pieces as even as can be
const pieces = (text, parts) => Array.from({ length: parts }, (_, i) => text.slice(Math.floor((i * text.length) / parts), Math.floor(((i + 1) * text.length) / parts)));

const contentRows = (round) => 9 + round.thinkingDeltas + round.textDeltas + round.inputJsonDeltas;
const opening = () => [
  { kind: 'command_lifecycle', state: 'queued' },
  { kind: 'command_lifecycle', state: 'started' },
  { kind: 'system:init' },
  { kind: 'system:status' },
  { kind: 'user', echo: true },
];
const ending = (text) => [{ kind: 'result', text }, { kind: 'command_lifecycle', state: 'completed' }];

// One realistic round's content rows: each entry the steps written at that row's time, in order
function roundRows(p, round, sessionId) {
  const { thinkingDeltas, textDeltas, inputJsonDeltas } = p.round;
  const rows = [[{ kind: 'stream_event:message_start' }]];
  const thinking = Array.from({ length: thinkingDeltas }, (_, i) => fill(round * 31 + i, p.deltaChars));
  rows.push([{ kind: 'stream_event:content_block_start', index: 0, block: 'thinking' }]);
  let tokens = 0;
  for (const text of thinking) {
    const delta = Math.ceil(text.length / 4);
    tokens += delta;
    rows.push([{ kind: 'system:thinking_tokens', tokens, delta }, { kind: `${DELTA}thinking_delta`, index: 0, text }]);
  }
  rows.push([{ kind: 'assistant', index: 0, block: 'thinking', text: thinking.join('') }, { kind: 'stream_event:content_block_stop', index: 0 }]);
  const reply = Array.from({ length: textDeltas }, (_, i) => fill(round * 17 + i, p.deltaChars));
  rows.push([{ kind: 'stream_event:content_block_start', index: 1, block: 'text' }]);
  for (const text of reply) rows.push([{ kind: `${DELTA}text_delta`, index: 1, text }]);
  rows.push([{ kind: 'assistant', index: 1, block: 'text', text: reply.join('') }, { kind: 'stream_event:content_block_stop', index: 1 }]);
  const file = toolFileOf(sessionId);
  const input = { command: `node scripts/build-step.mjs --round ${round} --out ${file}`, description: `Run build step ${round}` };
  rows.push([{ kind: 'stream_event:content_block_start', index: 2, block: 'tool_use' }]);
  for (const text of pieces(JSON.stringify(input), inputJsonDeltas)) rows.push([{ kind: `${DELTA}input_json_delta`, index: 2, text }]);
  rows.push([{ kind: 'assistant', index: 2, block: 'tool_use', input }, { kind: 'stream_event:content_block_stop', index: 2 }]);
  rows.push([{ kind: 'stream_event:message_delta', stopReason: 'tool_use' }]);
  const head = `Build step ${round}: wrote ${file}\n`;
  const title = `# Load scratch\n\nRound ${round}.\n\n`;
  const toolResult = { round, text: head + fill(round, p.toolResultBytes - head.length), file: `${title}${fill(round * 3, p.toolFileBytes - title.length - 1)}\n` };
  rows.push([{ kind: 'stream_event:message_stop' }, { kind: 'user', toolResult }, { kind: 'system:status' }]);
  return rows;
}

function finalMessage(text) {
  return [
    { kind: 'stream_event:message_start' },
    { kind: 'stream_event:content_block_start', index: 0, block: 'text' },
    { kind: `${DELTA}text_delta`, index: 0, text },
    { kind: 'assistant', index: 0, block: 'text', text },
    { kind: 'stream_event:content_block_stop', index: 0 },
    { kind: 'stream_event:message_delta', stopReason: 'end_turn' },
    { kind: 'stream_event:message_stop' },
  ];
}

function planRealistic(p, endMs, sessionId) {
  const steps = opening().map((step) => ({ ...step, at: 0 }));
  const cycle = p.rowsPerSecond;
  const rowsPerRound = p.round.rows;
  const content = contentRows(p.round);
  let row = 0; // rows played, across rounds
  let rows = null; // the round under way's content rows
  let next = 0; // its next content row
  for (let second = 0; second * 1000 < endMs; second += 1) {
    const n = cycle[second % cycle.length];
    for (let j = 0; j < n; j += 1) {
      const at = second * 1000 + Math.floor((j * 1000) / n);
      if (at >= endMs) break;
      const r = row % rowsPerRound;
      if (r === 0) {
        rows = roundRows(p, row / rowsPerRound + 1, sessionId);
        next = 0;
      }
      const c = Math.floor((r * content) / rowsPerRound);
      if (Math.floor(((r + 1) * content) / rowsPerRound) === c) steps.push({ kind: 'stream_event:ping', at });
      else {
        for (const step of rows[c]) steps.push({ ...step, at });
        next = c + 1;
      }
      row += 1;
    }
  }
  const closingFrom = steps.length;
  if (rows !== null && next > 0) for (let c = next; c < content; c += 1) for (const step of rows[c]) steps.push({ ...step, at: endMs });
  const done = 'This stretch of the build is done.';
  for (const step of [...finalMessage(done), ...ending(done)]) steps.push({ ...step, at: endMs });
  return { steps, closingFrom, endMs };
}

// The burst's markdown: a lead paragraph, the fence and its 150 lines (the last carrying BURST_FENCE_LAST_LINE), then
// prose for as long as it is read
function burstText(p) {
  const lines = Array.from({ length: p.fenceLines - 1 }, (_, k) => {
    const i = k + 1;
    const code = `export const step${String(i).padStart(3, '0')} = makeStep(${i}, 'phase ${i % 7}');`;
    return code.length >= p.fenceLineChars - 4 ? code : `${code} // ${fill(i, p.fenceLineChars - code.length - 4)}`;
  });
  lines.push(`// ${BURST_FENCE_LAST_LINE}`);
  const doc = `${fill(1, p.leadChars)}\n\n\`\`\`${p.fenceLanguage}\n${lines.join('\n')}\n\`\`\`\n\n`;
  let text = doc;
  let paragraph = 0;
  return (end) => {
    while (text.length < end) text += `${fill(1000 + paragraph++, 400)}\n\n`;
    return text.slice(0, end);
  };
}

function planBurst(p, endMs) {
  const steps = [...opening(), { kind: 'stream_event:message_start' }, { kind: 'stream_event:content_block_start', index: 0, block: 'text' }].map((step) => ({ ...step, at: 0 }));
  const text = burstText(p);
  let n = 0;
  for (let second = 0; second * 1000 < endMs; second += 1) {
    for (let j = 0; j < p.deltasPerSecond; j += 1) {
      const at = second * 1000 + Math.floor((j * 1000) / p.deltasPerSecond);
      if (at >= endMs) break;
      steps.push({ kind: `${DELTA}text_delta`, index: 0, text: text((n + 1) * p.deltaChars).slice(n * p.deltaChars), at });
      n += 1;
    }
  }
  const closingFrom = steps.length;
  const whole = text(n * p.deltaChars);
  const closing = [
    { kind: 'assistant', index: 0, block: 'text', text: whole },
    { kind: 'stream_event:content_block_stop', index: 0 },
    { kind: 'stream_event:message_delta', stopReason: 'end_turn' },
    { kind: 'stream_event:message_stop' },
    ...ending(whole),
  ];
  for (const step of closing) steps.push({ ...step, at: endMs });
  return { steps, closingFrom, endMs };
}

// The steps a directive of `name` for `seconds` writes, and where its closing starts
export function planDirective(profiles, name, seconds, { sessionId = FALLBACK_SESSION } = {}) {
  const endMs = Math.round(seconds * 1000);
  if (name === 'realistic') return planRealistic(profiles.realistic, endMs, sessionId);
  if (name === 'burst') return planBurst(profiles.burst, endMs);
  throw new Error(`no stream profile ${name}`);
}

const tally = (steps) => {
  const out = {};
  for (const step of steps) out[step.kind] = (out[step.kind] ?? 0) + 1;
  return out;
};

// The frames by kind that playing `name` for `seconds` writes: the whole directive, its closing and result included;
// with `complete: false`, a directive cut off after `seconds` of play (the stub's `playedSeconds`)
export function expectedFrames(profiles, name, seconds, { complete = true } = {}) {
  if (complete) return tally(planDirective(profiles, name, seconds).steps);
  const playedMs = Math.round(seconds * 1000);
  const { steps, closingFrom } = planDirective(profiles, name, seconds + 1);
  return tally(steps.slice(0, closingFrom).filter((step) => step.at <= playedMs));
}

// The frames a counts file's directives account for: each ended one whole, the one under way to its `playedSeconds`
export function framesOfDirectives(profiles, directives) {
  const out = {};
  for (const d of directives) {
    const counts = d.endedAt === null ? expectedFrames(profiles, d.profile, d.playedSeconds, { complete: false }) : expectedFrames(profiles, d.profile, d.seconds);
    for (const [kind, n] of Object.entries(counts)) out[kind] = (out[kind] ?? 0) + n;
  }
  return out;
}
