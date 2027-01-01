<!-- Language: ko -->

# Railway 장애 때 API를 Cloud Run 예비 서버로 대피하기 — 비상 순서

> 작성: 2026-10-23 · 갱신: 2026-10-30 · 상태: **예비 서버 있음, 리허설(P5) 완료 — 주소 바꾸기부터 세 앱 새 빌드 READY까지 약 9분이라 30분 순서는 지킬 수 있다. 새 빌드는 Vercel Redeploy 체크 해제, API `skipIgnoreBuildStep=1`, 또는 이 쿼리를 보내는 배포 도구 `--require-build=true`로 강제한다(도구 경로는 운영에서 아직 실행해 보지 않음)** · 결정: 사용자 확정(2026-10-23 채팅, 아래 "함께 정한 것")
> **쓸 수 있는 때**: 세 앱이 Railway 주소(`api-production-13e7.up.railway.app`)를 쓰는 동안. 그리고 Cloud Run 운영 예비 서버가 만들어진 뒤(`api-hosting-cloud-run-plan.md` C5)부터.
> **함께 볼 문서**
> - 계획된 이전(C1~C8)·비용·목표 구성의 정본: `api-hosting-cloud-run-plan.md`
> - Cloud Run 명령 절차: `api-cloud-run-runbook.md`(다른 세션이 작성 중)
>
> 이 문서는 그 계획에 없는 **갑작스러운 장애 때의 순서**만 맡는다.
> 이 문서에 순서가 적혀 있어도 운영 변경 승인은 아니다. 대피는 그때 사용자가 채팅으로 승인한다.

---

## 업무 요약

### 왜 필요한가

- 2026-10-21 07:24 UTC부터 Railway가 전체 장애를 냈다("Builds are temporarily paused", 이어서 Major Outage).
  - 운영 API는 계속 돌았다.
  - 하지만 새 배포·변수 변경·재시작이 하루 넘게 막혔다.
- 2026-05-19에는 Railway 전체가 약 8시간 멈췄다(`api-hosting-cloud-run-plan.md`).
- 지금은 Railway가 멈추면 쇼핑몰 서버를 돌릴 다른 곳이 없다.

### 함께 정한 것 (2026-10-23)

1. **언제 옮기나**: 손님이 주문·결제를 못 하는 상태가 **30분 넘게** 이어질 때만 옮긴다.
   - 10/21처럼 쇼핑몰은 돌고 배포만 막힌 경우에는 옮기지 않고 기다린다.
   - 옮기는 작업 자체가 새 사고를 낼 수 있어서다.
2. **어디로**: 구글 Cloud Run 서울. Firebase와 같은 구글 계정·같은 결제라 새로 가입할 회사가 없다. 이전 계획의 목적지와도 같다.
3. **평소 준비**: 운영 배포 때마다 예비 서버에도 **같은 버전을 꺼진 채로** 올려 둔다.
   - 장애 때 옛날 버전이 켜지는 일을 막는다.
   - 배포 도구 변경은 이전 계획 C4 범위다. 아래 "평소에 해 둘 일" P2.
4. **주소 바꾸기**: 장애 때 세 앱(손님·판매자·기사)의 API 주소를 예비 서버 주소(`…run.app`)로 바꿔 다시 올린다.
   - 결제 알림(PortOne 웹훅) 주소도 바꾼다.
   - 평소 드는 돈은 없다.
   - 서울 Cloud Run에는 간단한 도메인 연결이 없다. 우회하면 인증서 발급에 15분~24시간이 걸려 30분을 지킬 수 없다.
5. **자동 일(정기 작업)**: 대피할 때는 **끈 채로** 손님 주문부터 살린다. Railway 서버가 확실히 멈춘 것을 확인한 뒤에 켠다.
6. **대기 비용**(2026-10-28 사용자 결정): 평소 예비 서버는 최소 0대·CPU 요청 때만으로 둬 고정비를 없앤다. 대피할 때만 손님 트래픽을 받을 설정(최소 1대·CPU 항상 할당)으로 올린다.

### 하지 않는 것

