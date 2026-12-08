// The picker and the searcher (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2; the
// composite's D12, R6): every Mac's sessions in the copy, live and stopped, searched in the browser by text over alias,
// project, works-on line and summary, with filters for state, project, machine and channel. With a channel it adds to it;
// without, a chosen thread joins a channel or starts one. A session that is no thread (lane B) is listed and not offered,
// with the reason; private sessions are a count.
import { useState, type ReactNode } from 'react';
import { actLine, takesThreadActs } from '@shared/fleet/lines';
import type { FleetPress } from '@shared/fleet/parts';
import { actLineOf } from '@shared/fleet/standing';
import type { FleetSession } from '@shared/fleet/view';
import { useFleet } from './context';
import { FLEET } from './copy';
import { BUTTON, StateMark, TEXT_BUTTON, useReadings } from './parts';
import { ActFate, channelSetOf } from './threads';

const STATES = ['working', 'idle', 'waiting', 'stopped'] as const;

/** `text` with each place `query` matches marked on a neutral ground (the accent is kept for what needs the owner). */
function marked(text: string, query: string): ReactNode {
  if (query === '') return text;
  const lower = text.toLowerCase();
  const out: ReactNode[] = [];
  let at = 0;
  for (let found = lower.indexOf(query, at); found !== -1; found = lower.indexOf(query, at)) {
    if (found > at) out.push(text.slice(at, found));
    out.push(<mark key={found} className="rounded-[2px] bg-bg-active text-fg">{text.slice(found, found + query.length)}</mark>);
    at = found + query.length;
  }
  out.push(text.slice(at));
  return out;
}

const matches = (session: FleetSession, query: string) =>
  query === '' || [session.alias, session.project ?? '', session.charge ?? '', ...session.summary.map(([, text]) => text)].some((text) => text.toLowerCase().includes(query));

export function Picker({ channel: channelId }: { channel: string | null }) {
  const { fleet } = useReadings();
  const [text, setText] = useState('');
  const [state, setState] = useState<string>('');
  const [project, setProject] = useState<string>('');
  const [machine, setMachine] = useState<string>('');
  const [outside, setOutside] = useState(channelId !== null);
  const channel = channelId === null ? null : (fleet.channels.find((c) => c.id === channelId) ?? null);
  const query = text.trim().toLowerCase();
  const projects = [...new Set(fleet.sessions.map((s) => s.project ?? ''))].sort();
  const machines = [...new Map(fleet.sessions.map((s) => [s.machine.ref, s.machine.name])).entries()];
  const shown = fleet.sessions.filter(
    (s) =>
      matches(s, query) &&
      (state === '' || s.state === state) &&
      (project === '' || (s.project ?? '') === project) &&
      (machine === '' || s.machine.ref === machine) &&
      (!outside || channelId === null || !s.channels.includes(channelId)),
  );
  const select = 'h-8 rounded-full border border-border-strong bg-bg px-3 text-fg outline-accent focus-visible:outline-2 pointer-coarse:h-11';
  return (
    <section data-fleet-picker={channelId ?? ''} className="flex flex-col gap-2 py-3">
      <div className="flex flex-col gap-2 border-b border-border px-4 pb-3">
        <input
          type="search"
          aria-label={FLEET.find}
          placeholder={FLEET.find}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="h-10 rounded-lg border border-border-strong bg-bg px-3 text-fg outline-accent focus-visible:outline-2"
        />
        <div className="flex flex-wrap gap-2">
          <select aria-label="State" value={state} onChange={(event) => setState(event.target.value)} className={select}>
            <option value="">Any state</option>
            {STATES.map((word) => (
              <option key={word} value={word}>
                {word[0]!.toUpperCase() + word.slice(1)}
              </option>
            ))}
          </select>
          <select aria-label="Project" value={project} onChange={(event) => setProject(event.target.value)} className={select}>
            <option value="">Any project</option>
            {projects.map((name) => (
              <option key={name} value={name}>
                {name === '' ? FLEET.noProject : name}
              </option>
            ))}
          </select>
          <select aria-label="Machine" value={machine} onChange={(event) => setMachine(event.target.value)} className={select}>
            <option value="">Any machine</option>
            {machines.map(([ref, name]) => (
              <option key={ref} value={ref}>
                {name}
              </option>
            ))}
          </select>
          {channel !== null && (
            <button type="button" aria-pressed={outside} onClick={() => setOutside(!outside)} className={`${select} ${outside ? 'bg-bg-active' : ''}`}>
              {`Not in ${channel.name}`}
            </button>
          )}
        </div>
      </div>
      <ul className="m-0 flex flex-col gap-1 p-0 px-1">
        {shown.map((session) => (
          <PickerRow key={`${session.machine.ref}\n${session.session}`} session={session} query={query} channel={channelId === null ? null : { id: channelId, name: channel?.name ?? channelId }} />
        ))}
      </ul>
      {fleet.privates.map(({ machine: m, count }) => (
        <p key={m.ref} className="m-0 px-4 pt-2 text-ui-sm text-fg-muted">
          {FLEET.privateSessions(count, m.name)}
        </p>
      ))}
    </section>
  );
}

