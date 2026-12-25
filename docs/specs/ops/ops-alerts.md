# 운영 알림(휴대폰)

> **상태**: Current (2026-10-09 사용자 결정, 2026-12-24 Q58로 처리할 화면 링크·고객 취소·배송 보류를 더함)
> **코드**: `apps/api/src/ops-alerts/`, `.github/workflows/uptime.yml`

운영자 휴대폰으로 장애와 확인할 일을 바로 받는다. 고객 알림톡(알리고)과 다른 경로인 **텔레그램 봇**을 쓴다. 그래서 알리고 잔액·허용 IP 문제처럼 알림톡 자체가 막힌 상황도 알릴 수 있다.

## 1. 무엇이 오나

| 알림 | 출처 | 수준 | 여는 화면 |
|---|---|---|---|
| 새 주문·공동구매 참여(결제 확정 시 한 주문에 한 번). 회차 이름·상품명과 수량·결제 금액만 싣는다 | API `PaymentFinalizationService` | 🟢 정보 | 주문 상세 |
| 고객 취소(고객이 스스로 취소해 환불까지 끝났을 때 한 번). 주문번호·상품명과 수량·환불 금액만 싣는다 | API `OrderOpsAlertsService` | 🟢 정보 | 주문 상세 |
| 배송 보류(기사가 보류했을 때 보류마다 한 번). 주문번호·사유 유형·상품명과 수량만 싣는다 | API `OrderOpsAlertsService` | 주의 | 주문 상세 |
| 운영 확인 기록이 새로 열림(결제 조회 실패, 환불 실패, 고객 안내 실패, 배송 사진 확인 등) | API `OperationIssueWriterService` | 기록의 severity(긴급·주의) | 주문 상세, 주문이 없으면 운영 확인 |
| 알림톡 발송 막힘(잔액 부족, 허용 IP 아님, 인증 실패, 발신번호 미등록) | API `NotificationsService` | 긴급, 같은 사유는 1시간에 한 번 | 운영 확인 |
| 고객 상태 알림 발송 예외(주문 상태 변경은 끝났고 응답 뒤 알림 처리가 다시 시도해도 예외로 끝남). 주문 id·전이·오류 종류만 싣는다 | API `OrderNoticeDispatcher` | 주의, 같은 주문·전이는 30분에 한 번 | 주문 상세 |
| 회원 탈퇴 카카오 연결 끊기 실패(탈퇴 처리는 끝남) | API `AuthService` | 주의, 같은 사유는 30분에 한 번 | 어드민 고객 목록 |
| 아침 운영 요약 08:30 KST(열린 운영 기록, 20분 넘은 결제 대기, 배송 보류, 지급 대기 정산, 지급 보류) | API `OpsDigestService` | 이상 없으면 🟢 | 일이 있는 화면만(운영 확인, 주문 목록, 어드민 정산). 없으면 홈 |
| 서버 오류(5xx 응답, 의도된 503 제외). 메서드·경로 패턴·오류 이름만 싣는다 | API `FirestoreRetryableErrorFilter` | 긴급, 같은 경로·오류는 30분에 한 번 | 운영 확인 |
| 서비스 응답 이상(API `/health`(Firestore 읽기 확인 포함), 소비자 홈, 판매자·기사 로그인) | GitHub `uptime.yml`, 15분마다 | 긴급 | GitHub 실행 기록 |

- 알림에는 고객 이름·전화·주소·요청사항을 싣지 않는다. 고객이 적은 취소 사유와 기사가 직접 적은 보류 사유(`reasonMessage`)도 싣지 않는다. 처리는 판매자 앱 "운영 확인"과 주문 화면에서 한다.
- 같은 운영 기록이 매분 합쳐질 때는 다시 보내지 않는다. 해결 뒤 다시 열리면 보낸다.
- 운영이 아닌 Railway 환경에서 오면 제목에 환경 이름이 붙는다.

### 1.1 링크

- API가 보내는 알림은 끝에 `주문 보기: https://seller…/orders/<주문 ID>`처럼 처리할 화면 주소를 싣는다. 화면 목록은 `apps/api/src/ops-alerts/ops-alert-links.ts`가 소유하고, 그 화면이 판매자 앱에 실제로 있는지 `ops-alert.spec.ts`가 확인한다. 화면 주소를 바꾸면 이미 보낸 알림의 링크도 끊긴다.
- 판매자 앱 주소는 새 변수 없이 API의 `CORS_ORIGIN`에 적힌 https `seller.` 주소를 쓴다. 없거나 둘 이상이면 링크 없이 보낸다.
- 로그인하지 않았으면 로그인 뒤 그 화면으로 돌아온다. 가게가 연결되지 않은 순수 관리자 계정은 주문·운영 확인 화면 대신 관리자 콘솔로 간다.

