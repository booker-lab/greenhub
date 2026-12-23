# Greenhub 개발 실행 권위 (Development Authority)

> **상태**: Current
> **Canonical owner**: 이 문서는 Greenhub 개발 실행의 상세 규칙을 소유한다. compact executor kernel과 invariant 요약은 `AGENTS.md` section 0이 소유한다.
> **역사**: 이 문서는 이전 control-tower coordination policy가 소유하던 still-valid Git/개발 안전 의미를 Git-native workflow로 재구성한 것이다. coordination control plane은 현재 실행 모델이 아니며, 이 문서는 어떤 persistent lifecycle 상태, task queue, ownership registry도 요구하지 않는다.

## 1. Semantic scope와 task contract

- 하나의 mutating task는 하나의 independently closable semantic outcome을 소유한다.
- 파일 겹침보다 semantic owner, shared contract, proof dependency를 우선한다.
- 실행 중 다른 semantic boundary가 필요해지면 현재 boundary 안에서 독립적으로 안전한 작업은 계속하고, dependency를 드러내며, 영향을 받는 mutation만 reframe/serialize한다.
- persistent ownership registry를 만들지 않는다.
- normal executor handoff는 다음으로 수렴한다.

```text
OUTCOME
PRESERVE
PROOF
ESCALATE ONLY IF
```

material하게 필요한 경우에만 `SEMANTIC OWNER`, `LOCAL UNKNOWN`, `PUBLICATION AUTHORITY`를 추가한다. 별도 task ontology를 만들지 않는다.

## 2. Workspace / isolation

- branch, worktree, detached workspace는 **opt-in execution mechanics**이며 모든 task에 필수가 아니다.
- 다음 경우에만 사용한다: current checkout의 foreign dirty state, 다른 live mutator와의 physical isolation 필요, recovery identity 필요.
- 동일한 mutable semantic/runtime surface에는 동시에 하나의 active mutator만 둔다.
- read-only 조사와 서로 독립적인 mutation은 실제 mutable surface가 분리되어 있을 때 병렬 수행할 수 있다.
- 사용자나 다른 작업의 dirty/untracked/ignored/recovery state를 reset, restore, stash, clean, stage, commit, delete하지 않는다.
- task-local topology를 다음 task의 authority로 자동 승계하지 않는다.
- canonical checkout은 source locator, remote locator, operator entrypoint다. invocation의 correctness authority가 아니다. 다른 프로세스가 그 checkout의 branch, HEAD, index, tracked/untracked file을 이동시킨 사실은 diagnostic일 뿐이며 독립 invocation을 실패시키지 않는다. correctness는 fresh live main, exact pinned baseline Git object, task-owned disposable workspace, Git으로 관찰한 owned mutation surface, proof/publication evidence로만 판정한다. 단 task-owned workspace 자체의 foreign mutation과 실제 semantic/mutation surface overlap은 계속 fail closed한다.
- 필요할 때 task context에만 다음 transient evidence를 둔다.

```text
DIRECT_PATHS
SEMANTIC_OWNERS
PROOF_OWNERS
```

generic Git workspace 안전(foreign dirty 보존, transport-only ref cleanup)은 `scripts/git/**`가 소유한다.

## 3. Dimensional freshness

- semantic freshness, proof freshness, publication freshness를 구분한다.
- Git revision movement만으로 완료된 semantic work나 유효한 proof를 무효화하지 않는다.
- semantic owner가 바뀌었으면 affected semantics만 re-evaluate한다.
- proof owner가 바뀌었으면 affected proof만 다시 실행한다.
- topology-only movement이면 semantic work와 still-valid proof를 보존하고 publication binding만 갱신한다.
- 하나의 bounded task 안에서 live `main`이 이동해도 movement가 task-owned path와 선언된 proof owner를 침범하지 않으면 기존 task delta를 fresh main에 re-bind해 publication binding만 갱신한다. OpenCode를 다시 호출하지 않는다.
- 선언된 proof owner와 겹치는 movement는 affected proof만 다시 검증하고, 겹치지 않는 proof는 보존한다.
- unknown fact는 실제로 그 fact에 의존하는 transition만 막는다.

## 4. Risk-directed verification (nearest faithful proof)

