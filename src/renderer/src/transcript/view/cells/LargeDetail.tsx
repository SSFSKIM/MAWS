// RW5: the opened detail of a call that is too large to have come whole (model/cut.ts): the detail it will be, with the
// beginning of what the call gave in it, how much there is, and the rest on its way, which opening it asked for. Those
// words stand where the finished detail has something else as high, or over the end of a list that scrolls, so nothing
// around it moves when the rest is here. A picture or a file change is not drawn until then: half of one shows nothing.
import { ResultButton } from '../../far/ResultButton';
import type { ReactNode } from 'react';
import { LARGE, LEFT_OUT, LEFT_OUT_THERE } from '../../model/copy';
import { isFarKey, savedCopyOf } from '../../model/keys';
import type { Cell } from '../../model/rows';
import { remoteMachineName } from '../../../lane-a/remote-session';
import { QuietSpinner } from '../../../ui/spinner';
import { useTranscriptContext } from '../context';
import { useWhole } from '../whole';
import { GenericDetail } from './GenericDetail';
import { McpDetail } from './McpDetail';
import { ReadDetail } from './ReadDetail';
import { SearchDetail } from './SearchDetail';
import { ShellDetail } from './ShellDetail';
import { WebDetail } from './WebDetail';

type Large = NonNullable<Cell['large']>;

function Beginning({ cell, rest }: { cell: Cell; rest: ReactNode }) {
  const { detail } = cell;
  switch (detail.kind) {
    case 'shell': return <ShellDetail cell={cell} detail={detail} rest={rest} />;
    case 'mcp': return <McpDetail cell={cell} detail={detail} rest={rest} />;
    case 'generic': return <GenericDetail cell={cell} detail={detail} rest={rest} />;
    case 'read': return <><ReadDetail detail={detail} />{rest}</>;
    case 'search': return <><SearchDetail detail={detail} />{rest}</>;
    case 'web': return <><WebDetail detail={detail} />{rest}</>;
    default: return rest;
  }
}

/** Of a saved copy: what the call was given and gave was not kept, and nothing here can bring it; of a far window: it is past what an answer carries. */
export function LeftOutDetail({ large }: { large: Large }) {
  const { storeKey } = useTranscriptContext();
  const session = savedCopyOf(storeKey);
  if (isFarKey(storeKey)) return <ResultButton events={large.events} fallback={LEFT_OUT_THERE} />;
  return (
    <div className="transcript-large" data-testid="left-out">
      <div className="transcript-spill">
        <span>{LEFT_OUT(session === null ? 'its machine' : remoteMachineName(session))}</span>
      </div>
    </div>
  );
}

export function LargeDetail({ cell, large }: { cell: Cell; large: Large }) {
  const { storeKey } = useTranscriptContext();
  const { state, retry } = useWhole(storeKey, large.events);
  return (
    <div className="transcript-large" data-kind={cell.detail.kind} data-testid="large-result" data-state={state}>
      <Beginning
        cell={cell}
        rest={
          <div className="transcript-spill" data-error={state === 'failed' ? '' : undefined}>
            <span>{state === 'failed' ? LARGE.failed : state === 'too_large' ? LARGE.tooLarge(large.length) : LARGE.head(large.length)}</span>
            {state === 'loading' && <QuietSpinner label={LARGE.loading} />}
            {state === 'failed' && <button type="button" onClick={retry}>{LARGE.retry}</button>}
          </div>
        }
      />
    </div>
  );
}
