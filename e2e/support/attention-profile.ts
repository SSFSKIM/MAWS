// Invented work to try the attention sidebar and the Projects page on
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md): sessions over several projects, written as the
// engine's own files into a scratch engine config home, so what the lists show comes from transcripts, from the registry
// of live terminals and from a terminal's hand-over files, never from a seeded answer. Two sets: `mockup`, the approved
// picture's, and `dense`, about forty sessions over eight projects with long and Korean titles.
//
//   const profile = seedAttentionProfile({ home, config, set: 'dense' });   // in launchMaws's `prepare`
//   await addProjects(page, profile);                                       // once the app is up
//   profile.stop();                                                         // ends the stand-ins for terminals
//
// `home` is the launch's HOME, so the cards read `~/code/…`. It lies in a temporary folder, so a project nobody added is a
// scratch one there, which is what a `/…` project is for.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { invoke, value } from './c7-replay';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * How a session stands. `asks`: its terminal has a dialog open. `wrote`: a message through the to-human tool in a turn a
 * peer started. `answered`: the turn the person's prompt started ended, unread. `failed`: it ended in an error. `runs`:
 * its terminal is in a turn. `open`: answered, and the person was there after. `silent`: a peer's turn ended without a
 * word to the person. `script`: a program's.
 */
export type Standing = 'asks' | 'wrote' | 'answered' | 'failed' | 'runs' | 'open' | 'silent' | 'script';
export interface SeedSession {
  title: string;
  project: string; // a folder under `~/code`; '' for a chat with no project; `/…` for a folder nobody added
  standing: Standing;
  ago: number; // since its last row
  says?: string; // its last words, or what its dialog asks for
  act?: { act: 'complete' | 'snooze'; until?: number }; // done in its terminal after that
}

const s = (project: string, title: string, standing: Standing, ago: number, says?: string, act?: SeedSession['act']): SeedSession => ({ project, title, standing, ago, ...(says !== undefined && { says }), ...(act && { act }) });
const snooze = (until?: number): SeedSession['act'] => ({ act: 'snooze', ...(until !== undefined && { until }) });
const done: SeedSession['act'] = { act: 'complete' };
function clockAt(days: number, hours: number): number {
  const day = new Date();
  day.setDate(day.getDate() + days);
  day.setHours(hours, 0, 0, 0);
  return day.getTime();
}

const MOCKUP: SeedSession[] = [
  s('orchard', 'new-layout', 'asks', 4 * MIN, 'permission prompt'),
  s('orchard', 'composer-markers', 'wrote', 22 * MIN, 'Ready to try in Staging 3. The markers wrap out of sight below 700px; tell me if you want them to scroll instead.'),
  s('harbour', 'deploy-check', 'asks', 58 * MIN, 'permission prompt'),
  s('harbour', 'api-review', 'answered', 96 * MIN, 'Review came back, 2 choices left:\n\n1. Keep the old route for one release.\n2. Drop it now, since nobody calls it.\n\nI would drop it.'),
  s('relay', 'release-notes', 'wrote', 2 * HOUR, 'The pull request is open. Approve it when you have read the first paragraph.'),
  s('studio', 'channel-setup', 'failed', 3 * HOUR),
  s('studio', 'slow-cache', 'answered', 5 * HOUR, 'Found the cause and fixed it: the cache key left out the locale.'),
  s('orchard', 'session-tasks', 'runs', 1 * MIN),
  s('harbour', 'chart-research', 'runs', 2 * MIN),
  s('harbour', 'map-tiles', 'runs', 1 * MIN),
  s('motion', 'nightly-run', 'runs', 9 * MIN),
  s('orchard', 'transcript-index', 'open', 7 * HOUR, 'Landed.'),
  s('journal', 'offline-bookmarks', 'open', 11 * HOUR, 'Export finished.'),
  s('studio', 'ci-handoff', 'silent', 20 * HOUR, 'Handover written.'),
  s('orchard', 'load-benchmark', 'answered', 9 * HOUR, 'Benchmark is ready.', snooze(clockAt(1, 0) - MIN)),
  s('harbour', 'hold-rollout', 'open', 14 * HOUR, 'Check again after the hold.', snooze(clockAt(1, 9))),
  s('relay', 'remote-devices', 'asks', 26 * HOUR, 'permission prompt', snooze(clockAt(4, 9))),
  s('orchard', 'list-animation', 'open', 4 * DAY, 'Driver at 5 anchors.'),
  s('motion', 'video-export', 'silent', 5 * DAY, 'Sent an update.'),
  s('studio', 'editor-plugin', 'open', 6 * DAY, 'Plugin builds.'),
  s('harbour', 'frame-comparison', 'answered', 8 * DAY, 'Six-frame comparison.'),
  s('orchard', 'file-to-draft', 'open', 1 * DAY, 'Merged.', done),
  s('harbour', 'queue-stall', 'open', 2 * DAY, 'Gateway healthy again.', done),
  s('relay', 'slim-dist', 'open', 2 * DAY, 'Opened the pull request.', done),
  s('studio', 'plugin-authoring', 'open', 2.5 * DAY, 'Guide written.', done),
  s('', 'Name ideas for the boat', 'answered', 3 * HOUR, 'Ten names, the first three are my favourites.'),
];