- Criterion first: "어떤 테스트를 추가할까"보다 "이 criterion을 가장 싸고 충실하게 falsify/confirm할 evidence가 무엇인가"를 먼저 묻는다.
- focused unit/contract/static proof로 충분하면 거기서 멈춘다. full-suite-first를 기본값으로 사용하지 않는다.
- 실제 DB transaction, browser, process lifecycle, device/OS, concurrency/timing이 criterion이면 그 boundary에서 검증한다.
- broad/full verification은 실제 cross-cutting risk, shared contract 영향, repository/release gate, targeted proof로 해결되지 않는 uncertainty가 있을 때만 확장한다.
- unrelated broad-gate failure는 현재 change delta와 분류한 뒤 active failure domain에 속할 때만 수정한다.
- 실행하지 못했거나 실패한 검증은 숨기지 않고 outcome과 분리해 보고한다.
- Git publication safety focused regression은 다음으로 실행할 수 있다.

```bash
pnpm test:git-safety
```

### 4.1 로컬 우선 검증과 원격 배포 예산

원격 Preview·E2E는 공유 자원이다. Vercel 계정은 2026-11-26부터 Pro다. Pro는 포함량을 넘는 함수 CPU·전송량을 요금으로 청구하므로, 한도에 막히지 않더라도 원격 실행은 비용이다. 원격 회차 E2E는 1회에 30분 이상과 exact Preview 3건을 쓴다. Hobby였던 시기의 사고 두 건이 이 규칙의 근거다.

- 2026-09-30~10-01: PR마다 원격 검증을 돌리다 하루 배포 한도 100건(빌드를 건너뛴 배포 포함)을 넘겼다(24시간 112건). 최종 E2E·운영 배포가 하루 막혔다.
- 2026-11-23: 함수 CPU 시간(Fluid Active CPU) 무료 한도 4시간의 135%를 썼다. 계정이 정지되어 세 앱이 `402 DEPLOYMENT_DISABLED`를 반환했고, 11-26 Pro 전환으로 풀렸다.

