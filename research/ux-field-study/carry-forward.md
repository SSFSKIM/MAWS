# 새 디자인에서 다시 본 이전 제안

2026-12-21 · [#769의 12월 20일 결정과 제안 원문](https://github.com/SSFSKIM/MAWS/issues/769#issuecomment-7883079826) · 기준: `ux-renewal`의 첫 구현 `c239688fc`, 아이콘 교체 후 [파일에서 질문으로](README.md#파일에서-질문으로)까지 갱신. [실제 세션 재생](README.md#실제-앱에서-재생한-세-장면)과 소스 대조에 근거한 평가다. 제안 전부를 구현하거나 채택했다는 뜻은 아니다.

**답에서 파일로, 파일에서 질문으로 돌아오는 동선을 구현했다.** 아래의 ‘반영’은 이 브랜치에서 동작한다. 나머지는 권고 또는 보류다. 가장 큰 차이는 12번이다. 두 번째 입력창을 만들지 않고 기존 초안에 변경 전후와 작업 파일의 줄을 나란히 넣는다.

## #769 항목별 판정

| 번호 | 판정 | 현재 상태와 남은 일 |
|---|---|---|
| 1 탭 압축 | 대기 표시 반영 | 활성 제목을 우선하지만 대기 탭도 스크롤 밖으로 밀려난다. 이번 아이콘 작업으로 [All tabs](../../src/renderer/src/main/TabStrip.tsx)에 상태와 접근성 설명을 추가하고 제목으로 키보드 검색이 되게 했다. 이제 탭 줄에서 상태 표시가 절반 넘게 가려진 대기 탭의 수가 메뉴 버튼에 보인다. 요청 수가 아니라 탭 수다. 모든 대기 탭을 강제로 남겨 제목이 다시 잘리게 하지는 않는다. |
| 2 닫기 | 현재 방식 유지 | [다음 탭, 없으면 이전 탭](../../src/renderer/src/stores/layout-model.ts)을 보여 준다. 상태 아이콘을 닫기 버튼으로 바꾸면 상태를 보러 간 자리에 파괴적 동작이 생긴다. 지금처럼 닫기 자리를 따로 유지한다. |
| 3 요청에 답하기 | 부분 채택 | 질문은 이미 단계별이다. 같은 요청의 초안은 어디서나 이어 쓰되 대화 초안과 섞지 않는다. [요청 카드](../../src/renderer/src/request-card/RequestCard.tsx)의 키 범위 안에서는 Enter가 계획 실행으로 이어질 수 있다. 일반 입력창까지 합치기 전에 명시적인 승인 동작과 한 번에 하나의 응답 대상부터 보장해야 한다. 승인 범위 선택은 남긴다. |
| 4 응답 기록과 할 일 | 분리 | 질문·계획·시트에 결과 표시가 있지만 모든 결정이 영구 기록되는 건 아니다. 확인된 결정만 보강한다. [할 일](../../src/renderer/src/tools/agents/checklist/TaskChecklist.tsx)은 실제 작업 이벤트로 채우고 승인된 글을 임의로 해석하지 않는다. |
| 5 사고 과정 접기 | 제한 적용 | [여러 호출은 이미 묶인다](../../src/renderer/src/transcript/model/groups.ts). 연결이 분명한 단일 호출 직전의 완료된 사고 과정만 같이 접는 게 유용하다. 실행 중인 상태, 오류, 질문을 넘어 합치지 않는다. |
| 6 편집 표시 | 반영 | [편집 상세](../../src/renderer/src/transcript/view/cells/EditDetail.tsx)의 같은 종류의 변경이 이어지면 세로선 한 개로 보이게 했다. Review에서는 줄 번호에 두 번 적용되던 흐림을 제거했다. 줄 번호와 +/-는 색을 못 보거나 특정 줄을 검토할 때도 필요하다. |
| 7 실행 명령 | 대부분 충족 | [출력은 펼칠 때만 보인다](../../src/renderer/src/transcript/view/cells/CellLine.tsx). [펼친 결과](../../src/renderer/src/transcript/view/cells/ShellDetail.tsx)는 완료 시간을 보여 준다. 접힌 행에는 오래 실행 중인 명령에 한해 경과 시간 표시를 검토하되 승인 대기 시간을 실행 시간으로 오인하게 해서는 안 된다. |
| 8 하위 에이전트 | 대부분 충족 | [활동 미리보기와 상세 열기](../../src/renderer/src/transcript/view/rows/Subagent.tsx)가 있다. 여럿 중 하나만 실패하거나 입력이 필요할 때 그 예외가 가려지지 않는지가 남은 기준이다. |
| 9 모델 숨기기 | 비추천 | [첫 전송 전 선택 모델](options.png)을 마우스를 올려야만 알 수 있게 만들면 이전의 혼동이 돌아온다. 상태와 선택은 상시 노출하고 긴 설명을 줄인다. |
| 10 80% 미만 컨텍스트 숨기기 | 비추천 | [실제 자동 압축 기준과 측정 시점](../../src/renderer/src/composer/frame/ContextRing.tsx)이 고정 임계값보다 유용하다. 직접 열 수 있는 작은 표시는 유지한다. |
| 11 Overview | 목적 달성 | [필터와 상세 하나](decision.png)로 동시에 여러 요청에 답할 위험을 줄였다. 프로젝트와 기기, Needs you를 제거하면 실행 대상 구분을 잃는다. |
| 12 파일·변경·대화 | **동선 반영** | [뷰어의 줄 댓글](../../src/renderer/src/tools/code/viewer/CodeView.tsx#L75)과 [변경 검토의 줄 댓글](../../src/renderer/src/tools/code/review/LineComments.tsx#L99)은 이미 있다. 검토에서는 비교 대상과 좌우까지 구분한다. 두 보기 사이를 오가며 원래 초안에 변경 전·후 한 줄이나 소스 범위를 붙일 수 있다. 비교와 편집을 한 뷰로 합치거나 별도 입력창·변경 위치 막대를 추가하지 않았다. |
| 13 Artifacts·Customize | 부분 채택 | 라이브러리는 이미 검색과 종류 선택을 결합한다. [커넥터](../../src/renderer/src/customize/connectors/ConnectorsSection.tsx)는 설정과 실행 중 연결을 같은 항목에서 구분하면 좋다. 모든 편집기와 탐색을 단일 + 메뉴에 가두지 않는다. |
| 14 팝오버 | 유효 | 외곽·여백·열고 닫는 움직임·동작 줄이기를 공유한다. 포커스가 돌아갈 곳과 Esc의 역할은 요청·모델·컨텍스트별로 유지한다. |
| 15 모드 변경 적용 시점 | 반영 | [내장 모드](../../src/renderer/src/widgets/plugins/BuiltInMods.tsx#L120)의 세션별 행을 접어도 ‘다음 시작’과 ‘다음 압축’을 구분해 표시한다. |
| 16 코드 색상 | 대부분 충족 | [대화](../../src/renderer/src/transcript/view/markdown/plugins.ts)와 [뷰어](../../src/renderer/src/tools/code/viewer/code-theme.ts)의 팔레트는 비슷하지만 정의가 나뉘어 있다. 다음 테마 변경 때 같은 코드 표본으로 대조한다. 이전 색 지정은 되살리지 않는다. |

[재개 알림 뒤 세션명 변경 #821](https://github.com/SSFSKIM/MAWS/issues/821)은 코드상 가능하지만 이번에 재현한 현상은 아니다. [제목 선택](../../src/services/index/sessions.ts#L271)은 직접 지은 제목을 우선하지만, 없으면 최근 AI 제목을 쓴다. 깨우기 메시지와 정상적인 자동 제목 갱신을 구분할 근거부터 확인한다. [그룹과 접힌 사이드바 #596](https://github.com/SSFSKIM/MAWS/issues/596)은 취향 결정이 남았다. 프로젝트 하나만 강제로 열기보다 여러 프로젝트를 묶어 다시 여는 작업 세트와 ‘다른 프로젝트 접기’를 먼저 비교한다.

기존에 별도 보류된 항목 중에는 Review/Changes 용어 통일, 긴 조직 구성원 행의 구분, 모달 배경 토큰이 여전히 유효하다. 예전 링크 대비 수치는 현재 기본 배경에 해당하지 않는다(현재 강조색 대비: 라이트 5.68:1, 다크 7.42:1, 다른 배경까지 검증한 값은 아님). 이전 서체·유리 효과·로고·동작 곡선은 채택하지 않는다. 전송과 정지 자리는 하나, 행의 경과 시간과 Needs you, 설정 대화상자, 제목 표시줄의 계정 사용량은 유지한다.

## 별도로 확인한 두 관찰 메모

원본은 `UX Enhancements.md`와 `obs 4.md`다. 메모의 캡처는 당시 관찰로 보고, 현재 구현과 재생 결과를 따로 확인했다.

- **모델.** [초기 목록 요청](../../src/renderer/src/sessions/useSetupIntent.ts#L227)은 메뉴를 열면 다시 읽지만 `refresh: false`다. [호스트의 캐시](../../src/engine-host/models-cache.ts#L255)에는 다른 버전의 최근 목록과 내장 목록으로 대체하는 경로가 있다. [내장 Sonnet 행](../../src/shared/sessions/models.ts#L35)은 표시명과 실제 ID의 세부 버전도 다르다. [메뉴](../../src/renderer/src/widgets/ModelSelector.tsx#L587)에서 Default와 경로 버튼이 사라진 것과 별개로, 시작 전 목록이 실제 세션과 같다는 보장은 없다. 이제 메뉴에 내장 목록인지, 마지막으로 확인한 목록인지와 알 수 있는 경우 그 시점을 표시한다. 메뉴에서 내장 Sonnet 표시명을 실제 ID에 맞췄지만, 공급자가 반환한 과거 목록까지 바꾸지는 않는다. 경로·버전의 정확한 일치 여부는 현재 응답만으로 알 수 없다.
- **파일과 결과물.** 오른쪽 트리, 접기, 지원되는 형식의 미리보기·소스 전환은 있다. 경로 복사는 내용 복사와 다르다. 이제 다 읽은 텍스트 파일은 저장 전 편집까지 포함해 내용을 복사할 수 있다. 턴 아래에는 총 변경량과 파일명 최대 세 개를 표시하며 이름이 겹칠 때 상위 경로를 붙인다. 세션의 결과물과 전역 Artifacts는 구분한다.
- **세션 정보.** [환경·컨텍스트·커넥터 카드](../../src/renderer/src/panel/summary/Summary.tsx#L83)는 이미 접을 수 있다. [컨텍스트](../../src/renderer/src/panel/summary/Context.tsx)는 저장된 측정 시점과 상세 보기를 유지한다. [커넥터](../../src/renderer/src/panel/summary/Connectors.tsx#L35)는 연결 및 로그인 문제부터 보인다. 정상 연결 세 개를 넘으면 나머지는 펼쳐 본다.
- **사이드바와 입력창.** 대화 중에는 이미 작은 입력창을 쓴다. 프로젝트 한 개만 열리게 하고 예외를 2초 길게 누르기에 숨기면 다른 프로젝트와 오가며 감독하기 어렵다. 현재의 독립적인 접기와 키보드 접근을 유지한다.
- **명령.** Claude Desktop 19.39161.4의 명령 강조는 인식된 범위에만 적용된다(`web/app/v1/c33aef3f6-CbCLVRDr.js:9810–9854`). [MAWS 팔레트](../../src/renderer/src/composer/mentions/SlashPalette.tsx)가 텍스트로 넣는 명령은 이제 [입력창](../../src/renderer/src/composer/editor/extensions.ts)에서도 이름만 강조된다. 예를 들어 `/compact notes`에서 `/compact`만 색이 달라진다. 세션의 명령 목록이 늦게 도착해도 따라가며, 문장 중간의 경로나 비활성 명령은 강조하지 않는다. 저장·전송하는 텍스트는 그대로다.
- **가짜 Working.** [기록](../../spikes/protocol-probe/fixtures/uxwave/u3b-forkcmd-source-commands.jsonl)을 다음 입력 전에 자르고 [기존 재생 경로](../../src/renderer/src/transcript/fork-recorded.test.ts#L26)를 사용했다. `/rename` 직후(저널 49, 파일 36), `/cost` 직후(60, 41) 모두 저널·열린 파일·닫힌 파일·원격 행에서 끝이 `local_command`였고 Working은 남지 않았다. 모든 엔진에서 해결됐다는 증거는 아니지만 이 표본에서는 재현되지 않는다.
- **기존 처리.** [#893](https://github.com/SSFSKIM/MAWS/pull/893)에서 긴 도구 블록 빈 곳 클릭, 실행 후 Bypass 선택 가능(기본 허용 아님), Auto 해제 확인 시 경고 해제가 들어갔다. [복원 도중 재전환과 원격 명령 예외](../../docs/tech-debt-tracker.md#L1425)는 일반 클릭과 별도로 확인할 대상이다.
