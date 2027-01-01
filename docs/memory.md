<!-- Language: ko -->

# 프로젝트 현재 상태

> 현재 작업 판단에 필요한 최소 상태만 유지한다. 상세 Acceptance Criteria는 `docs/BACKLOG.md`와 current spec을 사용한다.
>
> 2026-11-28 이전 snapshot(S2 → R1 종료, #63·#71 기준선, Release 이전 운영 배포 이력, 지난 E2E run, 10월 배포 뒤 상세)은 [memory 아카이브](archive/memory_archive_20261128.md)에 있다. 역사 기록이며 현재 지시가 아니다.

## 검증 기준

- 2026-11-28 KST 저장소 기록(코드·설정·BACKLOG·spec)으로 다시 정리했다. GitHub 설정·Railway·Vercel·PortOne·ALIGO 콘솔은 이때 직접 재조회하지 않았다.
- Vercel 배포 안전·exact-source Preview: 역사적 증거 snapshot; 현재 release proof로 재사용하지 않는다.
- ALIGO provider current metadata: 콘솔 기준 템플릿 8종 `VERIFIED`(2026-09-28), 운영 컨테이너의 API 대조도 2026-09-28 일치 — 아래 ALIGO 상태 참고.
- 운영 상태 변경은 별도 승인 없이 수행하지 않는다.

## Git·배포 기준선

- 저장소: `booker-lab/greenhub`. 기본 브랜치 `main`; HEAD는 작업 시작 시 직접 재조회한다.
- `main` 보호: PR 필수, 최신 `main` 반영(strict), force-push·삭제 차단. 필수 검사는 `verify`(`deployment-safety.yml`)와 `ci-ok`(`ci.yml`의 모든 job을 묶는 집계 job) 둘이다(2026-12-06 `GET repos/booker-lab/greenhub/branches/main` 직접 조회, BACKLOG `CI-REQUIRED-CHECK`). 설정은 바뀔 수 있으니 판단이 걸리면 같은 조회로 다시 본다.
- 세 프런트 `apps/{consumer,seller,driver}/vercel.json`은 모두 `git.deploymentEnabled: false`라 어느 브랜치 push도 Vercel 배포를 만들지 않는다. 앱 변경이 없는 SHA(문서만 바뀐 경우 포함)는 `scripts/vercel/ignore-build.mjs`가 빌드를 생략한다.
- `AGENTS.md`와 deployment safety CI(`verify`)가 branch+PR 원칙을 소유한다.

`main` merge는 production 배포 승인이 아니다. production은 검증된 exact release SHA + 별도 사용자 승인으로만 한다(아래 `다음 작업`의 운영 배포 순서).

## 제품 현재 상태

- 회차 직배송 MVP는 `main` 통합 완료. consumer 구매, seller 회차·주문, driver 직배송, 결제·환불·재배송비·보류·사진·운영 예외 흐름이 있다.
- 카카오 비즈니스 채널 승인 완료. ALIGO 템플릿·실발송 상태는 아래 `ALIGO 상태`.
- 운영 배포 `DONE`(2026-09-28 출시 SHA `197f84a4`), activation `DONE`(2026-09-29 사용자 승인으로 디어 오키드 `salesMode`를 `legacy → round_direct`로 전환). **현재 운영 SHA와 배포 이력은 GitHub Release(Latest, tag `prod-<KST 날짜>-<SHA 8자리>`, 범위 `all`)가 소유한다.** 범위를 나눠 배포한 뒤에는 대상마다 운영 SHA가 다르고 Latest가 가리키지 않는다. 이때는 대상별로 본다(런북 §11.1).
- 첫 회차(`e8ca686f-a9db-4c6b-8ebf-2bf190351a3c`) 상태: **"1월 26일 배송 회차", `SCHEDULED`** — 주문 2027-01-17(일) 10:00 자동 오픈 ~ 01-25(월) 00:00, 경매 01-25 07:00(양재 공판장 난 경매 시간에 맞춰 사용자가 판매자 앱에서 08:00으로 고친다. 2026-12-26 결정), 배송 01-26(화) 00:00~09:00 KST(추위 때문에 같은 화면에서 07:00~11:00으로 고친다. 2026-12-30 결정), 상품·한도 불변. 2026-12-20 사용자 결정으로 "1월 12일 배송 회차"(주문 1/3)에서 14일 더 미뤘다(LIVE 채널 미확보, check run `50635144669`, reschedule run `50635247796`, 다시 읽기 check run `50635374966`). 2026-12-05 사용자 결정으로 "12월 29일 배송 회차"(주문 12/20)에서 14일 더 미뤘다(LIVE 채널 미확보·연말연시 회피, check run `47479575654`, reschedule run `47479701732`). 2026-11-20 `ops-reschedule-round` check(run `44666242788`)에서 이미 "12월 15일 배송 회차"(주문 12/6)로 옮겨져 있었고(이동 기록 없음), 같은 날 사용자 결정으로 14일 더 미뤘다(reschedule run `44685214617`). 11/22에는 열리지 않았다. 1/13(수) 18:00 KST까지 카카오페이 심사가 끝나지 않으면 같은 도구로 다시 미룬다(2026-12-22 사용자 결정). 옮길 날짜는 배송 2/16(화)·주문 2/11(목) 10:00이고, 카카오페이가 1/19까지 끝난다고 날짜를 말할 때만 배송 2/2(화)다(2026-12-30 사용자 결정, 입력값은 BACKLOG `PORTONE-CHANNEL-CHECK`. 이 도구는 미루기만 하고 앞당기지 않는다. 주문 없는 `SCHEDULED` 회차는 판매자 앱 회차 수정 화면에서 사용자 계정으로 바꿀 수 있다). `SCHEDULED` 회차는 `orderOpenAt`이 지나면 저장값과 상관없이 `OPEN`으로 계산된다(`apps/api/src/sale-rounds/sale-round-state.contract.ts` `resolveAutomaticState`).
- 회차 주문 만들기·결제 확정·결제 대기 닫기·취소(2026-12-25 `main`, 운영 반영은 다음 배포): 서버 안에서 한 줄로 서서 처리한다. 줄은 서버마다 따로이고 한도는 Firestore 트랜잭션이 지킨다(`docs/specs/api/orders.md` §5).
- 손님 주문 응답(같은 배포): `apps/api/src/orders/consumer-order-read-model.ts`의 칸 목록만 싣는다. 손님 앱이 새 칸을 읽으려면 이 목록에 먼저 더하고 API를 앱보다 먼저 배포한다.
- 기능 스위치: 앱은 빌드할 때의 `NEXT_PUBLIC_GREENHUB_FEATURES`, API는 `GREENHUB_FEATURES`를 읽고, 비어 있으면 모두 꺼진다(`packages/shared/src/features.ts`). 운영 손님 앱이 켠 23개(2026-12-26 운영 홈에서 확인): `payment-fail-stay,open-alert,countdown-date,detail-images,arrival-everywhere,category-round-label,guest-cart,icheon-precheck,order-success-guide,option-sheet,seller-store,quality-guarantee,size-info,wishlist,restock-alert,cart-upsell,product-request,plant-search,care-guide,reviews,card-discount,purchase-history,reorder`. 배포할 때 이 값을 그대로 둔다. 운영 판매자 앱이 켠 22개(2026-12-26 공개 파일에서 확인)는 손님 앱의 값에서 `reorder`만 뺀 것이다: `payment-fail-stay,open-alert,countdown-date,detail-images,arrival-everywhere,category-round-label,guest-cart,icheon-precheck,order-success-guide,option-sheet,seller-store,quality-guarantee,size-info,wishlist,restock-alert,cart-upsell,product-request,plant-search,care-guide,reviews,card-discount,purchase-history`. `product-detail-restructure`는 끈다. 손님 앱의 지금 전체 값은 운영 홈의 `<meta name="greenhub-features">`로 본다.
- 결제 채널: 운영 consumer의 카카오페이·카드 채널 키는 모두 TEST다(2026-10-30 기록). LIVE 채널은 토스페이먼츠 카드 1개가 있고 국내 카드사 9곳의 심사가 모두 승인됐다(2026-12-24 사용자 확인). 카카오페이가 심사 중에는 현재 상태를 유지해 달라고 해서, **심사가 끝날 때까지 LIVE로 바꾸지 않는다**(2026-12-24 사용자 결정 Q83). 상점·채널 확인 PR(#426 → #540을 대체한 #829, 초안)은 채널 키를 LIVE로 바꾸는 배포 때까지 병합 보류다. 이 상태로 회차가 열리면 TEST 채널 결제로 주문이 확정된다. 진행 상황과 순서는 BACKLOG `PORTONE-CHANNEL-CHECK`가 소유한다.
- 파일럿 준비: 파일럿용 기사 계정은 2026-10-31 사업자 휴대폰으로 기사 가입 → 관리자 승인 → 기사 앱 로그인까지 마쳤다(사용자 확인. 기사 앱은 기사 역할만 허용하므로 관리자 계정과 다른 계정이다, #381). 디어 오키드 매장 판매자 연결은 BACKLOG `DEAR-ORCHID-STORE-OWNER-LINK`.
- live round 주문, 실제 결제·환불, first-round completion은 저장소에 완료 기록이 없다(BACKLOG `상태 구분`·`NEXT` `외부·권한 gate`).

## 현재 release residual

> #63 accepted classification을 현재 release 문서의 기준으로 사용한다. 아래 상태는 implementation, verification, external/runtime, authority, product policy, docs delta를 서로 합치지 않는다. 1~5절의 2026-11-28 이전 원문은 아카이브에 있다.

### 1. Sale-round state atomicity and recovery

`IMPLEMENTATION_PROVEN` + `PUBLISHED` — #66이 구현 proof를 accepted했고 PR #70으로 merge됐다. 이 proof만으로 production deployment·activation·live round·actual payment/notification을 주장하지 않는다. 상세는 BACKLOG `IMPLEMENTED / PUBLISHED`.

### 2. Preview·exact-SHA proof

출시 SHA의 증거는 그 SHA로 다시 돌린 원격 회차 E2E run만 인정한다. `production-deploy.yml`은 같은 SHA로 통과한 `Round direct E2E` run ID(`e2e_run_id`)를 입력으로 받아 `production-deploy.mjs verify-e2e`로 확인한 뒤에만 배포한다. 절차는 `docs/specs/ops/mvp-sales-round-e2e-environment.md` §2, 판정 기준은 아래 `검증 상태`.

### 3. Auth.js session runtime

`RUNTIME_PROVEN`(Preview, 2026-09-28 run `36341189483`, `apps/e2e/tests/auth-session-lifecycle.spec.ts` 12건)이고 이후 회차 E2E가 이 12건을 함께 돈다. revocation window 계약은 `docs/specs/api/auth.md`다. BACKLOG `AUTH-LOGOUT-SERVER-REVOCATION`·`AUTH-SIGNOUT-SESSION-RESURRECTION-FLAKE`는 2026-12-06 닫혔다(세션 12건이 #876 뒤 원격 회차 E2E 20회에서 첫 시도에 통과). 로그아웃 직후 늦은 응답이 쿠키를 잠깐 되살리는 틈은 그 항목에 기록돼 있다.

4절 ALIGO provider metadata는 아래 `ALIGO 상태`로 합쳤다.

### 5. Production activation

상태: production deployment `DONE`(2026-09-28) / activation `DONE`(2026-09-29) / live round·실제 결제: 위 `제품 현재 상태`의 첫 회차 항목.

GitHub Release가 생기기 전(2026-09-28 ~ 2026-10-24) 운영 배포 이력 — 배포 ID·되돌리기 대상·배포 뒤 확인·activation 기록 — 은 [`docs/archive/memory_archive_20261128.md`](archive/memory_archive_20261128.md)의 `5. Production activation`으로 옮겼다. 그 뒤 이력과 현재 운영 SHA는 `production-deploy.yml`의 `record` job이 배포마다 남기는 GitHub Release를 따른다. 배포 되돌리기와 급한 수정은 `docs/specs/ops/mvp-sales-round-runbook.md` §11, 비상 신규 주문 중단은 §7을 따른다(2026-11-10 결정: 회차 마감·취소로 멈추고, `legacy` 전환은 비상 수단이 아니다 — §7.2·§7.4).

6절(소비자 직접 취소 `ORDER_CANCELLED`, `RESOLVED`)·7절(Pilot marketing wording, `VERIFIED`)은 닫혀 뺐다. 정본은 BACKLOG `Consumer self-cancel ORDER_CANCELLED notification`·DOC_DELTA `Pilot marketing contract`와 `docs/specs/api/notifications.md`다.

### 8. UI 교체 동결 (Mantine → shadcn/ui)

상태: `open` — 2026-11-01 사용자 결정으로 소비자 동결(`consumer-freeze`)을 풀었다(카카오페이 심사·LIVE 결제·실결제 확인 전이지만 소비자 교체 병합 진행). 2026-10-30 결정과 구간 규칙은 `docs/specs/frontend/ui-stack-migration-plan.md` §8.

도구: 상태 파일 `docs/release/ui-migration-freeze.json`을 `scripts/release/freeze-guard.mjs`가 읽고, PR CI `UI 교체 동결` job(`ci-ok`에 포함)과 `production-deploy.yml`의 "UI 교체 동결 확인"이 쓴다. 소비자 동결 때 막는 공용 파일은 `packages/ui/src/styles/base.css`다(P6에서 `theme.ts`를 지우고 `style.css`를 옮겼다).

병합은 배포가 아니다. 소비자 화면이 바뀐 SHA를 운영에 낼 때는 배포 승인 전에 그 사실을 알린다. 다음 회차 일정을 잡으면 그 회차 기준으로 `pre-candidate`·`candidate`를 다시 쓴다(계획 §8 "회차 기준 동결").

## ALIGO 상태

- repository logical 8-code contract `VERIFIED`(#65). provider 템플릿 UK_5691~5698은 2026-09-28 콘솔에서 코드·이름·승인완료·본문·변수가 저장소 계약과 일치했고, 채널 `@greenlove` 정상, 버튼 없음, 템플릿 대체문자 `발송안함`이다. 대체문자는 콘솔 설정이 아니라 발송 요청에 싣는다(2026-12-25 `main`, 운영 반영은 다음 배포): 알림톡이 카카오에서 실패하면 알리고가 같은 내용을 문자로 보내고, 실패한 건만 문자 요금이 든다. 계약은 `docs/specs/api/notifications.md`. 2026-08-27 승인 증거: `docs/reports/REPORT_aligo_template_approval_20260827.md`.
- production mapping: Railway production 변수 `ALIGO_TEMPLATE_CODES_JSON`이 8종을 올바른 코드로 매핑하고, 2026-09-28 출시 배포로 운영 API 프로세스에 반영됐다.
- 운영 송신 IP: ALIGO는 등록 IP만 허용하고 Railway 송신 IP는 재배포로 바뀐다(`152.55.176.19` → `152.55.177.34`). 그래서 ALIGO 호출은 Fixie 고정 IP 프록시(`ALIGO_OUTBOUND_PROXY_URL`)의 고정 IP 2개를 거치며, 두 IP를 ALIGO 허용 IP에 등록했다(2026-09-28, 조회 `code=0`). **Railway Pro 전환 시에는 고정 IP 3개를 먼저 ALIGO에 추가 등록한 뒤 `ALIGO_OUTBOUND_PROXY_URL`을 삭제한다.** Cloud Run 전환 때 Fixie를 없애는 순서는 `docs/specs/ops/api-hosting-cloud-run-plan.md`.
- 실발송: 알림톡은 2026-09-28 격리 시험(`ORDER_PREPARING`, 가짜 주문번호 `TEST-0928`)에서 휴대폰 도착(첫 시도는 선불 잔액 부족으로 거부, 충전 뒤 성공). 문자는 개인 번호 발신이 통신사 번호도용 문자차단에 막혀, 2026-10-08 운영 `ALIGO_SENDER_PHONE`을 ALIGO 승인된 사업자 번호(끝 2104)로 바꾼 뒤 `TEST-1008`·`TEST-1008-SMS`가 모두 실수신됐다(사용자 확인). 알림톡 실패 뒤 문자로 넘어가는 자동 fallback은 운영에서 재현하지 않았다(코드 회귀만, BACKLOG `NEXT` `외부·권한 gate`).
- 실제 발송과 production ALIGO 설정 변경은 별도 승인 없이 하지 않는다.

## 판매 활성화 legal 상태

- 공개 `/privacy`·`/terms`의 판과 개정 이력은 `docs/specs/legal/README.md` `변경 이력`이 소유한다. 2026-11-28 기준 기록: `/privacy`는 2026-11-08 시행판 뒤 2026-11-28 시행 개정판을 작성했고, `/terms`는 2026-11-01 시행판이다. 어느 판이 운영에 나가 있는지는 Latest Release SHA로 확인한다.
- 통신판매업 신고는 2026-10-21 끝났다(footer #668). 남은 법무 정합성 일은 BACKLOG `법무·출시 후보 정합성`.
- Pilot marketing policy는 `MARKETING_NOT_USED_IN_PILOT`이다. broad read를 legal 문구로 정당화하지 않는다.

## 검증 상태

- 원격 회차 E2E 판정 기준은 68건(소비자·셀러·드라이버 34건 × chromium·mobile, 새 손님 화면 가지부터. 그 전에는 66건) + 세션 수명주기 12건이다. 손님 결제 시험은 화면에서 만든 주문까지 확정하므로, 이 가지의 결제 대역이 든 API가 스테이징에 있어야 통과한다. 그 앞에서 E2E 프로젝트의 Firestore 인덱스가 빠졌는지 먼저 본다(`docs/specs/ops/mvp-sales-round-e2e-environment.md` 4.1절). 셀러 상품 등록·수정·삭제(`seller-product-lifecycle`)는 원격 Preview에서 통과할 수 없어 뺐다(BACKLOG `SELLER-PRODUCT-E2E-REMOTE-FIREBASE`).
- 최근 run은 GitHub Actions `Round direct E2E` 기록과 각 Release의 E2E run이 소유한다. 2026-11-22 기록: #876 뒤 원격 회차 E2E 3회(run `44932901485`·`44934378626`·`44936097221`)가 세션 12건을 재실행 없이 통과했고, 2026-12-05까지 같은 결과가 이어져 BACKLOG `AUTH-SIGNOUT-SESSION-RESURRECTION-FLAKE`를 닫았다(남는 틈은 그 항목에 기록).
- 운영 배포 대기: 현재 운영 SHA(Latest Release) 뒤 `main`에 병합된 변경은 원격 회차 E2E로 판정하지 않았고 운영에 나가지 않았다(`git log <운영 SHA>..origin/main`). 운영에 나갈 SHA가 바뀌면 그 SHA로 다시 판정한다.
- 과거 run을 현재 release 증거로 확장하지 않는다. 2026-10-10 결제·인증·규칙 재대조의 남은 일 가운데 열린 것은 BACKLOG `PORTONE-CHANNEL-CHECK`·`STORAGE-CORS-APPLY`다(`docs/reports/REPORT_payments_auth_rules_reaudit_20261010.md`).

## 활성 문서

- 라우팅: `docs/README.md`
- 정합성 기준: `docs/DOCUMENT_CONSISTENCY.md`
- 작업 규칙: `AGENTS.md`
- Context router: `docs/PROJECT_MAP.md`
- 상태 SSOT: 이 문서
- 미완료: `docs/BACKLOG.md`
- 재개 지점: 이 문서의 `다음 작업`
- 역사 자료(현재 지시 아님): `docs/plans/HANDOFF_mvp_round_direct_aligo_review_pause.md`, `docs/plans/PLAN_mvp_round_direct_launch_blockers.md`(2026-09-05 snapshot), `docs/archive/memory_archive_20261128.md`(이 문서의 2026-11-28 이전 기록)
- 배포 안전: `docs/plans/PLAN_deployment_safety_guards_20260823.md`
- legal gate: `docs/specs/legal/README.md`

## 승인 경계

명시적 승인 없이 ALIGO 실제 발송/설정, production 환경변수·Firebase·운영 데이터 변경, Railway/Vercel production 배포·rollback, 운영 회차/`salesMode`, 실제 결제·환불을 실행하지 않는다.

## 다음 작업

1. 2027-01-17 첫 회차 오픈 전 판단(사용자, 기한 1/13(수) 18:00 KST — 2026-12-22 결정): 카카오페이 심사가 끝날 때까지 결제 전환과 손님 화면이 바뀌는 배포를 하지 않는다(Q83). 1/13까지 끝나지 않으면 첫 회차를 배송 2/16(화)로 미룬다(2026-12-30 결정). 심사가 끝나면 #829를 병합하고, consumer 채널 키를 먼저 교체한 뒤(먼저 나온 수단만으로 연다 — 2026-12-20 결정, LIVE가 없는 수단의 키는 지운다) 새 손님 화면과 함께 운영 배포한다(런북 §4.3). 이 배포는 그 시점의 `main`을 T2~T4까지 포함해 내고 T4 기능 스위치는 끈 채로 둔다(상품 개편 계획 Q3 예외). 심사용 회차(1/10 21:00 종료)와 계정(2027-02-22까지)을 포함한 조건과 진행은 BACKLOG `PORTONE-CHANNEL-CHECK`가 소유한다. 실결제 1건 시험은 첫 회차를 열기 전 시험용 회차에서 런북 §4.3 절차로 하고(Q75), 기록은 BACKLOG `NEXT` `외부·권한 gate`가 소유한다.
2. **운영 Railway 변수를 바꾸면 검증된 SHA로 곧바로 다시 배포하거나 운영 배포와 함께 넣는다.** 2026-10-08 변수 변경이 Railway 재배포를 일으켜 검증 안 된 `main` HEAD가 나갔고, 곧바로 검증 SHA `f259b433`으로 다시 배포했다.
3. 운영 배포 순서: 검증된 SHA를 지정해 `.github/workflows/production-deploy.yml`로 한다(사용자가 채팅에서 SHA를 지정해 승인한 뒤 dispatch). 같은 SHA 회차 E2E run 확인 → Firestore 인덱스(READY 대기) → API(Railway 또는 Cloud Run, `/health` commit 확인) → 앱(운영 도메인 연결 확인) → Firestore·Storage 규칙 → `post-deploy-smoke`를 한 번에 하고, `scope`로 나눠 낼 수 있다(`work` = API + 판매자·기사 앱, 손님 앱 제외. 표는 런북 §11.1). `approval` 입력은 실행하는 쪽이 고르는 값이고, `production` Environment의 사람 승인(Required reviewers)은 아직 켜지 않았다(BACKLOG `GITHUB-ENVIRONMENT-PROTECTION`). Railway UI "Deploy"는 `main` HEAD를 배포하므로 병합 후 미검증 코드가 나갈 수 있다.
   - 배포 전 데이터 점검은 `Production config check`의 "운영 데이터 점검"으로 한다(런북 §10). 새 복합 인덱스가 READY가 아니면 그 쿼리를 쓰는 API가 실패하고, 규칙이 새 쿼리 조건을 요구하면(예: #469 `dailyCaps` 목록 조회 limit) 그 조건을 보내는 프런트가 규칙보다 먼저 나가야 한다(2026-10-13 `bd159830`에 적용한 원칙).
   - **대기 중인 배포의 조건(2026-12-26 정리, 운영 `8c703592` 뒤의 변경)**. 배포 도구가 지켜 주는 것은 2번과 6번의 순서뿐이고 나머지는 사람이 확인한다.
     1. #1001은 주문을 받는 회차가 없을 때 낸다. 지금 일정으로는 1/10(일) 21:20부터 1/17(일) 10:00(첫 회차 시작)까지다. 심사용 회차는 21:00에 끝나고, 그때까지 만든 결제 대기 예약은 15분 뒤 풀린다.
     2. API가 앱보다 먼저 나간다(#1025·#1026·#1029, 손님 주문 상세의 `refundedAmount`는 #1048, 문구 택은 #1062).
     3. API와 판매자 앱을 함께 낸다(#1003·#1004).
     4. #1018이 나가면 다음 03:00부터 끝난 지 90일 지난 주문의 배송 요청사항이 지워지고 되돌릴 수 없다. 처리방침 개정판(#1020)은 그 뒤에 낸다.
     5. 기능 스위치 `product-detail-restructure`는 끈 채로 둔다.
     6. 되돌릴 때는 앱을 API보다 먼저 되돌린다(런북 §11.2).
     7. 카카오페이 심사 중에는 손님 앱을 내지 않는다(Q83). 스위치를 꺼도 손님 화면이 바뀌는 변경이 `main`에 있다(#1006·#1008·#1011·#1028). 그래서 `all`·`frontends`·`consumer`를 쓰지 않는다.
     8. 문구 택 옵션은 API·판매자 앱·손님 앱이 모두 새 판으로 나간 뒤에만 상품에 등록한다(#1062). 등록했으면 서버나 손님 앱을 되돌리기 전에 상품에서 먼저 뺀다(런북 §5.1·§11.2).
   - **배포 계획(2026-12-26). 실행할 때마다 다시 승인받는다.**
     - 2026-12-26 병합한 알림 #1044, 배포 도구 #1045, 판매자 #1046, 기사 #1047, 주문·결제 #1048과 2026-12-30에 병합한 #1050~#1054·#1056·#1057, 2027-01-01에 병합한 부품 #1060, 라벨 인쇄 #1061, 문구 택 #1062는 아직 운영에 없다. 서버와 판매자·기사 앱은 1/10 배포로, 손님 앱은 그다음 배포로 나간다.
     - 1/10 배포 전: `Production config check`를 한 번 돌린다(승인 필요). "세 앱 운영 버전 조회"가 되는지, "운영 데이터 점검"의 "배포 전" 줄(매장 소유자 줄 포함)이 0건인지 본다(런북 §10).
     - 1/10(일) 21:20 뒤: 두 번에 나눠 낸다(2026-12-30 결정). ① 새 기사 앱을 병합하기 바로 앞의 `main`을 `work`로 내고(API와 판매자·기사 앱), ② 새 기사 앱(오늘 배송표)을 병합한 `main`을 `work-apps`로 낸다. ①이 먼저 있어야 새 기사 앱을 되돌릴 때 쓸 수 있는 버전이 남고, 되돌린 앱이 휴대폰에 남은 배송표를 지운다. 두 SHA 모두 원격 회차 E2E를 통과해야 한다. 심사용 회차를 이어야 하면(1/8에 정함) 그 사이를 비워 이 배포를 먼저 한다.
     - 1/13(수) 18:00: 카카오페이 심사가 끝나지 않았으면 첫 회차를 배송 2/16(화), 주문 2/11(목) 10:00으로 미룬다. 1/19까지 끝난다는 날짜를 받았을 때만 배송 2/2(화)다. 회차 이름의 날짜도 함께 바꾼다.
     - 1/14~1/16(심사가 끝났을 때만): 심사용 회차를 정리한다(런북 §5.5). 결제 키를 Vercel에 먼저 넣고(LIVE가 없는 수단의 키는 지운다) 새 손님 화면(#1000)과 #829를 `all`로 함께 낸 뒤 실결제 1건을 시험한다(§4.3). 이어서 사진 → 상품 글 → 회차 저장 순서로 입력한다(§5.1).
     - 1/17(일) 10:00: 첫 회차 주문 시작. 그 뒤 1/26 배송이 끝날 때까지 `main`에는 수정만 병합한다.
     - 1/26 배송 뒤: 회차 뒤처리의 서버 고침을 1/28(목)까지 낸다. 새 판매자·관리자 화면(#1002)은 그 뒤에 낸다.
4. 열린 사용자·운영 작업은 BACKLOG가 소유한다: `PORTONE-CHANNEL-CHECK`, `STORAGE-CORS-APPLY`(`cors.json` 미적용), `DEAR-ORCHID-OWNER-PHONE`, `CONSUMER-UX-AUDIT-FOLLOWUPS`(C-01 실기기).
5. 배포 뒤 확인 기록이 없는 항목(사용자, 운영 읽기 전용, 2026-10-13 배포분):
   - `bd159830`: 첫 cron 실행 때 운영 Firestore에 `jobLeases` 문서 2개가 생겼는지(#491, 일일 운영 요약·보관 파기를 하루 1회로 제한. 아침 운영 요약 자체는 2026-10-24 도착, BACKLOG `OPS-ALERTING`). 상품 문구 생성이 `@google/genai` SDK로 바뀌었으므로(#493) 판매자 앱에서 한 번 생성해 실제 응답을 보고, Railway 운영 변수에 `GOOGLE_GEMINI_BASE_URL`이 없는지 본다(SDK가 이 값을 읽으면 호출 주소가 바뀐다).
   - `098affbc`: Railway HTTP 로그의 요청자 IP가 실제 클라이언트 IP인지 1회(#404), 판매자·기사 앱 firebase-token 정상(#488), 판매자 앱 운영 기록 해결·초대 화면(#510·#512), 소비자 상품 상세 `/products/<id>`(`?round=` 포함)와 링크 미리보기 메타데이터(#509).
   - `032b221a`: 판매자 앱 관리자 초대 화면에서 이메일 입력 후 발급(#518).
   - 선택 환경 변수 `KAKAO_APP_ID`의 운영 설정 여부(없으면 카카오 토큰 앱 확인을 건너뛰고 경고 로그, `apps/api/src/auth/kakao.client.ts`).
   - `OPS_TELEGRAM_BOT_TOKEN`·`OPS_TELEGRAM_CHAT_ID`는 미확인이 아니다. 2026-10-24 Railway 운영과 GitHub Actions 비밀값에 넣었고 같은 날 08:30 KST 아침 운영 요약이 텔레그램에 실제로 도착했다(BACKLOG `OPS-ALERTING`).