### 1.2 고객 취소·배송 보류

- 고객 취소는 고객의 취소 요청(`PATCH …/orders/:orderId/cancel`)이 환불까지 끝낸 경우만 알린다. 판매자 취소, 회차 취소, 관리자 환불, 배송 후 환불, 공동구매 미달 취소, 결제 시간 초과는 알리지 않는다. 결제하지 않은 주문의 취소도 알리지 않는다. 환불 금액은 환불된 본 결제와 재배송비의 합이다.
- 고객의 취소가 중간에 실패하면 알리지 않는다(환불 실패는 운영 확인 알림이 따로 온다). 고객이 다시 취소해 끝나면 그때 한 번 알리고, 판매자나 관리자가 이어서 끝내면 고객 취소 알림은 오지 않는다.
- 배송 보류는 기사가 한 보류만 알린다. 판매자·관리자가 직접 한 보류는 알리지 않는다. 재배송 뒤 다시 보류하면 새로 알린다.
- 두 알림 모두 주문 상태가 커밋된 뒤에 보내고 응답을 기다리게 하지 않는다. 전송이 실패해도 취소·환불·보류 결과는 그대로이고, 다시 보내지 않는다(서버 경고 로그만 남는다).

### 1.3 아침 요약의 정산

- "지급 대기 정산"은 지급할 돈만 센다. 결제사 취소·분쟁 확인(`PROVIDER_REVERSAL_DETECTED`)이 열려 있는 정산은 빼고, 있으면 "지급 보류 n건 · n원"을 따로 쓴다. 어드민 정산 화면의 `holdReason`·가게 합계와 같은 기준이다.

## 2. 켜는 방법(한 번)

1. 텔레그램에서 `@BotFather`에게 `/newbot`을 보내 봇을 만들고 토큰을 받는다.
2. 만든 봇과 대화를 열어 아무 메시지나 보낸다.
3. 브라우저에서 `https://api.telegram.org/bot<토큰>/getUpdates`를 열어 `"chat":{"id": ...}` 숫자를 확인한다(이것이 채팅 ID).
4. Railway **production** API 서비스 변수에 `OPS_TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID`를 추가한다. 다음 배포부터 API 알림이 켜진다.
5. GitHub 저장소 Settings → Secrets and variables → Actions에 같은 이름의 비밀값 두 개를 추가한다. `uptime.yml` 알림이 켜진다.

변수가 없으면 API는 아무것도 보내지 않는다. 로컬 실행(외부 발송 차단 정책)과 회차 E2E 실행에서도 보내지 않는다.

## 3. 확인

- Actions → Uptime check → Run workflow로 수동 실행해 정상이면 초록, 이상이면 텔레그램이 온다.
- 다음 날 08:30에 아침 요약이 오지 않으면 Railway 변수나 정기 작업(`GREENHUB_SCHEDULES_ENABLED`)을 확인한다.

## 4. 헬스 확인 경로와 Railway 재시작

| 경로 | 보는 것 | 쓰는 곳 |
|---|---|---|
| `GET /health/live` | 프로세스가 응답하는지만 | Railway 배포·상시 헬스체크(`apps/api/railway.toml`) |
| `GET /health` | Firestore 문서 한 건 읽기, 실행 중인 commit | 외부 가동 점검, 배포 도구의 SHA 확인 |

- Railway는 배포 뒤에도 헬스체크를 계속하고, 실패가 이어지면 재시작 정책에 따라 다시 켠다([Continuous healthchecks](https://docs.railway.com/deployments/healthchecks)). Firestore 장애는 재시작으로 낫지 않으므로 Railway가 보는 경로에 섞지 않는다.
- 재시작 정책은 `ALWAYS`다. 횟수 상한이 있는 `ON_FAILURE`는 장애가 길면 상한을 다 쓰고 꺼진 채 남을 수 있다([Restart policy](https://docs.railway.com/deployments/restart-policy)).
- 종료 대기(`drainingSeconds`)는 60초다. 값이 없으면 종료 신호 직후 강제 종료되어, 남은 고객 알림을 기다리는 시간(최대 30초, `docs/specs/api/notifications.md` §8)이 주어지지 않는다.
- 배포 때 Firestore 연결 확인은 배포 도구가 부르는 `/health`(200과 commit)가 맡는다.