const DENSE: SeedSession[] = [
  s('harbour', '배포 승인 절차 다시 정리하고 롤백 기준까지 한 문서로 합치기', 'asks', 12 * MIN, 'permission prompt'),
  s('harbour', 'Investigate why the nightly ferry timetable import drops every departure after midnight', 'answered', 34 * MIN, 'The importer reads the date before the time zone. A one-line fix is ready; the test that shows it is in the same commit.'),
  s('harbour', '지도 타일 캐시 만료 시간 비교', 'wrote', 3 * HOUR, '세 가지 만료 시간을 비교했어요. 1시간이 가장 안정적이고, 10분은 요청이 여섯 배로 늘어납니다. 1시간으로 바꿀까요?'),
  s('harbour', 'queue-stall', 'runs', 4 * MIN),
  s('harbour', 'Gateway retries', 'open', 9 * HOUR, 'Retries back off now.'),
  s('harbour', 'Compare three chart libraries for the departures board, with screenshots at two widths', 'runs', 2 * MIN),
  s('harbour', 'Nightly digest', 'script', 3 * HOUR, 'Sent.'),
  s('orchard', 'new-layout', 'asks', 5 * MIN, 'permission prompt'),
  s('orchard', '사이드바에서 긴 제목이 두 줄로 넘어갈 때 아이콘 정렬이 어긋나는 문제', 'answered', 48 * MIN, '원인은 줄 높이였습니다. 고쳤고, 밝은 테마와 어두운 테마에서 확인했습니다.'),
  s('orchard', 'composer-markers', 'wrote', 82 * MIN, 'Ready to try.'),
  s('orchard', 'Refactor the transcript index so a rebind after /clear keeps its history row', 'runs', 6 * MIN),
  s('orchard', 'session-tasks', 'open', 5 * HOUR, 'Done.'),
  s('orchard', 'load-benchmark', 'answered', 9 * HOUR, 'Benchmark is ready.', snooze(clockAt(1, 0) - MIN)),
  s('orchard', '릴리스 노트 초안', 'open', 1 * DAY, '초안입니다.', done),
  s('relay', 'release-notes', 'answered', 2 * HOUR, 'Draft is up. Two entries need a decision about wording before I can call it finished.'),
  s('relay', '원격 기기에서 세션을 이어받을 때 권한 요청이 두 번 뜨는 현상 재현', 'failed', 2.4 * HOUR),
  s('relay', 'remote-devices', 'silent', 6 * HOUR, 'Noted.'),
  s('relay', 'Slim the packaged build', 'runs', 11 * MIN),
  s('relay', 'Trace a dropped event', 'open', 30 * HOUR, 'Found it.'),
  s('relay', 'Check queue limits', 'answered', 5 * DAY, 'They hold.'),
  s('studio', 'channel-setup', 'failed', 3 * HOUR),
  s('studio', 'slow-cache', 'answered', 5 * HOUR, 'Found the cause and fixed it.'),
  s('studio', '에디터 플러그인 문서', 'wrote', 7 * HOUR, '문서 초안이 준비됐어요.'),
  s('studio', 'ci-handoff', 'open', 20 * HOUR, 'Handover written.'),
  s('studio', 'plugin-authoring', 'open', 2 * DAY, 'Guide written.', done),
  s('studio', 'Old experiment with overlays', 'open', 9 * DAY, 'Parked.'),
  s('motion', 'nightly-run', 'runs', 9 * MIN),
  s('motion', '영상 내보내기 속도를 두 배로 올리기 위한 실험 정리와 다음 단계 제안', 'answered', 4 * HOUR, '두 배까지는 하드웨어 인코더만으로 충분합니다. 다음 단계는 색 보정 단계를 병렬로 돌리는 것입니다.'),
  s('motion', 'video-export', 'open', 26 * HOUR, 'Sent.', snooze()),
  s('motion', 'list-animation', 'silent', 4 * DAY, 'Noted.'),
  s('journal', 'offline-bookmarks', 'open', 11 * HOUR, 'Export finished.'),
  s('journal', '일기 검색을 초성으로도 할 수 있게', 'answered', 13 * HOUR, '초성 검색이 됩니다.'),
  s('journal', 'Import from the old app', 'open', 6 * DAY, 'Imported.'),
  s('canvas', 'Snap to grid while dragging several shapes that do not share an edge', 'open', 8 * HOUR, 'It snaps to the first one’s edge.'),
  s('canvas', 'undo-stack', 'open', 2 * DAY, 'Merged.', done),
  s('meter', 'Usage by model over the last thirty days, grouped by project', 'answered', 15 * HOUR, 'The table is in the thread.'),
  s('meter', 'csv-export', 'open', 3.5 * DAY, 'Exported.'),
  s('', 'Name ideas for the boat', 'answered', 3 * HOUR, 'Ten names, the first three are my favourites.'),
  s('', '주말 여행 짐 목록', 'open', 1.2 * DAY, '정리했습니다.'),
  s('/probe-7f', 'Try the parser on odd input', 'answered', 70 * MIN, 'It fails on a trailing comma.'),
  s('/orchard-review-copy', 'Review run', 'script', 40 * MIN, 'Looks fine.'),
];

