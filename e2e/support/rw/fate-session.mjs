// A terminal session as sminos sees one (RW10 G7's proof): the engine's record of a running process, an inbox, and a
// transcript its messages enter as the engine writes them. It is this process, so ending it ends the session.
//   node fate-session.mjs <config dir> <cwd> <session> <name> <state dir>
// While <state dir>/<session>.hold exists what it was given waits unread, as in a session at work.
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import process from 'node:process';
import { setInterval } from 'node:timers';

const [config, cwd, session, name, state] = process.argv.slice(2);
const transcript = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`);
const socket = join(state, `${session.slice(0, 8)}.${process.pid}.sock`);
const record = join(config, 'sessions', `${process.pid}.json`);
const given = [];
const row = (fields) => appendFileSync(transcript, JSON.stringify({ uuid: randomUUID(), sessionId: session, cwd, timestamp: new Date().toISOString(), ...fields }) + '\n');

mkdirSync(join(transcript, '..'), { recursive: true });
mkdirSync(join(config, 'sessions'), { recursive: true });
if (!existsSync(transcript)) {
  row({ type: 'user', permissionMode: 'auto', message: { role: 'user', content: 'hello' } });
  row({ type: 'assistant', message: { role: 'assistant', type: 'message', id: `msg_${randomUUID()}`, model: 'stand-in', content: [{ type: 'text', text: 'hello' }], stop_reason: 'end_turn' } });
}

createServer((connection) => {
  let text = '';
  connection.setEncoding('utf8');
  connection.on('data', (chunk) => { text += chunk; });
  connection.on('error', () => {});
  connection.on('end', () => {
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const frame = JSON.parse(line);
      if (frame.session_id !== undefined && frame.session_id !== session) continue;
      appendFileSync(join(state, `${session}.given`), line + '\n');
      given.push(frame.message.content);
    }
  });
}).listen(socket, () => {
  writeFileSync(`${record}.tmp`, JSON.stringify({ pid: process.pid, sessionId: session, cwd, kind: 'interactive', name, nameSource: 'user', status: 'idle', messagingSocketPath: socket, startedAt: Date.now() }));
  renameSync(`${record}.tmp`, record);
  process.stdout.write('up\n');
});

setInterval(() => {
  if (existsSync(join(state, `${session}.hold`))) return;
  for (const content of given.splice(0)) row({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'envelope', origin: { kind: 'peer', body: content.split('\n').slice(1, -1).join('\n') } } });
}, 100);

const end = () => { for (const path of [record, socket]) rmSync(path, { force: true }); process.exit(0); };
process.on('SIGTERM', end);
process.on('disconnect', end);
