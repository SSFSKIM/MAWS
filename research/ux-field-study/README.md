# MAWS · a workstation you can leave and return to

Independent UX assessment · 21 December 2026 · MAWS `ffa4f7e9c` and Claude Desktop Code `19.39161.4`

**Rebuild the visible workspace. Keep the capabilities.** MAWS often spends its most valuable space on the existence of things (five open tabs, five waiting sessions, ten more tools) and hides the information that lets me choose between them. Making all the controls bigger would make this worse. Give the current task room, summarize other work by what changed or what it needs, and make every interruption reversible.

## 한눈에 보는 결론

MAWS의 장점은 여러 프로젝트를 감독하다가 한 세션에서 코드까지 깊게 볼 수 있다는 점이다. 그런데 지금은 **더 깊이 들어갈수록 내가 어디서 일하는지 덜 보인다.** 실제로 파일을 열자 활성 탭의 제목이 네 글자 정도로 줄었다. 대기 중인 다섯 세션을 보러 가면, 정작 어떤 판단을 내려야 하는지는 작고 비슷한 표식 뒤에 가려졌다.

Claude Desktop에서 가져올 것은 로고나 색상이 아니라 **시선이 가는 순서**다. 처음에는 쓰는 곳, 작업 중에는 진행 중인 일과 멈출 방법, 끝나면 답과 바뀐 파일이 먼저 보여야 한다. MAWS는 여기에 한 가지를 더 잘해야 한다. 다른 세션에서 대기 중인 요청을 살피는 동안에도 원래 세션의 초안, 읽던 줄, 열어 둔 파일이 그대로 있어야 한다.

## 실제 앱에서 재생한 세 장면

아래 이미지는 **ux-renewal의 Electron 앱**(첫 대화와 대기 요청 `417b8366f`, 모델 메뉴와 파일 `7920cf2fc`)을 캡처한 것이다. [행동별 대조와 구현 범위](../../docs/doperpowers/specs/2026-12-21-workstation-ux-design.md)에서 제안과 이번 구현을 구분한다.

- [새 대화](draft.png) · [모델과 강도](options.png) — Harbour를 선택하고 한영 초안을 썼다. 모델 목록과 권한을 확인한 뒤에도 보내지 않았다.
- [답변과 파일](depth.png) — 기록된 대화의 질문 내역을 접었다 펴고, 언급된 README.md를 열었다. 파일 트리는 미리보기 오른쪽에 있다.
- [다른 세션의 요청](decision.png) — 승인을 기다리는 명령과 질문을 오가고 아무 결정도 하지 않은 채 초안의 커서로 돌아갔다.

[Replay instructions and assertions](../../e2e/ux-shots.rig.ts) · The before build is `b9a33444d`. The transcript comes from the first three turns of the scrubbed [sheet session](../../test/fixtures/sheet-live/session.jsonl). The two outstanding requests use separate recorded protocol journals. Projects, titles, auxiliary history, files, unread flags and the unsent draft are staged in a scratch profile. This is not an owner's workspace or a live engine run. Each build is captured at 1440×900 and 960×760 in both themes. The model menu is an extra shot on the branch.

### 파일에서 질문으로

[다섯 장면 넘겨 보기](references/index.html) · [초안](references/draft-lines.png) · [960px 다크 모드](references/review-narrow.png)

답을 읽다가 `store.ts`의 삭제 전 코드를 짚고, 지금 편집 중인 코드와 대조해 질문하는 상황이다. 다른 대화를 열거나 입력창을 옮기지 않는다.

1. 답변 아래 [파일 이름](references/changes.png)을 누른다. 해당 턴에서 파일이 여러 번 바뀌었다면 각 편집 기록을 그대로 볼 수 있다.
2. [변경 전 3행](references/review-line.png)의 말풍선을 누른다. 키보드로는 Tab으로 들어간 뒤 ↑↓로 행, ←→로 변경 전후를 고른다. 기존 줄 댓글은 +에 남아 있다.
3. 작업 파일을 열고 1–2행을 고른 뒤 위쪽 말풍선을 누른다. [초안의 참조](references/reference.png)를 열면 당시 경로와 인용문을 확인하거나 하나만 제외할 수 있다. 소스는 선택이 없으면 커서가 있는 줄을 인용한다. 긴 인용은 2,048 UTF-16 코드 단위에서 잘림을 표시한다.
4. Review로 돌아온 뒤에도 파일의 저장 전 편집과 초안은 그대로다. 원래 대화의 입력창에 안전하게 추가할 수 없으면 이유를 알리고 멈춘다. 다른 입력창으로 보내거나 나중에 자동으로 추가하지 않는다.