export interface AttentionProfile {
  ids: ReadonlyMap<string, string>; // each session's engine id, by its title
  directories: string[]; // the projects the person added
  scratch: string[]; // folders nobody added
  vanish(folder: string): void; // a scratch folder's removal, once the app has seen it
  stop(): void;
}

type Row = Record<string, unknown>;

export function seedAttentionProfile({ home, config, set = 'mockup', sessions = set === 'mockup' ? MOCKUP : DENSE, now = Date.now() }: { home: string; config: string; set?: 'mockup' | 'dense'; sessions?: readonly SeedSession[]; now?: number }): AttentionProfile {
  const root = realpathSync(home);
  const ids = new Map<string, string>();
  const added = new Set<string>();
  const scratch = new Set<string>();
  const terminals: ChildProcess[] = [];
  mkdirSync(join(config, 'sessions'), { recursive: true });
  mkdirSync(join(config, 'maws', 'triage'), { recursive: true });
  let chats = 0;
  for (const session of sessions) {
    const { project, standing, act } = session;
    const cwd = project === '' ? join(root, 'MAWS', `2026-12-22-ab2${'cdefgh'[chats++]}`) : project.startsWith('/') ? join(root, 'scratch', project.slice(1)) : join(root, 'code', project);
    mkdirSync(cwd, { recursive: true });
    if (project.startsWith('/')) scratch.add(cwd);
    else if (project !== '') added.add(cwd);
    const id = randomUUID();
    ids.set(session.title, id);
    const last = now - session.ago;
    const folder = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${id}.jsonl`);
    writeFileSync(file, transcript(session, id, cwd, last).map((row) => `${JSON.stringify(row)}\n`).join(''));
    utimesSync(file, last / 1000, last / 1000);
    if (standing === 'asks' || standing === 'runs') {
      // The terminal the session is live in, as the engine registers one
      const terminal = spawn('/bin/sleep', ['7200'], { stdio: 'ignore' });
      terminals.push(terminal);
      writeFileSync(join(config, 'sessions', `${terminal.pid}.json`), JSON.stringify({
        pid: terminal.pid, sessionId: id, cwd, startedAt: last - HOUR, kind: 'interactive', entrypoint: 'cli', version: '2.1.337',
        status: standing === 'asks' ? 'waiting' : 'busy', statusUpdatedAt: last, ...(standing === 'asks' && { waitingFor: session.says }),
      }));
    }
    if (act) {
      const at = new Date(Math.min(now - MIN, last + MIN)).toISOString();
      const until = act.until === undefined ? null : new Date(act.until).toISOString();
      writeFileSync(join(config, 'maws', 'triage', `${randomUUID()}.json`), JSON.stringify({ v: 1, sessionId: id, act: act.act, until, at }));
    }
  }
  return {
    ids, directories: [...added], scratch: [...scratch],
    vanish: (folder) => rmSync(folder, { recursive: true, force: true }),
    stop: () => {
      for (const terminal of terminals) terminal.kill();
    },
  };
}

/** The projects as the person's own: what nobody added under the profile's temporary root is a scratch project. */
export async function addProjects(page: Page, profile: AttentionProfile): Promise<void> {
  for (const directory of profile.directories) value(await invoke(page, 'session.projects.add', { directory }));
}

// The rows in the shapes the engine writes (src/engine-host/fs/person-facts.test.ts holds the same ones)
function transcript({ title, standing, says = 'Done.' }: SeedSession, sessionId: string, cwd: string, last: number): Row[] {
  const rows: Row[] = [];
  let at = last - 10 * MIN;
  let parentUuid: string | null = null;
  const put = (fields: Row, time = (at += 20_000)) => {
    const uuid = randomUUID();
    rows.push({ parentUuid, uuid, isSidechain: false, sessionId, cwd, version: '2.1.337', entrypoint: standing === 'script' ? 'sdk-py' : 'cli', timestamp: new Date(time).toISOString(), ...fields });
    parentUuid = uuid;
  };
  const user = (content: unknown, more: Row = {}, time?: number) => put({ type: 'user', message: { role: 'user', content }, ...more }, time);
  const typed = (text: string) => user(text, standing === 'script' ? {} : { origin: { kind: 'human' } });
  const assistant = (content: Row[], stop_reason: string, more: Row = {}, time?: number) => put({ type: 'assistant', message: { id: `msg_${rows.length}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason }, ...more }, time);
  // A local command typed at the terminal: the person was there, and asked nothing
  const look = (time?: number) => {
    user('<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>', {}, time);
    user('<local-command-stdout>Kept the model.</local-command-stdout>', {}, time === undefined ? undefined : time + 1);
  };

  rows.push({ type: 'custom-title', customTitle: title, sessionId });
  typed('Take this one and tell me when it needs a decision.');
  if (standing === 'wrote' || standing === 'silent') {
    assistant([{ type: 'text', text: 'On it.' }], 'end_turn');
    look();
    user('<agent-message from="scout">Report ready.</agent-message>', { origin: { kind: 'peer', from: 'scout' }, isMeta: true });
  }
  if (standing === 'wrote') {
    const id = `toolu_${rows.length}`;
    assistant([{ type: 'tool_use', id, name: 'mcp__to-human__message', input: { text: says } }], 'tool_use', {}, last - 5_000);
    user([{ type: 'tool_result', tool_use_id: id, content: 'sent' }], {}, last);
  } else if (standing === 'failed') {
    assistant([{ type: 'text', text: 'API Error: 529 Overloaded' }], 'stop_sequence', { isApiErrorMessage: true, error: 'server_error' }, last);
  } else if (standing === 'asks' || standing === 'runs') {
    assistant([{ type: 'tool_use', id: `toolu_${rows.length}`, name: 'Bash', input: { command: 'make test', description: 'Run the unit tests' } }], 'tool_use', {}, last);
  } else assistant([{ type: 'text', text: says }], 'end_turn', {}, last);
  if (standing === 'open') look(last + 30_000);
  return rows;
}