- 데이터 옮기기. 데이터는 Firestore에 그대로 있다. 서버만 바꾼다.
- 전환(C7) 뒤의 장애 대비. 전환 뒤에는 Cloud Run이 운영이고 주소가 `api.greenlove.co.kr`(구글 외부 부하분산기)로 바뀐다(`platform-modernization-plan.md`). 그때 이 문서를 다시 쓴다(아래 "전환 뒤").
- Railway Pro 전환. Railway 전체가 멈추는 장애는 막지 못한다.

---

## 지금 Railway에 기대는 것 (2026-10-23 `main` `5bff5576` 기준)

### 서버

| 무엇 | 지금 |
|---|---|
| 운영 API | Railway production, 1대, `us-west2`, `Dockerfile` 빌드 |
| 운영 API 주소 | `https://api-production-13e7.up.railway.app` (Railway 기본 주소) |
| 시험(staging) API | Railway staging. `main`에서 자동 배포. 회차 E2E·Preview가 사용 |
| 헬스 확인 | `GET /health`. Firestore 문서 1건을 읽어 실패하면 503. 배포 커밋은 `GREENHUB_COMMIT_SHA`, 없으면 `RAILWAY_GIT_COMMIT_SHA` |
| 가동 확인 | 외부 가동 확인 서비스(사용자가 가입, 아직 없음)가 주 장치다. `.github/workflows/uptime.yml`은 GitHub 예약이 몇 시간씩 늦을 수 있어 예비다(`ops-alerts.md` §2.1) |
| 운영 배포 | `production-deploy.yml` → `scripts/release/production-deploy.mjs railway` |

### 알림톡·문자 고정 IP

- ALIGO는 등록된 IP의 호출만 받는다.
- Railway 송신 IP는 재배포마다 바뀐다. 그래서 운영은 Fixie 고정 IP 프록시(`ALIGO_OUTBOUND_PROXY_URL`)를 거친다.
- **Fixie는 어디서 호출하든 같은 IP로 나간다.** 대피 때 Cloud Run에 같은 값을 넣으면 ALIGO를 따로 고치지 않아도 된다.
- 이전 계획은 C5에서 Cloud NAT 고정 IP를 ALIGO에 추가하고, Fixie는 C8까지 둔다.

### 정기 작업 (모두 API 프로세스 안에서 돈다. `GREENHUB_SCHEDULES_ENABLED=false`면 꺼짐)

| 시각(KST) | 일 | 두 서버가 함께 돌 때 |
|---|---|---|
| 매분 | 결제 안 된 주문 15분 뒤 풀기(`PaymentsService.cleanupPendingOrders`) | **실행 lease 없음.** 같은 프로세스 안 중복만 막는다. 두 서버 동시 실행 안전성은 확인 안 됨 |
| 매분 | 공동구매 마감 확정·취소 | 처리 직전 트랜잭션 lease |
| 10분마다 | 공동구매 마감 2시간 전 알림 | lease 없음(두 번 갈 수 있음) |
| 03:00 | 보관 기한 지난 개인정보 파기(알림 기록 90일, 찾는 상품 제안 180일, 끝난 주문의 배송 요청사항 90일 포함) | `jobLeases` 하루 1회 |
| 03:20 | 입점 문의 파기 | `jobLeases` 하루 1회 |
| 04:00 | 정산 확정(pending → confirmed) | lease 없음. 건별로 아직 pending인지 보고 바꾼다 |
| 08:30 | 운영 아침 요약(텔레그램) | `jobLeases` 하루 1회 |

### 환경 변수 (이름만. 값은 Railway production에만 있다)