function PickerRow({ session, query, channel }: { session: FleetSession; query: string; channel: { id: string; name: string } | null }) {
  const { fleet } = useReadings();
  const { host, send, presses } = useFleet();
  const [choosing, setChoosing] = useState(false);
  const [name, setName] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const inChannels = session.channels.flatMap((id) => fleet.channels.find((c) => c.id === id)?.name ?? []);
  const where = inChannels.length === 0 ? 'in no channel' : `in ${inChannels.join(', ')}`;
  const thread = session.thread;
  const offered = session.lane === 'A' && thread !== null;
  const takes = takesThreadActs(channelSetOf(session.part));
  const mine = presses.filter((press) => {
    const line = press.kind === 'channel' && press.machine === session.machine.ref ? actLineOf(press) : null;
    return line !== null && 'thread' in line && line.thread === thread && line.session === session.session && (line.act === 'add' || line.act === 'create');
  });
  // a fate names the channel its line signed, whatever channel the picker was opened for
  const signedTo = (press: FleetPress): string | null => {
    const line = actLineOf(press);
    return line !== null && line.act === 'add' ? (fleet.channels.find((c) => c.id === line.channel)?.name ?? null) : null;
  };
  const act = async (fields: Parameters<typeof actLine>[0]) => {
    const line = actLine(fields, host.newKey());
    if (line === null) return setSaid(FLEET.notSent('these words cannot name a channel'));
    setChoosing(false);
    setSaid(await send(session.part, 'channel', line, null));
  };
  return (
    <li data-fleet-pick={session.alias} className="flex list-none items-start gap-3 px-3 py-2">
      <StateMark session={session} behind={false} />
      <div className={`flex min-w-0 flex-1 flex-col gap-0.5 ${offered ? '' : 'text-fg-muted'}`}>
        <span className="font-medium">{marked(session.alias, query)}</span>
        <span className="text-ui-sm text-fg-muted">
          {[session.project === null ? null : marked(session.project, query), `on ${session.machine.name}`, where].flatMap((part, at) => (part === null ? [] : at === 0 ? [part] : [' · ', part]))}
        </span>
        {!offered ? <span className="text-ui-sm">{FLEET.runsIt}</span> : session.charge !== null && <span className="text-fg-muted">{marked(session.charge, query)}</span>}
        {offered && !takes && <span className="text-ui-sm text-fg-muted">{FLEET.tooOld(session.machine.name)}</span>}
        {mine.map((press) => (
          <div key={press.key} className="text-ui-sm">
            <ActFate press={press} mac={session.machine.name} channel={signedTo(press)} alias={session.alias} />
          </div>
        ))}
        {said !== null && <span role="alert" className="text-ui-sm text-danger">{FLEET.notSent(said)}</span>}
        {choosing && thread !== null && (
          <div data-fleet-choose="" className="flex flex-col gap-1.5 pt-1">
            {fleet.channels.filter((c) => !session.channels.includes(c.id)).map((c) => (
              <button key={c.id} type="button" className={`${TEXT_BUTTON} justify-start`} onClick={() => void act({ act: 'add', channel: c.id, thread, session: session.session })}>
                {`Add to ${c.name}`}
              </button>
            ))}
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void act({ act: 'create', name: name.trim(), thread, session: session.session });
              }}
            >
              <input aria-label={FLEET.newChannel} placeholder={FLEET.newChannel} value={name} onChange={(event) => setName(event.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-bg px-2 text-fg outline-accent focus-visible:outline-2 pointer-coarse:h-11" />
              <button type="submit" disabled={name.trim() === ''} className={BUTTON}>
                Start
              </button>
            </form>
          </div>
        )}
      </div>
      {offered && takes && !(channel !== null && session.channels.includes(channel.id)) && (
        <button
          type="button"
          className={BUTTON}
          onClick={() => (channel === null ? setChoosing(!choosing) : void act({ act: 'add', channel: channel.id, thread, session: session.session }))}
        >
          {FLEET.addShort}
        </button>
      )}
    </li>
  );
}
