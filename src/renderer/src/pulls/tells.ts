// "Tell the session about changes" as this window shows it: which pull requests tell which session, main's own list.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey, type PullRef } from '@shared/graph/pull-request';
import type { PullTell } from '@shared/ipc/schema/pulls';
import { ipc } from '../ipc/client';
import { useCommand } from '../ipc/query';
import { say, titleOfSession } from './acts';
import { TOLD } from './copy';

export function useTell(pull: PullRef): PullTell | null {
  const client = useQueryClient();
  useEffect(() => ipc.on('pulls.tellChanged', (value) => client.setQueryData(['maws', 'pulls.tells', {}], value)), [client]);
  const { data } = useCommand('pulls.tells', {}, { staleTime: Infinity, refetchOnMount: 'always' }); // what was said while no view listened
  return data?.tells.find((tell) => pullKey(tell) === pullKey(pull)) ?? null;
}

export async function setTell({ repository, number }: PullRef, appSessionId: AppSessionId | null): Promise<void> {
  const result = await ipc.invoke('pulls.tell', { pull: { repository, number }, appSessionId });
  if (!result.ok) say(result.error.message, 'warning');
  else say(appSessionId === null ? TOLD.notTelling : TOLD.telling(titleOfSession(appSessionId)));
}
