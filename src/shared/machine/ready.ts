// What stands between a machine that answers and a first chat there, and a first session in a terminal that can be
// controlled (RW11 H2, docs/doperpowers/specs/2026-12-30-rw11-hosts-design.md, "Adding ends when it answers"): the rows of
// the add sheet's last step, which a machine's page opens too. What is so comes from ./condition alone, and so do the press
// of a row and the line it types, so no place offers another for the same fault.
import type { MachineState } from '../ipc/schema/machines';
import type { Condition, Fault, FaultName, Press } from './condition';
import { headOf, isNow } from './page-words';
import type { PartSays } from './says';

export type ReadyStepId = 'claude' | 'sign-in' | 'sessions';
export interface ReadyStep {
  id: ReadyStepId;
  /** `later`: it needs another first. `unknown`: nobody said. */
  state: 'done' | 'do' | 'later' | 'unknown';
  title: string;
  words: string;
  /** `line`: what is run there for it. */
  press: { name: Press; label: string; line: string } | null;
}
export interface Ready {
  head: string;
  chat: Condition['does']['chat']['is'];
  steps: readonly ReadyStep[];
  /** What is in a chat's way, or isn't known, that no row says. */
  note: string | null;
  /** What can be used there while chats can't. */
  works: string | null;
}

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const sentence = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`);
const LABELS: Partial<Record<Press, string>> = { 'install-claude': 'Install…', 'sign-in-claude': 'Sign in…', 'install-sminos': 'Set up…' };
const SETS_UP: ReadonlySet<FaultName> = new Set(['claude-missing', 'claude-signed-out', 'sminos-missing', 'sminos-stopped', 'sminos-apart']);

/** The press of a fault that is mended in a terminal there, with its line. */
function pressOf(fault: Fault | undefined, label?: string): ReadyStep['press'] {
  const name = fault?.presses[0];
  const line = fault?.there?.line;
  return name === undefined || line == null ? null : { name, label: label ?? LABELS[name] ?? name, line };
}

function claudeSteps(claude: PartSays | undefined, of: (name: FaultName) => Fault | undefined, machine: string, stands: boolean): ReadyStep[] {
  const [missing, out] = [of('claude-missing'), of('claude-signed-out')];
  const version = claude?.version;
  if (missing !== undefined) {
    return [
      { id: 'claude', state: 'do', title: 'Install Claude Code', words: `It runs the chats, and isn’t on ${machine} yet.`, press: pressOf(missing) },
      { id: 'sign-in', state: 'later', title: 'Sign in to Claude Code', words: `On ${machine}, once it is installed.`, press: { name: 'sign-in-claude', label: LABELS['sign-in-claude']!, line: '' } },
    ];
  }
  if (out !== undefined) {
    return [
      { id: 'claude', state: 'done', title: 'Claude Code', words: version ?? 'installed', press: null },
      { id: 'sign-in', state: 'do', title: 'Sign in to Claude Code', words: 'With the account its chats are to run on. The link it gives opens on this Mac.', press: pressOf(out) },
    ];
  }
  if (claude?.is === 'ok' && stands) return [{ id: 'claude', state: 'done', title: 'Claude Code', words: `${version === undefined ? '' : `${version}, `}${claude.why === 'gateway' ? 'through the gateway' : 'signed in'}`, press: null }];
  return [{ id: 'claude', state: 'unknown', title: 'Claude Code', words: version === undefined ? 'Whether it is there isn’t known yet.' : `${version}. Whether it is signed in isn’t known yet.`, press: null }];
}

function sessionStep(sminos: PartSays | undefined, of: (name: FaultName) => Fault | undefined, claudeThere: boolean): ReadyStep {
  const id = 'sessions';
  const [missing, stopped, apart] = [of('sminos-missing'), of('sminos-stopped'), of('sminos-apart')];
  if (missing !== undefined) {
    return { id, state: claudeThere ? 'do' : 'later', title: 'Set up terminal sessions', words: `To answer and stop them from here. It ${claudeThere ? '' : 'needs Claude Code, and '}can wait.`, press: pressOf(missing) };
  }
  if (stopped !== undefined || apart !== undefined) return { id, state: 'do', title: 'Terminal sessions', words: `${sentence((stopped ?? apart)!.words)} It can wait.`, press: pressOf(stopped ?? apart, stopped !== undefined ? 'Start…' : 'Restart…') };
  if (sminos?.is === 'ok') return { id, state: 'done', title: 'Terminal sessions', words: `sminos${sminos.version === undefined ? '' : ` ${sminos.version}`}, connected`, press: null };
  return { id, state: 'unknown', title: 'Terminal sessions', words: 'Whether sminos is there isn’t known yet.', press: null };
}

/** `added`: the machine was added just now, which the first line says. Asked of a machine that answers. */
export function readyOf(entry: MachineState, condition: Condition, now: number, { added }: { added: boolean }): Ready {
  const { name: machine, said } = entry;
  const { does, faults, older } = condition;
  const parts = said?.heard?.facts === undefined ? undefined : condition.parts;
  const chat = isNow(entry, condition, 'chat'); // what a look found stands no more once the next one failed
  const of = (name: FaultName) => faults.find((fault) => fault.name === name);
  const version = parts?.maws?.version;
  const head =
    chat === 'yes' ? `You can work on ${machine}.`
    : added ? `Added. It answers this Mac${version === undefined ? '' : `, and MAWS ${version} runs there`}.`
    : `${machine} answers${version === undefined ? '' : `, and MAWS ${version} runs there`}.`;
  const bar = does.chat.is === 'no' && does.chat.why !== null && !SETS_UP.has(does.chat.why.name) ? does.chat.why : null;
  const none = faults.find((fault) => fault.name === 'no-right' && fault.blocks.includes('chat'));
  const note =
    older ? (headOf(entry, condition, now, { heard: null, hub: null }).more[0] ?? null)
    : bar !== null ? sentence((none ?? bar).words)
    : of('unchecked') !== undefined ? sentence(of('unchecked')!.words)
    : null;
  if (parts === undefined) return { head, chat, steps: [], note, works: null };
  const claude = claudeSteps(parts.claude, of, machine, said?.check !== 'failed');
  const working = [does.folder.is === 'yes' ? ['files', 'folders'] : [], does.terminal.is === 'yes' ? ['terminals'] : []].flat();
  return {
    head, chat, note,
    steps: [...claude, sessionStep(parts.sminos, of, of('claude-missing') === undefined)],
    works: chat === 'yes' || working.length === 0 ? null : `${capital(working.length === 1 ? working[0]! : `${working.slice(0, -1).join(', ')} and ${working.at(-1)!}`)} on ${machine} work already.`,
  };
}
