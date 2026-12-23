// /complete and /snooze [time] in a terminal session (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "Commands"). MAWS may not be running, so the mod only leaves each act as one file in the engine's configuration folder,
// which MAWS applies and removes; the session itself is not touched. What the engine does with the commands is measured in
// spikes/protocol-probe/findings-attention-triage-mod.txt.
// - `immediate`: they answer while a turn runs, which is when a person puts a session away.
// - `isTerminalOnly`: a headless engine neither lists nor runs them. MAWS runs its own sessions that way with the
//   person's plugins loaded, and there both names are the app's own commands.
// - `isTextDisplayOnly`: the answer is for the person, so the engine leaves it out of the next prompt's request (not one
//   given while a turn runs, which it sends with the command's name as it does any command's).
// A plain JavaScript module, so the app's own build and checks leave it as written.
/* global crypto -- one of the few web globals the engine gives a hooks module */
import { parseWhen, unreadableWhen } from './when.mjs';

export const register = (on) => {
  on('session.start', async ($, e, next) => {
    const result = await next(e);
    const commands = [
      { name: 'complete', description: 'Mark this session completed in MAWS' },
      { name: 'snooze', description: 'Snooze this session in MAWS, until a time or until you wake it', argumentHint: '[45m | 3h | 16:30 | tonight | tomorrow 9am | friday]' },
    ];
    for (const command of commands) {
      try {
        await $.command.register({ ...command, immediate: true, isTerminalOnly: true });
      } catch (error) {
        $.ui.log(`maws-triage: /${command.name} was not registered: ${String(error)}`, { to: 'debug' });
      }
    }
    return result;
  });

  // while a turn runs the engine holds the answer's row back until the turn ends, so it is said at once as well
  let inTurn = false;
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) inTurn = true;
    return next(e);
  });
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) inTurn = false;
    return next(e);
  });

  // one hook for both: with a second `command.run` hook in the module the engine leaves the typed time out of the transcript
  on('command.run', { command: ['complete', 'snooze'] }, async ($, e) => {
    const text = await run($, e.command, e.args);
    if (inTurn) $.ui.toast(text);
    return { text, isTextDisplayOnly: true };
  });
};

async function run($, command, args) {
  const now = Date.now();
  if (command === 'complete') {
    // words after it were meant for something else, so they are not dropped silently
    return args.trim() === '' ? handOver($, 'complete', null, now, 'Completed.') : '/complete takes nothing after it. Nothing changed.';
  }
  const when = parseWhen(args, now);
  if (!when.ok) return `${unreadableWhen(args)} Nothing changed.`;
  return handOver($, 'snooze', when.until, now, when.until === null ? 'Snoozed until you wake it.' : `Snoozed until ${inWords(when.until, now)}.`);
}

// One act, one file. It is written under another name and renamed, so MAWS never reads half of one.
async function handOver($, act, until, now, done) {
  try {
    const home = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${await $.env.get('HOME')}/.claude`;
    const file = `${home}/maws/triage/${crypto.randomUUID()}`;
    const sessionId = await $.session.id(); // asked at the run: /clear and /resume change it
    await $.fs.write(`${file}.tmp`, JSON.stringify({ v: 1, sessionId, act, until, at: new Date(now).toISOString() }));
    try {
      await $.fs.rename(`${file}.tmp`, `${file}.json`);
    } catch (error) {
      await $.fs.remove(`${file}.tmp`).catch(() => {});
      throw error;
    }
    return done;
  } catch (error) {
    return `MAWS could not be told, so nothing changed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// `today at 16:30`, `tomorrow at 9:00`, `Friday at 9:00`, `Friday 1 January at 9:00`: a bare weekday within the week alone
export function inWords(until, now) {
  const then = new Date(until);
  const from = new Date(now);
  const midnight = (day) => Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const ahead = (midnight(then) - midnight(from)) / 86_400_000;
  const clock = `${then.getHours()}:${String(then.getMinutes()).padStart(2, '0')}`;
  const weekday = DAYS[then.getDay()];
  const day = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : ahead < 7 ? weekday : `${weekday} ${then.getDate()} ${MONTHS[then.getMonth()]}${then.getFullYear() === from.getFullYear() ? '' : ` ${then.getFullYear()}`}`;
  return `${day} at ${clock}`;
}
