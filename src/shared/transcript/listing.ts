// What a call that lists something answered (spec 2026-12-23, bindings 6 and 8): sessions and agents, machines, sessions
// found, a session stopped, pages of the web; with the words and the fact its line reads. Null for a result that does
// not read as one, whose row then shows its text as it came.
import { plural } from './copy';
import { parseMachines, parseRegistry, parseSearch, parseStop, type FoundSession, type ListedMachine, type Registry, type Stopped } from './sminos';

export interface ListedPage { title: string; url: string }
export type Listing =
  | ({ kind: 'sessions' } & Registry)
  | { kind: 'machines'; project: string | null; machines: ListedMachine[]; rest: string[] }
  | { kind: 'found'; found: FoundSession[]; rest: string[] }
  | ({ kind: 'stopped' } & Stopped)
  | { kind: 'pages'; pages: ListedPage[]; said: string | null };

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The pages a WebSearch found: from its structured result, else from the `Links: [...]` its text holds. */
function pagesOf(text: string, structured: unknown): Extract<Listing, { kind: 'pages' }> | null {
  const { results } = record(structured);
  const parts: unknown[] = Array.isArray(results) ? results.flatMap((part) => (Array.isArray(record(part).content) ? (record(part).content as unknown[]) : [])) : [];
  if (parts.length === 0) {
    for (const [, links] of text.matchAll(/^Links: (\[.*\])$/gm)) {
      try {
        const read: unknown = JSON.parse(links!);
        if (Array.isArray(read)) parts.push(...read);
      } catch {
        return null;
      }
    }
  }
  const pages = parts.map(record).flatMap(({ title, url }) => (typeof url === 'string' && /^https?:\/\//.test(url) ? [{ title: typeof title === 'string' && title.trim() !== '' ? title.trim() : url, url }] : []));
  const said = Array.isArray(results) ? results.filter((part): part is string => typeof part === 'string').join('\n').trim() : '';
  return pages.length === 0 ? null : { kind: 'pages', pages: [...new Map(pages.map((page) => [page.url, page])).values()], said: said || null };
}

export function listingOf(toolName: string, input: unknown, result: { text: string; isError: boolean; structured: unknown }): Listing | null {
  if (toolName === 'StopThread') {
    const stopped = parseStop(input, result);
    return stopped === null || (stopped.outcome === 'unknown' && stopped.why === null) ? null : { kind: 'stopped', ...stopped };
  }
  if (result.isError) return null;
  switch (toolName) {
    case 'AgentRegistry': {
      const read = parseRegistry(result.text);
      return read === null ? null : { kind: 'sessions', ...read };
    }
    case 'ListEnv': {
      const read = parseMachines(result.text);
      return read === null ? null : { kind: 'machines', ...read };
    }
    case 'SearchThreads': {
      const read = parseSearch(result.text);
      return read === null ? null : { kind: 'found', ...read };
    }
    case 'WebSearch': return pagesOf(result.text, result.structured);
    default: return null;
  }
}

/** What the listing holds, after the line's words. */
export function listingFact(listing: Listing): { found?: string; none?: string } {
  switch (listing.kind) {
    case 'sessions': {
      const of = (state: string) => listing.sessions.filter((session) => session.state === state).length;
      const running = listing.agents.filter((agent) => agent.state === 'running').length;
      const said = [of('working') > 0 ? `${of('working')} working` : '', of('needs') > 0 ? `${of('needs')} ${of('needs') === 1 ? 'needs' : 'need'} you` : '', listing.sessions.length === 0 && running > 0 ? `${running} working` : ''].filter(Boolean);
      return said.length === 0 ? {} : { found: said.join(' · ') };
    }
    case 'machines': return { found: `${listing.machines.filter((machine) => machine.online === true).length} online` };
    case 'stopped': return listing.kept === true ? { found: 'its work is kept' } : {};
    case 'pages': return { found: plural(listing.pages.length, 'result') };
    case 'found': return {};
  }
}

/** The machines a listing is of: those of the org now, unless every one left it. */
export const machinesNow = (listing: Extract<Listing, { kind: 'machines' }>): ListedMachine[] => {
  const now = listing.machines.filter((machine) => !machine.retired);
  return now.length === 0 ? listing.machines : now;
};
