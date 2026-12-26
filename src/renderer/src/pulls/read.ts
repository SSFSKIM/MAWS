// The reads behind the pull request surfaces: each only while it is on screen, about once a minute, sooner after an act
// or while GitHub is still working a verdict out, and never while the window is hidden
// (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, Binding 6). Main holds the last answer and its age.
import { useEffect } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import type { PullRef } from '@shared/graph/pull-request';
import { pullKey } from '@shared/graph/pull-request';
import type { CommandOutput } from '@shared/ipc/schema';
import type { PullView } from '@shared/ipc/schema/pulls';
import { ipc } from '../ipc/client';
import { useShown } from '../app/shown';
import { useCommand } from '../ipc/query';

export const EVERY_MS = 60_000;
const COMPUTING_MS = 4_000;
const COMPUTING_FOR_MS = 60_000; // how long it is asked for that often, then at the usual pace

const ofPull = (key: readonly unknown[], pulls: readonly PullRef[] | null): boolean => {
  const [, name, input] = key as [unknown, string, { repository?: string; number?: number } | undefined];
  if (name === 'pulls.list') return true;
  if (name !== 'pulls.read') return false;
  return pulls === null || pulls.some((pull) => input?.repository !== undefined && pullKey(pull) === pullKey(input as PullRef));
};

/** Mounted once by each surface: what main says is no longer so is read again while it shows. */
export function usePullsChanged(): void {
  const client = useQueryClient();
  useEffect(() => ipc.on('pulls.changed', ({ pulls }) => void client.invalidateQueries({ predicate: ({ queryKey }) => ofPull(queryKey, pulls) })), [client]);
}

const SHOWN = { staleTime: 10_000, refetchOnMount: 'always', refetchOnWindowFocus: true, refetchIntervalInBackground: false } as const;

export const useList = (finished: boolean, also: string[]) => {
  const enabled = useShown(); // as `useView`: the list is a tab too
  return useCommand('pulls.list', { finished, also, again: false }, { ...SHOWN, enabled, refetchInterval: EVERY_MS, placeholderData: keepPreviousData });
};

/** This Mac's projects and their repositories, from their folders alone: for a view that stands without the list. */
export const useProjects = (enabled: boolean) => useCommand('pulls.projects', {}, { enabled, staleTime: EVERY_MS });

type ReadAnswer = CommandOutput<'pulls.read'>;
const computing = (view: PullView | null | undefined): boolean => view?.state === 'open' && view.verdict.state === 'computing';

const began = new Map<string, number>(); // since when each has been worked out
function pace(key: string, view: PullView | null | undefined): number {
  if (!computing(view)) began.delete(key);
  else if (!began.has(key)) began.set(key, Date.now());
  return Date.now() - (began.get(key) ?? 0) < COMPUTING_FOR_MS ? COMPUTING_MS : EVERY_MS;
}

export const useView = ({ repository, number }: PullRef) => {
  const enabled = useShown(); // a tab in a sidebar that is hidden, or under a page, reads nothing
  return useCommand('pulls.read', { repository, number, again: false }, {
    ...SHOWN,
    enabled,
    refetchInterval: ({ state }) => pace(pullKey({ repository, number }), (state.data as ReadAnswer | undefined)?.value),
  });
};

/** The person asked for it: past what is held. */
export async function readAgain(client: ReturnType<typeof useQueryClient>, pull: PullRef): Promise<void> {
  const { repository, number } = pull;
  const result = await ipc.invoke('pulls.read', { repository, number, again: true });
  if (result.ok) client.setQueryData(['maws', 'pulls.read', { repository, number, again: false }], result.value);
}
export async function listAgain(client: ReturnType<typeof useQueryClient>, finished: boolean, also: string[]): Promise<void> {
  const result = await ipc.invoke('pulls.list', { finished, also, again: true });
  if (result.ok) client.setQueryData(['maws', 'pulls.list', { finished, also, again: false }], result.value);
}
