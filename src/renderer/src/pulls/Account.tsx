// "What changes" on a pull request (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): a short account for someone
// who does not read code, written by a model when they press, on this Mac, and kept by its commit. Its words may be a
// stranger's by way of the model, so they are drawn as text alone, here and nowhere else.
import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dateFormats } from '@shared/app/date-format';
import { pullKey } from '@shared/graph/pull-request';
import type { CommandResult } from '@shared/ipc/schema';
import type { PullAccount, PullAccountState } from '@shared/ipc/schema/pulls';
import { useShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { useCommand } from '../ipc/query';
import { SECONDARY } from '../sessions/ui';
import { SPINNER } from '../ui/spinner';
import { ACCOUNT, accountTrouble, VIEW } from './copy';
import { LINK, usePullUi } from './parts';

const BOX = 'mb-5 rounded-lg border border-border px-3.5 py-2.5';

export function Account() {
  const { view, fresh } = usePullUi();
  const { repository, number, head, base, baseOid } = view;
  const pull = { repository, number };
  const key = pullKey(pull);
  const client = useQueryClient();
  const enabled = useShown();
  const { data, error, isFetching, refetch } = useCommand('pulls.account', pull, { enabled, staleTime: Infinity, refetchOnMount: 'always' });
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => ipc.on('pulls.accountChanged', (changed) => { if (pullKey(changed) === key) void client.invalidateQueries({ queryKey: ['maws', 'pulls.account', { repository, number }] }); }), [client, key, repository, number]);

  const take = async (asked: Promise<CommandResult<'pulls.writeAccount' | 'pulls.stopAccount'>>) => {
    const answer = await asked;
    setRefused(answer.ok ? null : answer.error.message);
    if (answer.ok) client.setQueryData<PullAccountState>(['maws', 'pulls.account', pull], (was) => ({ ...answer.value, missing: was?.missing ?? null }));
  };
  const write = () => void take(ipc.invoke('pulls.writeAccount', { repository, number, head: head.oid, base, baseOid }));
  const stop = () => void take(ipc.invoke('pulls.stopAccount', pull));

  const account = data?.account ?? null;
  const writing = data?.writing != null;
  const missing = data?.missing ?? null;
  const failed = data?.failed != null && data.failed.head === head.oid ? accountTrouble(data.failed) : (refused ?? error?.message ?? null);
  const old = account !== null && (fresh || account.head !== head.oid || account.base !== base);
  const press = (words: string) => <button type="button" disabled={data === undefined || fresh} onClick={write} className={SECONDARY}>{words}</button>;

  const again = !writing && missing === null && failed === null; // else the line above it says what there is to do
  let line = null; // what is under way or in the way, over the account there is
  if (writing) line = <Line icon={<span className={SPINNER} />} words={ACCOUNT.writing}><button type="button" onClick={stop} className={SECONDARY}>{ACCOUNT.stop}</button></Line>;
  else if (missing !== null) line = <Line words={ACCOUNT.missing(missing)}><button type="button" disabled={isFetching} onClick={() => void refetch()} className={SECONDARY}>{VIEW.tryAgain}</button></Line>;
  else if (failed !== null) line = <Line words={ACCOUNT.failed(failed)}>{data === undefined ? <button type="button" disabled={isFetching} onClick={() => void refetch()} className={SECONDARY}>{VIEW.tryAgain}</button> : press(VIEW.tryAgain)}</Line>;

  return (
    <section aria-label={ACCOUNT.title} className={BOX}>
      {account === null && line === null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {press(ACCOUNT.title)}
          <span className="min-w-0 flex-1 basis-48 text-ui-sm text-fg-muted">{ACCOUNT.offer}</span>
        </div>
      ) : (
        <h3 className="m-0 text-ui font-semibold">{ACCOUNT.title}</h3>
      )}
      {line}
      {old && <Line words={fresh ? ACCOUNT.oldFresh : account!.head === head.oid ? ACCOUNT.oldBase(account!.base) : ACCOUNT.old(account!.head)}>{!fresh && again && press(ACCOUNT.again)}</Line>}
      {account !== null && <Written account={account} old={old} />}
    </section>
  );
}

const Line = ({ icon, words, children }: { icon?: ReactNode; words: string; children?: ReactNode }) => (
  <div role="status" className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
    {icon}
    <span className="min-w-0 flex-1 basis-48 text-fg-muted [overflow-wrap:anywhere]">{words}</span>
    {children}
  </div>
);

function Written({ account: { sentence, scenes, same, unread, at }, old }: { account: PullAccount; old: boolean }) {
  const count = unread.files.length + unread.more;
  return (
    <div className={`[overflow-wrap:anywhere] ${old ? 'text-fg-muted' : ''}`}>
      <p className="mt-1.5 mb-0">{sentence}</p>
      {scenes.map(({ when, before, now }, i) => (
        <dl key={i} className="mt-2.5 mb-0 grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 border-t border-border pt-2.5">
          <Fact name={ACCOUNT.when} words={when} />
          {before !== null && <Fact name={ACCOUNT.before} words={before} quiet />}
          <Fact name={ACCOUNT.now} words={now} />
        </dl>
      ))}
      {same !== null && <p className="mt-2.5 mb-0 border-t border-border pt-2.5"><span className="text-fg-muted">{ACCOUNT.same}</span> {same}</p>}
      <div className="mt-2.5 text-ui-sm text-fg-muted">
        {ACCOUNT.by(dateFormats().dateTime(Date.parse(at)))}
        {unread.description && ` ${ACCOUNT.descriptionCut}`}
        {count > 0 && (
          <details>
            <summary className={`${LINK} w-fit`}>{ACCOUNT.unread(count)}</summary>
            <ul className="mt-1 mb-0 list-none p-0">
              {unread.files.map((path, i) => <li key={i}>{path}</li>)}
              {unread.more > 0 && <li>{ACCOUNT.unreadMore(unread.more)}</li>}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

const Fact = ({ name, words, quiet = false }: { name: string; words: string; quiet?: boolean }) => (
  <>
    <dt className="text-fg-muted">{name}</dt>
    <dd className={`m-0 ${quiet ? 'text-fg-muted' : ''}`}>{words}</dd>
  </>
);
