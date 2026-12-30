// A far result belongs to the window that named it, even where the tab has moved on. Hold only this open button's
// partial answer; a Retry after a dropped link asks for the next offset and never starts a second reading.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, MessageUuid } from '@shared/graph/ids';
import { formatBytes } from '../../tools/agents/log/log-model';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { QuietSpinner } from '../../ui/spinner';
import { EventReading, ResultError } from '../source/result';
import type { FarWindow } from './window';

export const ResultWindow = createContext<FarWindow | null>(null);

export function ResultButton({ message, events, fallback }: { message?: MessageUuid; events?: EventId[]; fallback?: string }) {
  const window = useContext(ResultWindow);
  if (!window) return null;
  const { omitted, pictures, branch } = window.held;
  const event = window.held.events.find(e => omitted.has(e.id) && (events ? events.includes(e.id) : e.kind === 'user.message' && e.messageUuid === message));
  if (!event) return fallback ? <span>{fallback}</span> : null;
  const picture = pictures.get(event.id);
  const label = events ? 'Open full result' : picture === undefined ? 'Load attachment' : `Load picture (${formatBytes(picture)})`;
  return <Load key={JSON.stringify([branch, event.id])} window={window} stub={event} branch={branch} label={label} />;
}

function Load({ window, stub, branch, label }: { window: FarWindow; stub: SessionEvent; branch: string; label: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ResultError | null>(null);
  const prefix = useRef(new EventReading());
  const held = useRef(false);
  useEffect(() => {
    held.current = true;
    return () => { held.current = false; };
  }, []);
  const load = async () => {
    setLoading(true);
    setError(null);
    const buffer = prefix.current;
    const unavailable = new ResultError('This result isn’t available.');
    try {
      const event = await buffer.read(ipc, window.machine as MachineRef, {
        of: { conversation: stub.sessionId }, branch, agent: window.agentId, item: { is: 'event', event: stub.id, digest: window.held.digests.get(stub.id) },
      }, () => held.current && window.held.branch === branch && window.held.omitted.has(stub.id));
      if (event.kind !== stub.kind || event.id !== stub.id) throw unavailable;
      if (!window.complete(branch, event)) throw unavailable;
    } catch (reason) {
      const failure = reason instanceof ResultError ? reason : unavailable;
      if (!failure.retry) prefix.current = new EventReading();
      setError(failure);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="transcript-spill" data-error={error ? '' : undefined}>
      {error && <span role="status">{error.message}</span>}
      {loading ? <QuietSpinner label="Loading…" /> : (!error || error.retry) && <button type="button" onClick={() => void load()}>{error ? 'Retry' : label}</button>}
    </div>
  );
}