이 장면은 `7920cf2fc`의 [Mac 재생 테스트](../../e2e/ux-shots.rig.ts)로 캡처했다. 위 세 장면과 달리 [테스트용 합성 편집 기록](../../test/fixtures/transcript/edit-and-receipt.jsonl)을 격리된 프로젝트의 세션 파일로 바꿔 넣었다. 기록 안의 테스트 성공 문구도 예시이며 실제 명령은 실행하지 않는다. 같은 실행 명령에 `UX_REFERENCES=1`과 별도 빈 `UX_OUT`을 지정하면 된다.

### 설치본과 후보 빌드 비교

기존 앱을 덮어쓰거나 개인 프로필을 열지 않고 [업그레이드와 복귀](../../e2e/ux-upgrade.rig.ts)를 재현한다. 두 빌드가 같은 임시 프로필을 번갈아 읽는다. 기존 앱에서 연 탭 두 개와 입력한 초안을 후보 앱에서 복원하고, Overview가 덮은 초안에는 인용이 들어가지 않는지 확인한다. Overview를 닫고 인용을 추가한 뒤 기존 앱에서 인용만 지운다. 이 첫 검사는 앱과 임시 데몬을 모두 닫은 뒤 저장된 작업 공간을 확인한다.

두 번째 검사는 별도의 임시 프로필에서 권한 요청을 기다리는 테스트 엔진을 남겨 두고 앱만 교체한다. 후보 앱의 Overview에서 요청을 열어 본 뒤 승인하지 않고 기존 앱으로 돌아간다. 같은 프로세스에 같은 요청이 하나만 남고, 두 앱에서 답할 수 있어야 한다. 실제 세션이나 계정은 쓰지 않는다. 다른 버전의 통신 규약까지 다루는 검사는 별도 cross-build 검사다.

```sh
# From the built checkout on macOS; both variables are absolute paths to local MAWS.app bundles.
UX_BASE="$old" UX_CANDIDATE="$candidate" pnpm exec playwright test -c playwright.ux-upgrade.config.ts
# Replay the scenes on the candidate, not this checkout's renderer. Use a new directory for each capture.
UX_CANDIDATE="$candidate" UX_OUT="$pictures" pnpm exec playwright test -c playwright.ux.config.ts
UX_CANDIDATE="$candidate" UX_OUT="$references" UX_REFERENCES=1 pnpm exec playwright test -c playwright.ux.config.ts
```

### 아이콘과 이전 제안

