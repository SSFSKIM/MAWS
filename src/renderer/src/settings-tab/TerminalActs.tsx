// The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Commands"): Settings › Sessions,
// whether the person's own terminal sessions answer /complete and /snooze. Off until they turn it on. What the switch
// copies, and where to, stands at rest, since it is the one thing MAWS puts in their Claude Code. The spine reads the
// folder each time; one that predates the setting answers an error, and no row is drawn.
import { useEffect, useState } from 'react';
import type { TerminalMod } from '@shared/ipc/schema/triage';
import { ipc } from '../ipc/client';
import { toast } from '../stores/notices';
import { TERMINAL_ACTS } from './copy';
import { Setting, Switch } from './parts';

export function TerminalActs() {
  const [mod, setMod] = useState<TerminalMod | null>(null);
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    let live = true;
    void ipc.invoke('triage.terminalMod', undefined, { machine: ipc.localMachine }).then((answer) => live && answer.ok && setMod(answer.value));
    return () => {
      live = false;
    };
  }, []);
  if (mod === null) return null;
  const write = async (on: boolean) => {
    setWriting(true);
    const answer = await ipc.invoke('triage.setTerminalMod', { on }, { machine: ipc.localMachine });
    setWriting(false);
    if (answer.ok) setMod(answer.value);
    else toast({ level: 'warning', text: TERMINAL_ACTS.failed(answer.error.message), actions: [], dismissible: true });
  };
  return (
    <Setting row="sessions.terminalActs" state={mod.state} values={{ folder: mod.folder }}>
      <Switch checked={mod.state === 'on'} label={TERMINAL_ACTS.label} disabled={writing || mod.state === 'taken' || mod.state === 'missing'} onChange={(on) => void write(on)} />
    </Setting>
  );
}
