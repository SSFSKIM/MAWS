import type { AppSessionId } from '@shared/graph/ids';
import { useComposerStore } from '../../stores/composer';
import { toast } from '../../stores/notices';

export interface LineReference {
  path: string;
  from: number;
  to?: number;
  side?: 'old' | 'new';
  scope: string;
  quote?: string;
}

// This is a draft action, never a send. Resolve only the originating session, at the press.
// An unavailable box must not surprise someone with a delayed edit after they change sessions.
export function addLineToChat(appSessionId: AppSessionId, line: LineReference): boolean {
  const { path, from, to = from, side, scope, quote } = line;
  const range = from === to ? String(from) : `${from}–${to}`;
  const version = side === 'old' ? 'before' : side === 'new' ? 'after' : null;
  const name = (path.split('/').at(-1) || path).replace(/\s+/g, ' ');
  const label = `${name}:${range}${version ? ' · ' + version : ''}`;
  const location = `${scope}${version ? ', ' + version : ''} · ${JSON.stringify(path)}:${range}`;
  const snippet = quote && quote.length > 2048 ? quote.slice(0, 2048).replace(/[\uD800-\uDBFF]$/, '') + '… (truncated)' : quote;
  const text = snippet === undefined ? location : `${location}\n${snippet}`;
  if (useComposerStore.getState().focusTargets.get(appSessionId)?.addReference?.(label, text)) return true;
  toast({ id: 'reference-not-added', level: 'warning', text: 'Reference not added. Open the original conversation with an editable message draft and try again.', actions: [], dismissible: true });
  return false;
}