- **필수·운영 동작**: `NODE_ENV`, `PORT`, `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_STORAGE_BUCKET`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `CORS_ORIGIN`, `CORS_ALLOW_VERCEL_PREVIEWS`, `TRUST_PROXY_HOPS`, `GREENHUB_SCHEDULES_ENABLED`, `GREENHUB_FEATURES`, `PLATFORM_FEE_RATE`, `SETTLEMENT_CONFIRM_DELAY_DAYS`
- **결제**: `PORTONE_V2_SECRET`, `PORTONE_WEBHOOK_SECRET`, `PORTONE_STORE_ID`(결제 확정 때 PortOne 상점과 비교한다. 틀리면 결제가 확정되지 않고 멈추고, 비면 비교만 건너뛴다. 운영 설정 점검도 확인)
- **알림**: `ALIGO_API_KEY`, `ALIGO_USER_ID`, `ALIGO_SENDER_KEY`, `ALIGO_SENDER_PHONE`, `ALIGO_TEMPLATE_CODES_JSON`, `ALIGO_OUTBOUND_PROXY_URL`, `OPS_TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID`
- **기타 외부**: `KAKAO_ADMIN_KEY`, `KAKAO_APP_ID`, `GEMINI_API_KEY`
- **배포 환경 표식**: Railway가 넣는 `RAILWAY_ENVIRONMENT_NAME`·`RAILWAY_GIT_COMMIT_SHA`
  - Cloud Run에는 대신 `GREENHUB_ENVIRONMENT_NAME=production`, `GREENHUB_COMMIT_SHA=<SHA>`를 넣는다(#605 C1).
  - Railway 밖에서는 `TRUST_PROXY_HOPS`가 없으면 기동하지 않는다.
- 운영에 있으면 안 되는 것: `GOOGLE_GEMINI_BASE_URL`, `ROUND_DIRECT_E2E_*`, `GREENHUB_LOCAL_*`, 에뮬레이터 주소

### 세 앱(Vercel)이 API를 찾는 법

- 세 앱 모두 `NEXT_PUBLIC_API_URL` 하나로 API 주소를 정한다.
  - 이 값은 **빌드할 때 화면 코드와 보안 정책(CSP `connect-src`)에 박힌다.**
  - 그래서 값만 바꾸면 안 되고, 다시 빌드해야 반영된다.
- **함정**: 같은 커밋으로 다시 배포하면 빌드 생략 규칙(`scripts/vercel/ignore-build.mjs`)이 "바뀐 것 없음"으로 보고 빌드를 취소한다.
  - `production-deploy.mjs vercel`은 이 취소를 `skipped`로 기록하고 성공으로 끝난다.
  - 즉 **새 주소가 반영되지 않았는데 성공처럼 보인다.**
  - 대피 때는 생략 규칙을 건너뛰고 다시 배포한다. P5(2026-10-29)에서 확인한 방법은 둘이다.
    - **Vercel 화면**: 배포 상세 `…` → Redeploy → "Use project's Ignore Build Step" 체크를 끈다(기본은 켜져 있다). 켠 채로 누르면 2초 만에 CANCELED된다. 누를 때 Vercel이 **이메일 코드 재인증**을 요구할 수 있다(P5에서 약 1분).
    - **API**: 화면이 보내는 요청과 같다. `POST /v13/deployments?forceNew=1&skipIgnoreBuildStep=1`에 본문 `{"deploymentId":"<기존 배포 ID>","name":"<프로젝트>","meta":{"action":"redeploy"}}`. 기존 배포 대신 `gitSource`(브랜치·SHA)로 새로 만들 때도 같은 쿼리로 생략이 꺼진다. 빌드 로그에 "Ignore Build Step was explicitly skipped for this deployment."가 찍힌다.
  - `production-deploy.mjs vercel --require-build=true`는 `gitSource` 생성 요청에 이 쿼리를 붙여 생략 규칙을 건너뛰고, 그래도 생략되면 실패로 멈춘다. `--require-build` 없는 평소 배포는 생략 규칙을 그대로 따른다. `Production deploy` workflow에서는 `rebuild` 입력을 켜면 같은 옵션을 넘긴다. 이 도구 경로는 운영에서 아직 실행해 보지 않았다(쿼리 동작은 P5 Preview에서 API로 확인).
  - 세 앱 빌드는 한 번에 하나씩 돈다. P5에서 세 앱이 모두 READY 되기까지 약 6분(캐시 없이 앱당 1분 30초~2분 45초).
- API의 CORS는 세 앱 주소(`greenlove.co.kr`, `seller.`, `driver.`)를 허용한다. API 주소가 바뀌어도 CORS 값은 그대로다.

### 그 밖에 API 주소가 들어 있는 곳

- PortOne 콘솔의 결제 웹훅 주소(`…/payments/webhook/portone`)
- 운영 API 호스트 차단 목록(E2E·점검 도구가 운영을 건드리지 않게 막는 목록). Cloud Run 운영 주소 추가는 C4 범위다.
- `docs/URLS.md`, `uptime.yml`, 외부 가동 확인 서비스, `post-deploy-smoke`

---

## 피난처 비교 (2026-10-23 조사, 금액은 대략이라 결정 전에 다시 확인)

| 후보 | 좋은 점 | 걸리는 점 |
|---|---|---|
| **Cloud Run 서울 (선택)** | 같은 구글 계정·결제, 서울, 이전 계획과 목적지가 같아 준비가 겹친다. 꺼 두면 거의 0원 | 정기 작업을 돌리려면 1대 상시(CPU 항상 할당) 비용. 구글이 멈추면 Firestore와 같이 멈춘다(어차피 서비스도 멈춤) |
| Fly.io | 구글과 완전히 별개. 고정 송신 IP 월 약 $3.6 | 새 회사 가입·카드·청구서가 하나 는다 |
| Render | Railway와 화면이 비슷하다 | 고정 IP 묶음 월 $100. 서울 지역이 없다 |
| Railway Pro | 고정 IP 무료(공유 IP), 월 $20 | 같은 회사라 전체 장애를 막지 못한다 |

ALIGO 고정 IP는 Fixie로 어디서든 해결되므로 선택을 가르지 않았다. Cloud Run 정확한 월 비용은 이전 계획 C2에서 GCP 가격 계산기로 적는다.

---

## 언제 옮기나 — 판단 기준

**옮긴다**: 아래 둘이 모두 맞을 때. 그리고 사용자가 채팅으로 "대피해"라고 승인할 때.

1. 손님이 주문·결제를 못 한다. 다음 중 하나로 확인한다.
   - 운영 `/health`가 응답 없음·5xx
   - 손님 앱 로그인·장바구니·결제 화면 오류
   - 외부 가동 확인을 켜기 전에는 멈춘 것을 늦게 알 수 있다. 알게 된 때가 아니라 실제로 멈춘 때부터 센다(Railway 로그·상태 페이지로 확인).
2. 그 상태가 **30분 넘게** 이어지고, Railway 상태 페이지(status.railway.com)에 복구 시각이 없다.

**옮기지 않는다**

- 쇼핑몰은 정상이고 배포·변수 변경·재시작만 막힌 경우(10/21 사례). Railway 회복을 기다린다.
- 급한 수정이 있어도 마찬가지다.
- Firestore·Firebase Auth·Vercel 쪽 장애. 서버를 옮겨도 낫지 않는다. `/health` 503 본문에 `firestore: error`가 있으면 Firestore 쪽이다.

---

## 30분 대피 순서

시작 조건: 예비 서버가 있고(P1), 마지막 운영 배포와 같은 SHA다(P2). 걸리는 시간은 대략이다.

| 시점 | 할 일 | 누가 | 확인 |
|---|---|---|---|
| 0분 | 판단 기준 확인, 사용자 승인 | 사용자 | 채팅에 승인 문구 |
| ~5분 | 예비 서버를 **정기 작업 끈 채로**(`GREENHUB_SCHEDULES_ENABLED=false`) 손님 트래픽을 받을 설정으로 올린다: `gcloud run services update greenhub-api --project=green-e4fe3 --region=asia-northeast3 --min-instances=1 --no-cpu-throttling`. **CPU 항상 할당이 필요하다**: 주문 상태 알림톡(`OrderNoticeDispatcher`)과 새 주문 운영 알림은 응답을 보낸 뒤에 보내므로, CPU를 요청 때만 쓰면 밀리거나 멈춘다 | Claude(명령)·사용자(GCP 승인) | 예비 서버 `/health` 200, `commit`이 마지막 운영 SHA, `describe`의 최소 1대·CPU 항상 할당 |
| ~8분 | 예비 서버 CORS preflight를 세 앱 주소로 확인 | Claude | 세 주소 모두 허용 헤더 |
| ~10분 | 세 앱 Vercel production `NEXT_PUBLIC_API_URL`을 예비 서버 주소로 바꾼다 | 사용자(또는 승인 뒤 Claude) | Vercel 화면에서 값 확인 |
| ~20분 | 세 앱을 각자 지금 운영 SHA로(범위를 나눠 배포했으면 앱마다 다르다, 회차 런북 §11.1) **빌드 생략 없이** 다시 배포한다(위 "함정"). `production-deploy.mjs vercel --require-build=true`(앱마다 한 번, `skipIgnoreBuildStep=1`을 보낸다)로 하거나, Vercel 화면 Redeploy에서 "Use project's Ignore Build Step"을 끄거나, API에 `skipIgnoreBuildStep=1`을 붙인다. 세 앱 빌드에 약 6분 | 사용자(또는 승인 뒤 Claude) | 세 배포 모두 READY, 빌드 로그에 "Ignore Build Step was explicitly skipped". CANCELED·skipped면 실패로 본다 |
| ~22분 | PortOne 콘솔 결제 웹훅 주소를 예비 서버 주소로 바꾼다 | 사용자 | 콘솔 저장 화면 |
| ~25분 | 운영 확인: `post-deploy-smoke`를 예비 서버 대상으로, 세 앱 로그인·상품·장바구니 화면, 비인증 API 401 | Claude | 전부 통과 |
| ~30분 | 텔레그램·채팅으로 "대피 완료, 정기 작업은 꺼짐" 기록 | Claude | `docs/memory.md` 기록은 장애 종료 뒤 |

주의

- Railway 변수·배포는 건드리지 않는다. 장애 중에는 바꿀 수 없다. 회복된 뒤 자동 재배포가 검증 안 된 `main`을 내보낼 수 있다(2026-10-08 교훈).
- 대피 중에는 새 코드 배포를 하지 않는다. 고칠 것이 있으면 예비 서버 배포 방식(C4)으로 따로 승인받는다.

### 정기 작업 켜기 — Railway가 멈춘 것을 확인한 뒤

켜는 조건은 둘 중 하나다.

- Railway 화면·상태 페이지에서 운영 서비스가 멈췄거나 지워진 것을 확인
- Railway 운영 로그에 정기 작업 기록(`[PaymentsScheduler]` 등)이 30분 넘게 없음

조건이 맞으면 둘 중 하나로 켠다.

- **A. 예약 호출(권장)**: 예비 서버 이미지에 #676(`49db8a2`) 이후 코드가 있고 Cloud Scheduler 작업이 미리 만들어져 있을 때(P8). `api-cloud-run-runbook.md` R12의 2단계(두 변수 넣기·작업 `resume`)를 한다. `GREENHUB_SCHEDULES_ENABLED`는 `false` 그대로 둔다.
- **B. 서버 안 정기 작업**: A가 준비되지 않았을 때. `GREENHUB_SCHEDULES_ENABLED=true`로 다시 배포한다. 위 ~5분 단계의 최소 1대·CPU 항상 할당이 그대로여야 매분 작업이 돈다.

확인할 것:

- 다음 매분 정리 로그
- 다음 날 08:30 아침 요약
- `jobLeases` 문서의 보유자가 예비 서버

켜기 전까지 생기는 일:

- 결제 안 된 주문의 수량이 늦게 풀린다(15분 → 켤 때까지).
- 04:00 정산 확정이 하루 밀릴 수 있다.
- 결제가 끝난 주문은 웹훅으로 그대로 확정된다(웹훅 주소를 바꾼 경우).

### 되돌리기 — Railway가 회복된 뒤

1. Railway 운영이 장애 전 SHA로 정상인지 `/health`로 확인한다.
   - 회복 중 자동 재배포로 다른 SHA가 나갔으면 검증 SHA로 다시 배포한다.
2. **예비 서버 정기 작업을 먼저 끈다.** A였으면 Cloud Scheduler 작업을 모두 `pause`하고, B였으면 `GREENHUB_SCHEDULES_ENABLED=false`로 다시 배포한다.
   - 이때 Railway 정기 작업은 켜져 있다.
   - 몇 분간 두 서버가 함께 돌 수 있으니, 예비 서버를 끄고 나서 세 앱 주소를 되돌린다.
3. 세 앱 `NEXT_PUBLIC_API_URL`을 Railway 주소로 되돌리고, 빌드 생략 없이 다시 배포한다.
4. PortOne 웹훅 주소를 Railway 주소로 되돌린다.
5. 예비 서버를 대기 상태로 돌린다: `--min-instances=0 --cpu-throttling`. A였으면 R12의 두 변수도 지운다(`--remove-env-vars=GREENHUB_SCHEDULER_INVOKER_EMAIL,GREENHUB_SCHEDULER_AUDIENCE`). `post-deploy-smoke`를 Railway 대상으로 다시 실행한다.
6. `docs/memory.md`에 장애·대피·복귀 시각과 배포 ID를 남긴다.

데이터는 계속 같은 Firestore라 되돌릴 데이터는 없다. 다만 대피 중 예비 서버에서 처리된 주문·알림은 그대로 남는다.

---

## 평소에 해 둘 일

| # | 할 일 | 맡는 곳 | 상태 |
|---|---|---|---|
| P1 | 운영 예비 서버(Cloud Run 서울, 정기 작업 꺼짐)와 운영 비밀값(Secret Manager) | 이전 계획 C2·C5(사용자 승인) | 완료(2026-10-24, `api-cloud-run-runbook.md` R6·R9). 대기 설정을 최소 0대·CPU 요청 때만으로 낮춤도 완료(2026-10-29, #678) |
| P2 | 운영 배포 때마다 예비 서버에도 같은 SHA를 꺼진 채로 배포(트래픽 없음, 최소 0대). 운영 Railway 배포 성공 뒤에 한다 | 이전 계획 C4(`production-deploy.mjs`·`.yml`) | 구현됨(Railway 배포 뒤 같은 SHA로 예비 서버 배포, 실패해도 운영 배포는 계속). 10/24~10/27 배포는 새 리비전이 Ready 되기 전에 판정해 트래픽을 옮기지 못했고 #672(2026-10-28)로 고쳤다. **다음 운영 배포에서 예비 서버가 그 SHA로 응답하는지 확인한다** |
| P3 | **Railway 운영 변수를 바꿀 때 예비 서버 비밀값도 같이 바꾼다**(텔레그램·ALIGO·PortOne 등). 어긋나면 대피 때 알림·결제가 깨진다 | 사용자(운영 변수 변경 절차) | 규칙 |
| P4 | ALIGO 호출: 예비 서버에도 Fixie 값(`ALIGO_OUTBOUND_PROXY_URL`)을 넣어 둔다. Cloud NAT IP를 ALIGO에 추가하면 그 경로도 쓸 수 있다 | 이전 계획 C5 | 완료(2026-10-24, R6에서 Fixie 값을 비밀값으로 옮김, R7 고정 IP를 ALIGO에 추가) |
| P5 | **리허설 1회**(시험 환경): 시험용 Cloud Run 대상으로 Preview 세 앱 주소를 바꿔 다시 배포하고 로그인·주문 화면 확인. Vercel "Ignored Build Step 끄고 Redeploy"가 실제로 빌드하는지 함께 확인 | 이전 계획 C3에 묶어서 | 완료(2026-10-29, 아래 "P5 리허설 결과"). 로그인 완료와 주문은 Preview가 Kakao 로그인 완료를 지원하지 않아 인증 화면 진입까지만 봤다 |
| P6 | 장애 때 쓸 열쇠가 Railway 밖에 있는지 확인: Vercel 운영 토큰, PortOne 콘솔 로그인, GCP 배포 권한(WIF) | 사용자 | 확인 필요 |
| P7 | 결제 안 된 주문 정리(매분)를 두 서버가 함께 돌려도 안전한지 확인. 안전하면 "정기 작업 켜기" 조건을 풀 수 있다 | 별도 작업(이전 계획 "여러 대 자동 확장"과 같은 확인) | 미착수 |
| P8 | "정기 작업 켜기" A를 쓸 수 있게 Cloud Scheduler 작업 11개를 미리 만들어 멈춰 둔다(`api-cloud-run-runbook.md` R12 1단계) | 사용자 승인(GCP) | 미착수. 그 전까지는 B로 켠다 |

DNS(가비아)는 이 순서에서 바꾸지 않는다. CORS도 바꿀 것이 없다.

---

## 전환(C7) 뒤

- 전환 뒤에는 운영이 Cloud Run이다. 세 앱 주소는 `api.greenlove.co.kr`(구글 외부 부하분산기)이다.
- 그때부터 이 문서의 순서는 맞지 않는다.
- 첫 회차(11/10)까지 Railway로 되돌리는 법은 이전 계획 C7 "되돌리기"를 따른다.
- 그 뒤의 장애 대비(부하분산기 뒤 예비 대상, 다른 리전 등)는 전환 때 이 문서를 다시 써서 정한다.

## P5 리허설 결과 (2026-10-29, 시험 환경)

대상: `main` `02039a82`를 리허설 브랜치로 올린 세 앱 Preview → 시험 Cloud Run `greenhub-api-staging`. 끝난 뒤 브랜치 한정 env와 브랜치는 지웠고, 운영·공통 Preview 값이 처음과 같음을 다시 읽어 확인했다.

| 질문 | 답 |
|---|---|
| 1. Redeploy에서 생략 규칙을 끄면 같은 SHA도 빌드하나 | **한다.** 켠 채로(기본값) Redeploy한 consumer는 생략 규칙이 `files=0`으로 SKIP해 2초 만에 CANCELED. 끄면 세 앱 모두 BUILDING → READY. 화면 체크 해제 = API `skipIgnoreBuildStep=1`(위 "함정") |
| 2. 새 주소가 화면 코드와 CSP에 들어가나 | **들어간다.** 세 앱 모두 `connect-src`(Report-Only 정책)와 JS 묶음에 run.app 주소가 있고 Railway 주소는 없다 |
| 3. 세 앱이 Cloud Run 상대로 뜨고 API가 되나 | **된다.** consumer 상품 목록·상세·장바구니에서 API 7건 모두 run.app 200, CORS 오류 없음. 세 앱 비인증 `/auth/me` 401. 세 앱 로그인 버튼이 Kakao 인증 화면(돌아올 주소 = 각 Preview)으로 간다 |

걸린 시간(UTC)

| 단계 | 시간 |
|---|---|
| 시험 서버 이미지 갱신(`747808af`, 리비전 `00004`) | 23초. 최소 0대라 첫 `/health`는 약 12초 |
| 브랜치 한정 `NEXT_PUBLIC_API_URL` 세 앱 추가(API) | 몇 초 |
| 대조 Redeploy(재인증 포함) | 클릭 06:23:12 → 재인증 뒤 생성 06:24:25 → CANCELED 06:24:28 |
| 본 Redeploy 세 앱 | 06:25:19 → consumer 06:28:06, seller 06:29:54, driver 06:31:21(약 6분, 한 번에 한 빌드) |
| 화면·CSP·JS·CORS 확인 | 약 6분(빌드와 겹침) |
| 주소 바꾸기부터 마지막 확인까지 | 약 12분(대조 실험 2분 포함) |

그 밖에 알게 된 것

- 세 앱 `vercel.json`은 Git 자동 배포가 꺼져 있다(`git.deploymentEnabled: false`). 브랜치를 push해도 Preview가 생기지 않아 API(`gitSource`)로 만들었다. 새 브랜치 첫 배포는 비교 기준(`VERCEL_GIT_PREVIOUS_SHA`)이 없어 생략 규칙이 BUILD로 열린다.
- 시험 서버는 `GREENHUB_ENVIRONMENT_NAME=staging`이라 `CORS_ALLOW_VERCEL_PREVIEWS` 없이도 팀 Preview 주소를 허용한다. 긴 브랜치 이름은 Vercel이 `…-git-rehearsal-fai-4693f7-…`처럼 줄여도 허용 규칙에 맞는다.
- Preview는 Vercel 로그인 보호가 있어, 확인은 팀 계정으로 로그인한 브라우저에서 했다(보호 우회 없음).
- 운영에서 실제로 바꿀 PortOne 웹훅·운영 env·예비 서버 최소 1대 올리기는 리허설 범위 밖이라 해 보지 않았다.

## 열린 질문

- P7 결과에 따라 정기 작업 켜기 조건을 바꿀지
- 예비 서버 대기 비용 실측(이전 계획 C2)

## 근거

- 서울 Cloud Run 도메인 연결 미지원, 인증서 15분~24시간: Google Cloud "Mapping custom domains" 문서(2026-10-23 조회)
- Vercel Redeploy에서 Ignored Build Step 끄기: Vercel "Git settings" 문서(2026-10-23 조회), 실제 동작·요청 형태는 P5 리허설(2026-10-29) 실측
- Fly.io·Render·Railway 고정 IP 가격: 각 사 문서·변경 기록과 제3자 정리(2026-10-23 조회, 확인 필요)
