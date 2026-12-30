// The host and the transcript read the same result to find an artifact's
// title. The host stores only the place of that result, not the title.
import type { ContentBlock, SessionEvent } from '../graph/events';
import type { ToolUseId } from '../graph/ids';
import { HISTORICAL_ARTIFACT_UPDATE } from './artifact-update';
import { MAWS_SERVER_NAME } from './tools';

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});
// E2 start (Design §9, Decision Log 23): a `maws` result's JSON from the first text block that parses as a JSON object,
// null when none does. Beside an image block the engine adds a text block of its own pointing at the saved original
// (M0: `[image, "[Image: source: …]", <server JSON>]`), which `resultJson`'s joined text would not parse.
export function firstJsonBlock(content: string | ContentBlock[]): unknown {
  const texts = typeof content === 'string' ? [content] : content.filter((block) => block.type === 'text').map((block) => typeof block.text === 'string' ? block.text : '');
  for (const text of texts) {
    const value = jsonObjectOf(text);
    if (value !== null) return value;
  }
  return null;
}

// A text block's JSON object, null when the text is not JSON or not an object (E4c's `textAfterJson` asks the same).
export function jsonObjectOf(text: string): object | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const PREFIX = `mcp__${MAWS_SERVER_NAME}__`;
const TITLE_GIVING = new Set(['artifact_create', 'artifact_publish', HISTORICAL_ARTIFACT_UPDATE, 'artifact_read',
  'artifact_list', 'artifact_search', 'artifact_screenshot'].map((name) => PREFIX + name));

export function artifactRef(tool: string, input: unknown): string | null {
  if (!tool.startsWith(PREFIX + 'artifact_')) return null;
  const ref = record(input)[tool === PREFIX + 'artifact_screenshot' ? 'id' : 'artifact'];
  return typeof ref === 'string' && ref !== '' ? ref : null;
}

// What a run of events' results named: each id and handle a result gave a title to, the latest result's title kept.
// Read leniently (any result of a tool that names artifacts, by the keys its JSON carries), so a result written by an
// older build still names what it named. A screenshot's and a delivery's result carry the artifact's id as
// `deliverableId` and may carry its handle as `id`.
export function artifactTitlesOf(events: readonly SessionEvent[]): Map<string, string> {
  const titles = new Map<string, string>();
  const tools = new Map<ToolUseId, string>();
  for (const event of events) {
    if (event.kind === 'tool.use') tools.set(event.toolUseId, event.toolName);
    else if (event.kind === 'tool.result') noteArtifactTitles(tools.get(event.toolUseId), event, titles);
  }
  return titles;
}

export function noteArtifactTitles(tool: string | undefined, event: Extract<SessionEvent, { kind: 'tool.result' }>, titles: Map<string, string>): void {
  if (!tool || !TITLE_GIVING.has(tool) || event.isError) return;
  const named = (value: unknown) => {
    const item = record(value);
    if (typeof item.title !== 'string' || item.title === '') return;
    for (const key of [item.artifactId, item.deliverableId, item.id, item.handle]) if (typeof key === 'string' && key !== '') titles.set(key, item.title);
  };
  const json = record(firstJsonBlock(event.content));
  named(json);
  for (const list of [json.artifacts, json.hits]) if (Array.isArray(list)) list.forEach(named);
}