[같은 장면에서 아이콘 교체 전후 비교](icons-compare.png) · [아이콘 32개 확대 보기](icons.png) · [두 관찰 메모와 #769의 16개 제안 판정](carry-forward.md)

승인은 방패, 질문은 말풍선, 내게 온 일은 체크리스트다. 사이드바에서 보던 표시를 탭, All tabs 메뉴, Overview에서도 알아볼 수 있게 했다. 작업 중인 세션은 끊긴 고리, 읽지 않은 유휴 세션은 꽉 찬 점이라 움직임을 꺼도 다르다. 전후 비교는 같은 위치의 앱 캡처를 두 배로 확대했다. 32개 모음은 앱의 SVG를 따로 렌더링했다. 실제 크기와 간격은 위 세 장면에서 볼 수 있다.

## 행동별로 다시 본 이전 관찰

| 사용자 행동 | 이전 관찰 | 이번에 직접 보니 | 이 브랜치의 선택 |
|---|---|---|---|
| 첫 메시지 쓰기 | 대화 중에는 입력창이 본문을 덜 가려야 한다. | 시작 화면까지 작아지니 포커스가 있어도 검색창처럼 보였다. | 처음에는 프로젝트가 보이는 큰 입력창, 대화 중에는 짧은 답장 영역. 권한과 모델은 둘 다 바로 보인다. |
| 모델 고르기 | 시작 전 목록과 실제 사용 가능한 모델이 다를 수 있다. | 모델 이름을 눌러도 강도가 먼저 나와, 현재 선택조차 확인하기 어려웠다. | 목록을 먼저 열고 강도는 아래에 둔다. 요청 중인 모델을 확정된 것처럼 보이지 않는다. 이 작업으로 공급자 목록이나 권한 기본값을 바꾸지는 않았다. |
| 다른 세션 찾기 | 프로젝트별 목록과 여러 탭은 함께 필요하다. | 검색해도 무관한 대기 항목들 밑으로 결과가 밀렸다. | 검색할 때는 결과부터, 평소에는 해야 할 일부터 보여 준다. 프로젝트 그룹, 탭 고정과 분할은 남겼다. |
| 긴 답 읽기 | 도구 실행 요약을 작게 드러내고, 접고 펼 때 흐름을 잃지 않아야 한다. | 답과 실행 기록, 보조 조작이 비슷한 무게로 보였다. | 본문과 실행 요약의 크기와 간격을 구분하고 펼침 표시를 남겼다. 원래 기록 순서와 보고 모드는 유지한다. |
| 답변 옆에서 확인하기 | 파일 트리는 우측, 미리보기와 소스 전환·복사는 그대로. | 파일을 여니 정작 활성 대화명이 잘렸다. | 답변과 미리보기를 맞대고 트리는 오른쪽으로 옮겼다. 폭이 부족하면 상단을 공유한다. 변경이 있는 턴은 그 턴의 검토 화면으로 연결한다. |
| 요청을 훑고 돌아오기 | 입력을 기다리는 일과 실행 중인 일을 나눠 보고 싶다. | 같은 모양의 상태 표시와 높이가 제각각인 카드 때문에 다음 판단을 찾기 어려웠다. | 요청 이유가 보이는 목록과 선택한 상세 하나를 둔다. 미확인 결과도 별도로 볼 수 있다. 목록 이동은 응답이 아니며, 새 요청은 직전 요청의 키 입력을 물려받지 않는다. 미루기와 보관 정책은 별개다. |

## A working cut, not a second implementation

[Open the interaction study](index.html) in a modern desktop browser. No build, account, model or data needed. To reproduce the tested route, serve **just this directory** with `python3 -I -m http.server 49567 --bind localhost` and visit `http://localhost:49567/`. This interactive illustration uses example data. The screenshots in this document show the implemented branch, not the illustration. The original concept pictures remain in commit `fa381dfb3`.

1. Click **Review 2 files**, type a mixed-language reply and move the caret left. Leave the change pane open.
2. Click **Overview**. Compare the five requests with ↓ and ↑. See what the second would permit and where; the fifth is offline. Nothing executes. Switch to Working, then **Return**. Check the caret and split. Reopen Overview: it remembers the filter.
3. Use **Search** for “Korean” or a name that doesn't exist. Compare the position of the result and the keyboard target. Try **New session**, the theme switch, + and the model menu. Change effort, then return to **Restore reading position**.

This deliberately models one thread, one draft, a sample patch, local title search and a cross-project preview. Other rows open previews, not engines. The location is illustrative and fixed, and choices are examples, not a model support matrix. It omits the wide tab strip, live changes, actual approvals, attachments, and most tools. It tests composition and the cost of a detour, not feature parity or throughput.

![Replay: reading the answer with the file open](depth.png)

## Where the current experience breaks

| Moment | What actually happened | Redesign decision |
|---|---|---|
| Start | The empty MAWS editor got keyboard focus. Apart from the caret it looked like an empty search capsule. The heading was present for assistive tech only. Code had a task prompt, a much taller writing area, and a clear row of choices. | Give a draft visual weight, visible purpose and a stable location. No marketing greeting. Don't add a home page between intent and typing. |
| Find | A query with no matches in MAWS left destinations and five unrelated waiting entries between it and “No projects match.” Code opened a focused search with categories, recent results, selected action and key hints. | One result surface. Keep instant local narrowing; put results, scope and recovery next to the input. Don't force a mode change just to find text. |
| Choose | In the live MAWS view five “Needs you” marks looked alike. Accessible names distinguished questions from tasks. Tasks had its own count; Overview had another. | Say what needs doing before the session name. Count requests explicitly; never imply task count, blocked sessions and unread sessions are interchangeable. |
| Compare | One short task sat next to a tall question. Most of the task’s tile was empty and the fifth wait was below the fold. The dialog’s visible header was nearly all blank. | One compact list and one full detail. Long prompts consume their own space, not their neighbors’. Keep direct replies and the broader live overview. |
| Interrupt | Closing an untouched draft inserted between A and B took me to B. I had to select A again. | Track the opener of an untouched detour. Keep ordinary neighbor-close for intentional tab work. Back and reopen-closed are different promises. |
| Read and inspect | Opening Files kept the answer and keyboard handoff, but five tab names shrank to fragments. Session cards disappeared; tool tabs and a second set of layout controls appeared. | Spend scarce width on identity first. Retain named overflow, stable current title and keyboard shortcuts. Name the one action that hides the entire side area. |
| Predict a send | The model label opened Effort first. The observed provider was still “setting…”; finding the selected model required another view. Two similar rings denoted different scopes; a context reading was a week old. | Open on the current model. Keep effort beside it. Separate requested from confirmed. Say “Context · last week” at rest; account usage belongs to the account. |

**What Claude does not solve for us.** The reference itself showed duplicate session names, several “(no content)” entries, a disconnected history made largely of empty bubbles and import/promotional notices around the new draft. Its calm sidebar can under-explain live work. Its + menu hid permission mode in the observed state. Keep MAWS’s visible authority, cross-machine distinctions, strong quick actions and honest transcript. Don't trade those away for fewer pixels.

## The proposed product

### 1. Two ways to work, one place to return to

The left rail answers **where**. A quiet ground separates it from the page even when neither has focus. New session, Search and Overview stay in reach. Under Overview, show the first one or two **requests** as brief verbs or genuine questions, then “3 more requests”. Don't repeat five truncated session names here and again in the project tree. When none wait the preview disappears; Overview does not. Keep pinned projects and grouping; offer recent **visits**, not just agent activity. Put Manage projects with grouping, Customize with settings, and keep pinnable shortcuts to Tasks and Artifacts. Do not make the command palette the only door.

The center answers **what I'm working on**. Preserve tabs, pinning, keyboard and split. At ample width name the open tabs; at pressure drop incidental metadata first, move inactive names into a searchable open-tabs list with a count, then let the rail recede temporarily. Keep the active title plus the shortest distinguishing project, parent or machine. Don't overwrite remembered widths. The study shows the compact title treatment. A destination change may replace a view; it should not erase the visit. Keep Back for visits and Reopen for explicit closes. Keep the protection for dirty files, unsent starts and launches.

**Overview** is an all-project workspace that can stay open, not just a pop-up for approvals. It spans the available window, not the shrinking chat pane. The normal entry resumes its filter and position. The attention shortcut starts a pass over requests. The same details support a short peek without taking over the underlying session. Include Working, Unread results, idle/live work, failures and held receipts even on a day with zero waits. Show the last meaningful action, outcome or reason for delay. Support opening the relevant evidence and coming back to the same request. Never show a “finished” result just because a tool stopped.

![Replay: one request selected above a retained workspace](decision.png)

For the pass, snapshot **request identities**, including several in one session. Respect actionability and wait age, distinguish unavailable hosts, and show arrivals separately until the next pass. “2 of 5” means position, not two resolved. Moving past leaves a request open. A remote resolution replaces the detail with a receipt, not another live button under the pointer. A failed reply keeps its text. Row activation inspects; a separate deliberate action answers. No default approval. Esc first dismisses the innermost transient surface and never decides on the way out. Do not count merely covered text as read. **Return to [title]** restores the actual split, reading anchor and editor selection; closing the review must not unwind five visits. If the source disappeared, say why and offer its nearest surviving location.

### 2. A recognizable writing surface, from first intent to last correction

Let the first line read **Start in Atlas**, or **Choose where to work** when there is no target. Allow drafting in either state. Missing target? The primary action selects a folder; it doesn't send. Show a short recent list with host names when needed. Once selected, keep project, working copy and machine on the same edge before and after first send. A remote or changed target must stay legible even when the rest collapses. Preserve isolation and trust choices. A decision that will also release a waiting message says so.

Put attachments, add, voice and submit inside one soft rectangle. Separate **Attach files** (message content) from **Grant folder access** (scope) and **Insert command**. Use icons, leading verbs and the actual configured key equivalents. Keep permission mode visible. The model menu starts on the current selection with effort in the same view. Place the provider or distinguishing alias where it resolves ambiguity; expose full identifiers on demand. Show “Requested X · still using Y” only if Y is known; unknown never masquerades as the active selection. Separate capacity, cost and account quota by name, scope and freshness.

![Replay: new draft with model and effort controls](options.png)

| Situation | Promise at the point of action |
|---|---|
| Ready | Send to this target. Enter/IME rules and alternate keyboard routes agree with the label. |
| Busy, including while typing | Keep Stop independently reachable. Name the actual option, e.g. “Next step” or “After this turn”, not the same arrow for both. |
| Messages queued | Show order, timing, take-back and held state. Promotion is explicit: “Send 3 now” if it affects three. Esc must not release work. |
| Decision pending | State the effect, machine and scope, with inspectable evidence. Deny and Allow once stay visible when applicable; longer grants name duration and saved rule before commitment. A shortcut never silently widens. |
| Not sent / not saved | Preserve the draft, label the problem locally and keep recovery available. A toast may announce it; the toast is not the only route back. |
| Delivery unknown | “Check conversation” before offering a duplicate-risk resend. Do not collapse this into a rejection. |

Changing Esc, grant shortcuts, navigation history or badge units is a **behavior change**, not an incidental CSS adjustment. Preserve visibility/arming guards, capability checks, queue semantics and existing engine boundaries. Reconcile shortcut changes with the charter and keymap before rollout.

### 3. Read a result; open its evidence

Keep the human’s words, decisive changes, files produced, permissions, explicit failures, omissions and live children in chronological order. Routine calls collapse into one subject-led disclosure: “Read 3 files, edited 2, ran tests”. Put the result and what remains unverified in normal prose; do not invent summaries or promote a test invocation to a passing verdict. A turn with a denied step and no final answer should still be intelligible. Keep full transcript, copy, fork, find and exact history reachable. Name the active report/full-history mode with the thread, not in an extra bar that looks like a second input.

When work is running, use one steady activity line: “Checking imports · 23s”, “Waiting for the terminal”, “Reconnecting to Build Mac”. Lead with the action, not the stopwatch. When reading above the tail, never drag the reader down: retain a down arrow with “New answer” or “Needs input”, and a boundary at the first unseen turn. After edits, **Review 2 files +6 −2** goes from this answer to this comparison. Keep restore away from routine inspection. No empty footer when nothing changed.

### 4. Make the tools belong to the work

In Code, opening an empty side area taught its vocabulary with five named tools and shortcuts. MAWS is faster when the right icon is known. Combine these strengths: keep contextual direct actions, pin frequent ones, add a named **Session tools** launcher grouped by intent. Replace “Side”, “Sheet” and “More surfaces” with names that state what opens. App-wide Tasks and Artifacts are collections; a session tool opens **this session's** items. The names should say which.

- **Changes and files.** One comparison row (scope, paths, totals, navigation), then code. Retain staged, turn and other scopes, comments, stale notices and explicit restore. Keep dirty marks and distinct file names in overflow. A narrow tree needs a visible way back to its file. Expanding should preserve location in other sessions without making more writable copies.
- **Panels.** Selecting a tool reveals or focuses it. Separate Hide workspace, Close tab and End process. Avoid nested rounded panels around adjacent tools; a hairline is enough. Preserve split, float, expand/restore and global pins. A hidden tab being alive is a strength if the interface explains it.
- **Terminal and browser.** Show who owns the terminal and where a selection will go *before* attaching, especially for two sessions in one checkout. Preserve busy-close, reconnect and forwarded-host labels. A browser surface must not paint through a decision or intercept its keys. Real native views need a separate test; CSS z-index doesn't prove this.
- **Tasks, questions, artifacts.** Preserve in-place answers and receipts, multi-machine identity, take-back and linked evidence. A task should lead with the requested act, not a raw markdown fragment of the last message. A library search names its host, filters and coverage. Keep direct entry from a result to the artifact and back. Distinguish a saved artifact, a linked file and a temporary preview.
- **Settings and extensions.** Keep search-to-control. Give the selected section the page rather than showing Appearance, Notifications and a keyboard table at once. Separate results from contents. Say what affects this Mac, a project, or a live session. Installed and Loaded are different facts. Carry the initiating session through Browse; if it's unavailable, ask for a target rather than silently choosing another.
- **Notifications.** Group bursts by outcome, separate blocked from finished, retract resolved notices and preserve deep links. A completion behind an interruption still needs a return path. Never make a vanishing notification the only copy of a problem.

## Visual system to try, not pixel law

The strongest aesthetic change is **the distribution of space**. The rail may be dense because its rows align; the writing well should be generous because it is the center of action. Routine evidence should recede because it is grouped, not because it is faint. A palette-only refresh is the weakest option: MAWS already has warm paper, clay and a comfortable prose pitch.

| Role | Starting treatment | What to reject |
|---|---|---|
| Page | Light first, warm near-white; darker quiet rail, flat page, one lifted writing object. Dark uses distinct grounds and restrained edges. | Same dark ground everywhere with borders needed to see every region; stacked shadows around permanent controls. |
| Reading | 15/23 system sans, 13/20 mono, roughly 700–736 px shared text and composer column, 24–32 px between speakers, 12–16 px inside a thought. A display face only for a short start heading if it works in that language. | Tinting every tool row, oversized avatars or a serif fallback that makes mixed Korean/English look like two unrelated headlines. |
| Navigation | Try 260–284 px where space allows, 34 px standard rows, second line only when needed, 14/20 labels, 13/18 secondary, 12/16 counts. Sentence case. | Uniform expansion. Compare how many **distinguishable** sessions fit, not simply how many rows fit. |
| Shape | 6–8 px row corners, 10–12 small grouped controls, 14–17 writing surface and overlays. Circles for single actions. Small focus lift, stronger layer shadow. | A 44 px high pill with 22 px corners for a document editor. Full rounds for every button. |
| Icons | Fit optical sizes to purpose: 14 detail, 16–18 tool, 18–20 navigation inside 24/28/32+ targets. Tune path weight by size. One fixed state column; readable arc, check, distinct question/task/permission forms; unread independent of running. | Shrinking one path everywhere, font-dependent fork marks, a moving title on hover, or status understandable only from pulse/color. |
| Color | Separate text, icon, fill, selected, focus and disabled tokens. Clay for deliberate emphasis, ink for ordinary actions. Aim for 4.5:1 normal text and 3:1 functional marks/focus on actual grounds. | Using the same orange for small links and large fills. Offline is information, not disabled decoration. |

**Motion has a job.** A held button changes surface immediately, releases in ~80–110 ms. A menu emerges from its anchor in ~120–160 ms; a panel opens in ~180–240 ms with its destination evident. Keep the text anchored through reflow; avoid animating expensive editor layout every frame. Interrupt and reverse without restarting. Preserve the identity of a sent draft in the queue and a resolved decision in its receipt. Animate only genuine arrivals near the tail, not every token, backfill or virtualized remount. Never reorder under a pointer. Under reduced motion use instant state changes, static status shapes and text. These are candidates for video comparison, not measured latency claims.

## What I would build first

**One end-to-end interruption, not a component catalog.** A theme pass alone would leave the navigation traps; replacing the renderer would risk its strongest state machinery. Replace the visible composition around those stores and verify with the same real replay before spreading the treatment. The invariant is that an interruption is cheap to inspect and expensive to misdirect.

1. **Set the baseline and address consequence first.** Reproduce the queue, approval, read-state and wrong-recipient cases in [the evidence and test notes](evidence.md). Separate action contracts from the visual migration; resolve changes to binding behavior explicitly. Capture matched light/dark frames and clips at normal scale from the same seeded replay. No live approvals as test data.
2. **Renew one populated workspace vertically.** Tokens and control recipes, named navigation, start and follow-up composer, active title under compression, answer → diff, one Overview pass and exact return. Keep mount, focus, draft and panel ownership stable. If this feels like today's screen in a warmer palette, redo the hierarchy before migrating more surfaces.
3. **Scale to daily supervision.** Multi-request sessions, sheets, tasks, receipts, working/unread, remote coverage, search-to-turn, notifications, pane history and independent session locations. Exercise races and missed replies, not just the ideal route.
4. **Finish the whole product.** Apply the same scope, feedback and layout rules to files, terminal, browser, artifacts, settings, onboarding and extensions. Include accessibility, reduced motion, localization, error and recovery states before deleting superseded views.

The original assessment and proposal (through `fa381dfb3`) were written independently of the older renewal work and observation files. The action comparison and replay images above were added during implementation. The [branch spec](../../docs/doperpowers/specs/2026-12-21-workstation-ux-design.md), not every idea in the original proposal, defines this cut.