- PR 단계 proof는 로컬에서 끝낸다: 단위·계약 테스트, 타입 검사, 해당 앱 빌드. 화면 작업은 `next dev`로 반복하고, 병합 전 확인은 운영과 같은 빌드(`next build && next start`)로 한다. `dev` 모드는 서비스워커·Permissions-Policy·hydration 타이밍이 운영과 달라 그것이 criterion이면 proof가 아니다.
- 로컬에서 원격 회차 E2E를 돌릴 수 있게 되면(로컬 대상 모드) 브라우저·런타임 criterion도 PR 단계에서 그 모드로 검증한다.
  - 로컬 대상 모드 사용법: [`apps/e2e/README.md`](../../../apps/e2e/README.md#회차-e2e-로컬-대상-모드) (`pnpm test:e2e:local`).
- PR마다 exact Preview나 원격 E2E를 만들지 않는다. 커밋 푸시로 생기는 Vercel 자동 배포는 모든 브랜치에서 꺼져 있다(`git.deploymentEnabled=false`, `scripts/verify-deployment-safety.mjs`가 강제).
- 원격 회차 E2E는 release train으로 묶는다: 여러 PR을 병합한 뒤 운영에 나갈 최종 `main` SHA로 1회 실행하고, 통과한 그 SHA를 그대로 배포한다. 여러 세션이 각자 원격 E2E를 돌리지 않는다.
- 원격 E2E가 실패하면 원인을 로컬에서 재현·수정·검증한 뒤 다시 1회 실행한다. 원격 실행으로 수정 시도를 반복하지 않는다.
- 원격 실행 전 남은 예산을 확인한다(Vercel `/v6/deployments?since=<24시간 전>` 집계). 한도가 부족하면 실행을 미루고 이유를 보고한다.

## 5. Uncertainty / blocker handling

- UNKNOWN은 lifecycle state가 아니라 **현재 결론에 필요한데 아직 확인되지 않은 정확한 fact**로 취급한다.
- 현재 outcome의 필수 precondition이 아니면 독립 작업을 계속하고 residual로 남긴다.
- 직접 evidence로 확인 가능하면 nearest faithful observation으로 해결한다.
- product/domain/security/policy/risk/irreversible authority처럼 사용자 소유의 material fork가 남을 때만 질문한다.
- failed test, debugging difficulty, ordinary implementation choice, stale historical mechanics는 그 자체로 human escalation 조건이 아니다.
- 안전성이나 authority가 불명확하면 전체 task가 아니라 해당 unsafe transition만 fail closed한다.

## 6. Outcome-relative publication

Publication은 current bounded outcome에 포함된 경우에만 수행한다. local/candidate-only task라면 publication을 요구하지 않는다.

```text
semantic result
→ nearest faithful proof
→ fresh remote authority
→ semantic / proof / publication freshness classification
→ minimum necessary binding
→ normal non-force publication
→ canonical remote read-back
→ closure
```

- local commit은 publication proof가 아니다.
- push/merge 명령 성공만으로 publication 완료를 선언하지 않고 canonical remote를 직접 read-back한다.
- remote SHA movement만으로 semantic work를 재구현하거나 unrelated proof를 다시 실행하지 않는다.
- exact owned-path publication 중복/충돌 판정이 필요하면 `scripts/git/publication-admission.mjs`를 사용한다.
- temporary remote transport가 필요하면 `scripts/git/publication-transport.mjs`의 non-force exact-candidate transport를 사용한다. transport ref 때문에 shared checkout을 checkout/switch하지 않는다.
- ordinary shared-history rewrite, force push, protected ref 직접 push를 수행하지 않는다.
- semantic/integration conflict 또는 semantic-owner overlap은 local merge/rebase fallback 없이 fail closed한다.
- live `main` movement가 task-owned semantic/proof boundary와 겹치지 않으면 같은 foreground process가 기존 task delta를 fresh main 위에 exact Git evidence(parent = fresh main, owned-path entry equality, tree delta ⊆ owned paths)로 재구성해 publication을 계속할 수 있다. 이 rebind는 OpenCode 재호출, force push, shared checkout의 local merge/rebase, foreign change 흡수를 수행하지 않는다.
- owned path의 foreign edit, non-ancestor live main, 재구성 실패, proof 재검증 실패, bounded attempt 소진은 fail closed한다.
- 반복적인 same-target publication contention이 직접 증명되기 전에는 publication queue, daemon, custom lock service를 추가하지 않는다. 필요성이 입증되면 provider-native 기능을 우선하고 최종 publication critical section만 가장 작게 serialize한다.
- `main` 통합은 production 배포 승인이 아니다. production 배포는 별도 승인 게이트와 exact release SHA 확인 뒤에만 수행한다.

## 7. Closure와 task-owned residue

- 완료는 현재 bounded outcome 기준으로 판정한다.
- 종료 전 current task가 직접 만들거나 supersede한 transient resource만 reconcile한다. 예: task-owned worktree, temporary publication ref, scratch/proof artifact, migration-only compatibility, temporary config/suppression.
- shared/foreign/durable/uncertain ownership state는 시각적 cleanliness를 위해 cleanup하지 않는다.
- historical 문서·보고서는 provenance로 보존한다. 다만 실행 권위, freshness 권위, queue, lifecycle owner로 승격하지 않는다.

### 7.1 Spec temporary fixture lifecycle

- `run-build` / `run-goal`을 포함한 모든 agent spec이 만든 temporary fixture(root checkout, bare remote, request/goal directory, selector/proof/batch workspace)의 lifetime owner는 그것을 만든 test/helper다.
- fixture는 success, assertion failure, exception 경로 모두에서 cleanup된다. fixture setup 도중 실패해도 그 전에 만든 디렉터리를 남기지 않는다.
- cleanup 실패는 조용히 성공으로 처리하지 않는다. 정리되지 않은 fixture와 오류는 evidence로 노출한다.
- provenance가 확인되지 않은 pre-existing temp residue는 wildcard로 삭제하지 않는다. test-owned residue임이 deterministic하게 증명된 경우에만 별도 bounded cleanup을 수행한다.
- invariant는 "기존 residue 정리"가 아니라 "새 residue가 발생하지 않음"이다.

## 8. Automation complexity admission

자동화의 기본 대상은 deterministic하고 직접 검증 가능한 개발 단계다.

허용되는 기본 예:

- focused tests / lint / typecheck / build
- Git status/fresh remote/read-back
- non-force publication guard
- exact owned-delta check
- task-owned temporary artifact의 안전한 closure
- CI/repository-native gate

기본적으로 만들지 않는 것:

- task queue / scheduler
- persistent task or ownership registry
- coordinator daemon / wake loop
- executor report transport/reconciliation control plane
- custom publication queue/lock platform
- context/proof/session database

새 durable automation은 반복되는 material failure와 기존 primitive(Git, repository, test runner, CI/provider, OS/runtime)의 불충분함이 직접 증명될 때만 검토한다. 향후 autonomous execution 수요가 실제로 입증되면 먼저 stateless 또는 thin local runner로 시작하고, persistent state는 기존 primitive로 해결할 수 없는 반복적 실패가 직접 증명될 때만 추가한다.

## 9. Natural-language BUILD front door

> 2026-12-22 Paseo 오케스트레이션(§11) 도입 뒤 기본 경로가 아니다. 무인 밤샘 배치가 필요할 때 고르는 선택 경로이며, 코드와 focused proof는 그대로 유지한다.

`MODE: BUILD` 자연어 요청 하나는 `scripts/agent/run-build.mjs`가 소유한다. 이 thin adapter는 자체 executor나 control plane이 아니라 기존 loop의 front door이며, 다음 순서만 소유한다.

```text
BUILD request (MODE: BUILD + 자연어)
→ fresh live main pin
→ 요청이 지명한 authority의 exact-SHA 확인 (없으면 대체 파일 없이 fail closed)
→ disposable workspace의 read-only frontier selector 1회
→ selector 판정의 deterministic 검증 (live main 재평가와 불일치하면 fail closed)
→ ephemeral Goal Contract
→ 기존 run-goal 1회 (run-once / run-publish-once / 5-way batch 재사용)
→ finite BUILD terminal
```

- Goal Contract는 durable queue, backlog, registry로 저장하지 않는다. invocation당 정확히 하나의 frontier만 닫고, 완료 후 다음 frontier를 자동 선택하지 않는다.
- selector는 writer가 아니며, workspace mutation이 관찰되면 executor invocation 없이 판정을 거부한다.
- 이미 satisfied인 frontier는 다시 구현하지 않고, higher-priority open frontier가 남아 있으면 lower-priority를 선택하지 않는다.
- 새로운 product meaning, UX·정책 fork, security·privacy authority, clinical·safety·financial·legal 정책, 되돌릴 수 없는 외부 action, acceptance 의미 변경은 구현하지 않고 `HUMAN_DECISION_REQUIRED`로 종료한다.
- BUILD terminal은 `FRONTIER_COMPLETE`, `ALREADY_SATISFIED`, `HUMAN_DECISION_REQUIRED`, `BLOCKED_EXTERNAL`, `NO_EXECUTABLE_FRONTIER`, `PROOF_FAILED`, `PUBLICATION_FAILED`다. 요청 형식 자체가 invalid하면 executor invocation 없이 `INVALID_BUILD_REQUEST`로 거부한다.
- publication은 기존 `run-publish-once`만 사용하고, publication 뒤 canonical remote read-back을 필수로 한다. canonical local mirror 동기화는 BUILD 성공 판정의 authority가 아니다.
- focused deterministic proof: `pnpm test:agent-build`.

### 9.1 Selector contract authority

- BUILD selector의 generator-visible generation contract와 deterministic validator는 하나의 authoritative selector contract(constants layer)에서 파생한다.
- required/optional fields, allowed fields, enums, check별 criterion field set, identifier/path/authority requirement, considered·batch frontier count limit, text length limit은 그 contract가 소유한다. prompt와 validator에 같은 constraint를 각각 magic literal로 복제하지 않는다.
- validator는 contract가 선언한 constraint만 강제한다. prompt에 없는 hidden rule을 추가하지 않는다.
- malformed output, missing/invalid authority, contract 밖 field는 계속 fail closed한다. invalid output을 truncate하거나 `INVALID_OUTPUT`을 무시하거나 validation을 완화해 성공률을 높이지 않는다.
- generated decision은 retry 없이 deterministic validation을 통과해야 하며, 실패형 regression은 focused spec으로 고정한다.

### 9.2 Current-evidence reconciliation

- selector는 frontier candidate를 만들기 전에 현재 문서의 미완료 표현과 current implementation/direct proof를 대조해 다음 중 하나로 분류한다.
  - `IMPLEMENTATION_GAP`: intended contract와 구현/proof 사이에 실제 gap이 있다.
  - `STALE_SPEC`: current spec, current implementation, direct proof가 같은 의미를 가리키는데 spec 표현만 뒤처져 있다.
  - `SEMANTIC_CONFLICT`: spec과 implementation이 서로 다른 계약을 주장한다.
- 판정 기준은 current intended semantic contract, current source behavior, nearest faithful direct proof다. 코드가 존재한다는 이유만으로 semantic spec을 덮어쓰지 않고, test가 존재한다는 이유만으로 intended contract가 바뀌었다고 추론하지 않는다.
- `IMPLEMENTATION_GAP`만 product frontier 후보다. `STALE_SPEC`은 product gap으로 취급하지 않으며 같은 bounded task 안에서 authoritative spec line을 current contract에 맞게 sync할 수 있다. `SEMANTIC_CONFLICT`는 자동 수정하지 않고 `HUMAN_DECISION_REQUIRED`로 escalation한다.
- reconciliation 결과를 durable registry나 별도 state로 저장하지 않는다.

### 9.3 Multi-frontier batch admission

- BUILD front door는 product priority 순으로 considered frontier를 최대 5개까지 평가하고, 하나의 bounded batch에 여러 independently closable frontier를 admission할 수 있다.
- 병렬 독립성은 파일 개수가 아니라 semantic_owner, mutation allow surface, proof_owner, depends_on, shared contract/runtime boundary로 판정한다.
- admission한 frontier들은 하나의 ephemeral Goal Contract로 합성되어 기존 run-goal의 bounded batch executor로 전달된다. 겹치는 frontier는 이번 batch에서 시작하지 않고 다음 live-main recomputation 대상으로 남으며, exclusion 때문에 실패로 기록되지 않는다.
- batch가 settle되면 fresh live main을 다시 읽고 criterion을 재평가한다. 새 scheduler, queue, durable frontier registry, coordinator를 만들지 않는다.
- 각 frontier는 기존 `run-publish-once` publication path와 freshness/rebind 계약을 그대로 사용한다.

## 10. Foreground Night Run

> §9와 같이 2026-12-22부터 기본 경로가 아닌 선택 경로다(§11).

`RUN NIGHT`는 여러 BUILD cycle을 밤새 연속 실행하는 얇은 foreground wrapper이며 `scripts/agent/run-night.mjs`가 소유한다. 새 planner나 control plane이 아니라 기존 BUILD front door의 반복/lifetime 실행자다.

```text
RUN NIGHT
→ fresh live main 관찰 (기록용)
→ BUILD cycle 1 (run-build 자식 process 1회)
→ cycle terminal 해석
→ FRONTIER_COMPLETE + provable progress일 때만 다음 cycle
→ finite max-cycles / max-minutes / operator stop / terminal
→ deterministic summary 1회
→ process exit
```

- Night Run은 product frontier를 선택하거나 semantic decision을 내리지 않는다. 각 cycle은 기존 `run-build`가 fresh live main에서 독립적으로 다시 판단한다. 이전 cycle의 selector decision, candidate, batch 결과를 다음 cycle authority로 넘기지 않는다.
- `--max-cycles`는 필수 positive integer finite bound다. unattended 실행은 finite bound 없이 시작하지 않는다. `--max-minutes`는 cycle 사이에서만 검사하는 선택적 wall-clock bound다. scheduler, daemon, durable queue, watchdog, polling service를 만들지 않는다.
- continuation은 `FRONTIER_COMPLETE`만이다. `ALREADY_SATISFIED`, `NO_EXECUTABLE_FRONTIER`, `HUMAN_DECISION_REQUIRED`, `BLOCKED_EXTERNAL`, `PROOF_FAILED`, `PUBLICATION_FAILED`, `INVALID_BUILD_REQUEST`, selector/planner failure, parse할 수 없는 child terminal, `--max-cycles`/`--max-minutes` 도달은 새 BUILD 없이 즉시 종료한다. 기존 BUILD status vocabulary를 그대로 매핑하며 Night 전용 status를 최소화한다.
- progress guard: `FRONTIER_COMPLETE`인데 live main이 이동하지 않았거나 movement를 증명할 수 없거나, 동일한 `(start main, end main, frontier, batch, terminal)` fingerprint가 반복되면 fail closed한다. durable loop-state 없이 process-local 비교만 사용한다.
- BUILD request는 process 시작 시 정확히 한 번 읽어 memory에 보관하고 모든 cycle에 동일하게 전달한다. durable coordination state로 저장하지 않는다.
- 각 BUILD cycle은 별도 child process이며 parent와 다른 process group(detached, Windows에서는 자체 console 없음)에서 실행한다. 따라서 console Ctrl+C는 mutation/proof/publication critical section에 전달되지 않는다. parent는 child의 JSON terminal을 읽어 continue/stop만 판정하고 child stderr/live progress는 operator에게 relay한다.
- operator stop: 첫 SIGINT/Ctrl+C는 process-local `STOP_REQUESTED`만 설정한다. cycle 사이면 새 BUILD 없이 즉시 summary를 출력하고, cycle 중이면 현재 BUILD가 자신의 bounded terminal에 도달한 뒤 새 cycle 없이 summary를 출력한다. 반복 SIGINT는 diagnostic만 출력하고 hard kill로 승격하지 않는다. Task Manager 종료, 콘솔 강제 닫기, reboot는 graceful stop 계약이 아니다.
- summary는 status, stop reason, live main start/end, cycles, completed frontier, human/blocked/failure, operator stop, bound, task-owned residue를 deterministic JSON으로 출력한다. child stdout 전체를 복제하지 않고 필요한 structured evidence만 aggregate한다.
- focused deterministic proof: `pnpm test:agent-night`.

### 10.1 Operator-visible OpenCode TUI 보존

기존 operator-visible OpenCode TUI workflow(`scripts/agent/open-visible-tui.mjs`, `GREENHUB_OPENCODE_ATTACH_URL`, run-once `VISIBLE_TUI` mode, `opencode run --attach <loopback-url>`)는 Night Run에서도 그대로 유지된다.

- 두 foreground window 계약: Window A는 `open-visible-tui.mjs`가 소유하는 operator TUI이고 Window B는 Night Run control terminal이다. mutation session은 Window A에 나타나며 `/sessions` 또는 `Ctrl+X L`로 선택한다.
- Night Run environment에 `GREENHUB_OPENCODE_ATTACH_URL`이 있으면 Night Run은 검증한 loopback URL을 매 BUILD child env에 명시적으로 전달한다. `run-build → run-goal → run-publish-once → run-once`는 기존 sanitized environment를 유지한 채 run-once의 `VISIBLE_TUI` mode와 `opencode run --attach <loopback-url>`를 그대로 사용한다.
- visible mode는 조용히 `HEADLESS`로 downgrade되지 않는다. attach URL이 invalid하거나 server가 healthy하지 않으면 Night Run은 BUILD를 시작하지 않고 `VISIBILITY_UNAVAILABLE` reason의 `BLOCKED_EXTERNAL`로 fail closed한다. mutation 단계에서도 run-once의 기존 fail-closed preflight가 유지된다.
- Night Run의 Ctrl+C는 Night Run process-local stop request로만 처리된다. Night Run은 OpenCode TUI/server/attached mutation에 SIGINT를 전달하지 않는다. mutation child는 자체 process group(detached)이고 TUI는 별도 foreground process다.
- summary는 `visibility.requested`, `attachUrl`, `health`, `preservedToBuildChildren`, `mutationExecutorModes`, `visibleTuiTasks`와 cycle별 `executorModes`를 기록한다.
- Windows 사용법: Window A에서 `node scripts/agent/open-visible-tui.mjs`를 실행하면 임의의 빈 loopback port의 attach URL과 실행마다 새로 만든 server password를 출력한다. 별도 Window B에서 그 출력대로 `$env:GREENHUB_OPENCODE_ATTACH_URL='http://127.0.0.1:<port>'`와 `$env:OPENCODE_SERVER_PASSWORD='<출력된 password>'`를 설정한 뒤 `node scripts/agent/run-night.mjs --request .\night-request.txt --max-cycles 10`. password가 없으면 visible run은 fail closed한다. model provider key는 executor child에 전달되지 않으므로 OpenCode 인증은 미리 `opencode auth login`으로 해 둔다. 종료는 Window B에서 Ctrl+C 한 번이다.
- focused deterministic proof: `pnpm test:agent-night` (N13). 실제 두 창 operator run은 Windows에서 별도로 수행한다.

### 10.2 선택 가능한 agent executor

- `--executor opencode|codex`로 backend를 선택한다. 기본값은 기존 호환성을 위한 `opencode`이며 `GREENHUB_AGENT_EXECUTOR`는 CLI 값이 없을 때만 사용한다.
- OpenCode는 기존 `VISIBLE_TUI` 계약을 유지한다. Codex는 제한된 `codex exec --json` backend로 selector/planner에는 `read-only`, mutation에는 task-owned isolated workspace의 `workspace-write` sandbox를 사용한다.
- Codex는 OpenCode attach/TUI를 요구하지 않는다. Night Run control terminal에서 Codex 진행과 진단을 관찰한다. Codex의 책임은 bounded workspace mutation까지이며 proof, candidate, publication, PR, merge, remote read-back은 기존 Greenhub authority가 계속 소유한다.
- Night summary는 선택 backend와 관찰된 backend를 기록한다. 한 Night Run은 하나의 backend를 모든 BUILD cycle에 전달한다.

## 11. Paseo 오케스트레이션 (기본 실행 경로)

2026-12-22부터 기본 개발 경로다. Paseo ADE의 **오케스트레이터** 세션이 **워커**·**검증자**·**난제 해결자**를 띄워 일을 나눈다. 용어는 `docs/GLOSSARY.md`가 정의한다. Paseo는 실행 수단이고 실행 권위가 아니다(`docs/CRITICAL_LOGIC.md` #CL-170). §1~§8은 그대로 적용된다.

### 11.1 역할과 Paseo 프로필

| 역할 | 프로필 id | provider / model | 생각 수준 | 모드 |
|---|---|---|---|---|
| 오케스트레이터 | `greenhub-orchestrator` | `claude` / `claude-opus-5-6` (2026-12-22 사용자 지시) | `xhigh` | `bypassPermissions` |
| 워커 | `greenhub-worker` | `opencode` / `anthropic/claude-opus-5-6` (OpenCode에 저장한 Anthropic API 키) | `medium` (2026-12-22 사용자 지시) | `build`, `auto_accept` 켬 |
| 대체 워커 | `greenhub-worker-deepseek` | `opencode` / `opencode-go/deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214, OpenCode Go 구독) | `high` | `build`, `auto_accept` 켬 |
| 검증자 | `greenhub-verifier` | `codex` / `gpt-6.3-astra` | `high` | `auto-review` |
| 난제 해결자 | `greenhub-solver` | `codex` / `gpt-6.3-astra` | `high` | `auto-review` |

- 프로필은 서버마다 `~/.paseo/config.json`의 `daemon.agentProfiles`에 두고 `paseo reload`로 다시 읽힌다. 새 서버에서는 이 표대로 다시 만든다. 역할별 시스템 프롬프트는 이 절의 규칙을 요약한 것이며, 규칙은 이 절이 소유한다.
- 검증자·난제 해결자의 모드는 `auto-review`다(2026-12-22 사용자 결정). 파일 쓰기 권한은 `auto`와 같고, 명령 승인 요청을 사람 대신 Codex 자동 검토자가 처리한다. `auto`는 명령마다 승인을 물어 검증이 멈췄다. 모드가 바뀌어도 검증자가 파일을 고치지 않는 규칙(§11.2)은 그대로다.
- 오케스트레이터는 Paseo `list_profiles`의 `notes`를 보고 프로필을 고른다. 모델 이름이 바뀌면 이 표와 프로필을 함께 고친다.

### 11.2 투입 규칙

- 변경 작업은 기본적으로 워커에 맡긴다. 워커 하나는 bounded outcome 하나(§1)를 맡는다.
- 검증자는 파일을 고치지 않고 diff와 proof를 따로 검토해 발견만 보고한다. 다음을 건드린 변경은 PR 병합 전에 1회 반드시 거친다: 결제, 인증, Firebase 규칙(`firestore.rules`·`storage.rules`·`firestore.indexes.json`), 주문 상태 전이, 데이터 이전, 운영 스크립트(`scripts/ops`·`scripts/release`). 그 밖은 오케스트레이터가 판단한다.
- 난제 해결자는 워커가 같은 문제로 proof에 2번 실패했거나 오케스트레이터가 원인을 좁히지 못할 때만 투입한다.
- 워커는 Anthropic API 크레딧을 쓴다. 이 크레딧은 오케스트레이터의 Max 요금제 사용량과 따로 센다. 워커가 Anthropic 크레딧 소진으로 멈추면 오케스트레이터가 같은 워커를 대체 워커 모델로 바꿔 이어 가게 한다(2026-12-22 사용자 지시). 크레딧 소진은 `402 billing_error`, `credit balance` 문구, `429`의 `enforced_spend_limit_reached`다. 그 밖의 `429`·`529`·네트워크 오류는 일시적인 오류라 소진으로 보지 않는다.
  - Paseo `update_agent`로 그 워커의 `model`을 `opencode-go/deepseek-v4.1-flash`, `thinkingOptionId`를 `high`로 바꾼 뒤, 하던 일을 이어서 하라고 보낸다. 같은 오케스트레이터 세션에서 새 워커는 `greenhub-worker-deepseek`로 띄운다.
  - 새 오케스트레이터 세션은 다시 `greenhub-worker`로 시작한다. 크레딧이 여전히 없으면 첫 요청이 실패하므로 같은 방법으로 넘긴다.
- 대체 워커(OpenCode Go 구독 한도)마저 한도나 중단으로 응답하지 않으면 다른 모델로 넘기지 않는다. 새 워커를 띄우지 않고 사용자에게 알린다. 데이터 정책을 확인하지 않은 모델로 코드를 보내지 않고, 오케스트레이터와 같은 사용량 한도를 나눠 쓰지 않기 위해서다. 같은 이유로 워커를 `claude` provider(Max 요금제)로 띄우지 않는다.

### 11.3 격리·권한·게시

- 코드를 바꾸는 워커·난제 해결자는 하나당 Paseo worktree 하나에서 일한다(§2, 같은 surface에 active mutator 하나). 읽기만 하는 에이전트는 기존 workspace를 써도 된다.
- 워커·난제 해결자는 수정, 로컬 proof(§4·§4.1), 로컬 커밋까지 한다. push, PR, 배포, 운영 데이터·외부 서비스 명령은 하지 않는다. 사용자에게 질문하지 않고, 결정이 필요하면 멈추고 오케스트레이터에 보고한다.
- 루트 `opencode.json`은 OpenCode 워커에서 `question` 도구, 질문형 스킬(`grill-with-docs`·`grilling`·`domain-modeling`), `git push`·`gh`·배포 CLI·운영 스크립트 실행을 막는다. 지시를 대신하지 않는 보조 장치다.
- 오케스트레이터는 워커 결과의 diff와 proof를 다시 확인한 뒤, 사용자 요청 범위 안에서 push와 PR 생성까지 한다. `main` 병합은 사용자가 그 PR을 승인할 때만 한다. 운영 배포는 기존 승인 게이트(`docs/memory.md` `다음 작업`의 운영 배포 순서)를 따른다.
- 작업이 끝나면 이번 작업이 만든 에이전트·worktree만 정리한다(§7).

### 11.4 실행 환경

- Paseo가 띄우는 셸은 셸 프로필을 읽지 않을 수 있다. 그래서 `scripts/dev/setup-windows.ps1`이 fnm 기본 Node 경로를 사용자 PATH에 넣는다.
- 사용자 PATH나 `JAVA_HOME`을 바꾼 뒤에는 데몬을 완전히 멈춰야 에이전트에 반영된다. 앱을 껐다 켜거나 `paseo daemon restart`를 해도 데몬 관리 프로세스(supervisor)는 남아, 다시 뜬 worker에 이전 환경을 물려준다. 앱을 완전히 종료하고 `paseo daemon stop`으로 데몬을 멈춘 뒤 앱을 다시 실행한다. 그러면 앱이 새 환경으로 데몬을 띄운다(2026-12-22 확인). CLI는 PATH에 없을 수 있어 `%LOCALAPPDATA%\Programs\Paseo\resources\bin\paseo.cmd`로 부른다. 오케스트레이터 세션도 데몬 아래에서 돌아 `stop` 때 함께 끝나므로, 이 작업은 사용자가 한다.
- Codex provider 실행 경로(`agents.providers.codex.command`)는 파일 이름이 `codex.exe`여야 한다. Paseo의 Codex 사용량 소스는 이름이 다르면(WinGet 원본 `codex-x86_64-pc-windows-msvc.exe` 등) 로그인 파일을 읽지 않아 사용량이 보이지 않는다. 개발자 모드가 꺼진 Windows에서는 관리자 PowerShell로 `~/.local/bin/codex.exe` 심볼릭 링크를 WinGet 원본에 걸고 그 경로를 쓴다.
- 워커의 Anthropic API 키는 사용자가 직접 `opencode auth login anthropic --method key`로 넣는다. 입력은 가려지고 키는 OpenCode 자격 증명 저장소에만 남는다. 키를 채팅, 명령줄 인자, 저장소 파일에 쓰지 않는다. `ANTHROPIC_API_KEY` 환경 변수로도 두지 않는다. 그러면 Claude Code 오케스트레이터가 Max 요금제 대신 그 키로 과금될 수 있다. 원격에서는 사용자가 Paseo 앱 워크스페이스의 Command Center에서 New terminal을 직접 열어 이 명령을 입력한다. 에이전트가 MCP `create_terminal`로 만든 터미널은 앱에 탭으로 보이지 않았다(2026-12-22 확인). Paseo 모델 목록에 보이도록 `agents.providers.opencode.shownModels`에 `anthropic/claude-opus-5-6`을 둔다.
- 대체 워커의 OpenCode Go 구독은 `opencode auth login opencode --method device`로 Console 계정을 연결해 쓴다. 로그인 직후 Paseo 모델 목록에 `opencode-go/` 모델이 없으면 `paseo provider diagnostic opencode`로 OpenCode 서버를 새로 띄운다.

### 11.5 grill-with-docs

- 계획이나 설계가 흐릿할 때 사용자가 `/grill-with-docs`로 부른다. 용어는 `docs/GLOSSARY.md`에, 결정 기록은 `docs/CRITICAL_LOGIC.md` `#CL-NN`에 쓴다. 출처와 로컬 변경은 `.claude/skills/MATTPOCOCK-SKILLS.md`가 소유한다.
