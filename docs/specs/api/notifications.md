<!-- Language: ko -->

# Notifications API / Domain Spec

> **최종 정합화**: 2026-09-26
> **상태**: Current
> **코드 정본**: `packages/shared/src/notification.types.ts`, `apps/api/src/notifications/**`
> **운영 승인 상태**: 이 문서에 복제하지 않고 `docs/memory.md`와 활성 HANDOFF를 따른다.

## 1. 소유권과 범위

- 알림 발송과 알림 기록은 NestJS API가 소유한다.
- 현재 외부 메시지 provider는 **ALIGO**다.
- 현재 코드상 외부 발송 경로는 카카오 알림톡과 SMS다. 실제 production 발송 여부는 운영 승인·설정의 별도 상태다.
- `fcm`은 shared `NotificationChannel`에 호환 타입으로 남아 있지만 현재 API의 실제 발송 구현 경로가 아니다.
- 사용자 알림 목록과 알림톡/SMS 수신 설정 API는 consumer에 노출된다.
- 회차 직배송의 현재 provider 승인·심사 상태는 운영 상태이므로 이 spec이 아니라 `docs/memory.md`에서 관리한다.

## 2. 공통 타입

`packages/shared/src/notification.types.ts`가 공개 공통 타입을 소유한다.

```ts
type NotificationChannel = 'alimtalk' | 'sms' | 'fcm'
type NotificationStatus = 'pending' | 'sent' | 'failed'
```

공통 `NotificationTemplateCode`에는 legacy 일반 판매·공동구매와 회차 직배송·운영 알림 코드가 함께 존재한다.

현재 shared 코드:

- `ORDER_ACCEPTED`
- `ORDER_PREPARING`
- `ORDER_DELIVERING`
- `ORDER_DELIVERY_HELD`
- `ORDER_REDELIVERY_PAYMENT_REQUESTED`
- `ORDER_REDELIVERY_SCHEDULED`
- `ORDER_HUB_ARRIVED`
- `ORDER_DELIVERED`
- `ORDER_CANCELLED`
- `ROUND_ORDER_CONFIRMED`
- `OPERATION_ISSUE_CREATED`
- `CUSTOMER_NOTICE_FAILED`
- `GROUP_JOINED`
- `GROUP_DEADLINE_SOON`
- `GROUP_CONFIRMED`
- `GROUP_CANCELLED_LACK`
- `GROUP_CANCELLED_SELF`
- `GROUP_PREPARING`
- `GROUP_DELIVERING`
- `GROUP_DELIVERED`

API 내부 registry는 판매자용 legacy 코드도 추가로 지원한다.

- `SELLER_GROUP_CONFIRMED`
- `SELLER_GROUP_CANCELLED_LACK`
- `SELLER_ORDER_BATCH`

## 3. 알림 기록

`notifications/{notificationId}`의 현재 기록 계약은 다음 필드를 중심으로 한다.

```ts
{
  id: string
  userId: string
  orderId: string | null
  channel: 'alimtalk' | 'sms' | 'fcm'
  templateCode: string
  variables: Record<string, string>
  message: string
  phone: string | null
  fcmToken: string | null
  status: 'pending' | 'sent' | 'failed'
  attemptCount?: number
  sentAt: Timestamp | null
  errorMessage: string | null
  createdAt: Timestamp
}
```

외부 API 응답에서는 `TimestampInterceptor`에 의해 timestamp가 ISO 문자열로 변환될 수 있다. 클라이언트는 Firestore 내부 객체 형태를 공개 API 계약으로 가정하지 않는다.

보관: 알림 기록은 `createdAt` 기준 90일이 지나면 매일 03:00(KST) 정기 파기(`RetentionService.runScheduledPurge`)에서 지운다. 한 번에 450건씩 최대 20번(9,000건)까지 지우고 남은 것은 다음 날 이어서 지운다. 지운 기록은 운영 이슈의 SMS 재발송(`resendSms`)에서 `409`("보낸 기록이 없어 문자로 다시 보낼 수 없어요. 전화로 알려 주세요.")로 거절된다. 발송 중복 방지 기록(`notificationDeliveries`)은 전화·본문이 없어 지우지 않는다.

## 4. 본문 registry와 변수 검증

본문 정본은 `apps/api/src/notifications/notification-templates.ts`의 `NOTIFICATION_TEMPLATES`다.

각 템플릿은 다음을 가진다.

```ts
{
  body: string
  requiredVariables: readonly string[]
}
```

`renderNotificationMessage()`는 `requiredVariables` 중 값이 없거나 문자열이 아니거나 trim 후 빈 값이면 외부 요청 전에 실패한다. 필수 변수를 빈 문자열로 조용히 대체하지 않는다.

현재 회차 직배송의 핵심 변수 계약:

- `ORDER_ACCEPTED.name`: 결제 확정 시 주문 snapshot의 표시명을 사용하고 유효한 표시명이 없으면 서버 규칙에 따라 비개인 fallback을 사용한다.
- `ORDER_DELIVERY_HELD.reason`: 자유 입력 원문이 아니라 서버가 허용한 reason code의 비개인 고정 문구를 사용한다.
- `ORDER_CANCELLED.reason`: 서버가 정규화한 취소 사유를 사용한다. 소비자 직접 취소는 자유 입력 사유 대신 고정 문구 `고객 요청`을 사용한다. 판매자 취소 사유는 입력 단계에서 100자·줄바꿈·제어문자와 이메일·전화번호·웹 주소/도메인을 400으로 거부한다(`orders-lifecycle.service.ts`).
- 판매자가 입력한 값이 들어가는 변수(`reason`·`productName`·`hubAddress`)에 웹 주소·도메인·전화번호가 보이면 본문 렌더 때 고정 문구(`판매자 사정`·`주문 상품`·`주문 상세에서 확인해 주세요`)로 바꾼다(`notification-templates.ts` `NOTIFICATION_SELLER_TEXT_FALLBACKS`, #549). 승인된 템플릿 본문은 바꾸지 않는다.

소비자 직접 취소 알림 정책(2026-09-28 결정): 회차 주문을 소비자가 주문 마감 전에 직접 취소해도 `ORDER_CANCELLED` 거래성 알림을 보낸다. 취소를 시작할 때의 상태가 아니라 취소를 끝낼 때의 결제 문서로 정한다(2026-12-26). 본 결제가 환불됐으면 보내고 결제하지 않은 주문이면 보내지 않는다. 멱등 키는 `round-consumer-cancel:<orderId>`다. 직접 근거: `apps/api/src/orders/cancel-refund-notice.spec.ts`.

고객이 요청하지 않은 환불 알림 정책(2026-10-09 결정): 회차 전체 취소, 관리자 강제 환불(회차 주문·일반 주문 모두, 일반 주문은 환불과 주문 정리가 끝까지 확정된 뒤에만), 늦은 결제 자동 환불(결제 전에 취소된 주문에 뒤늦게 확인된 결제 포함)도 `ORDER_CANCELLED`를 보낸다. 사유는 `apps/api/src/notifications/refund-notice-reasons.ts`의 상황별 고정 문구이며 파일럿 개시 전 최종 확정한다. 회차 주문은 소비자 직접 취소와 같이 취소를 끝낼 때 본 결제가 환불됐는지로 정한다. 결제하지 않은 주문은 취소만으로는 보내지 않고(그 뒤 확인된 결제를 환불하면 `LATE_PAYMENT`를 보낸다), 실패했던 취소를 다시 처리할 때는 보낸다. 멱등 키는 `refund-notice:<ROUND_CANCELLED|ADMIN_REFUND|LATE_PAYMENT>:<orderId>`. 안내 실패는 환불·취소 결과를 바꾸지 않는다. 직접 근거: `apps/api/src/orders/cancel-refund-notice.spec.ts`, `apps/api/src/notifications/refund-notice.spec.ts`, 일반 주문 관리자 환불은 `apps/api/src/admin/admin.service.spec.ts`.

회차 주문의 취소·환불 안내는 주문마다 하나다(2026-12-26). 소비자·판매자·관리자·회차 취소와 늦은 결제 환불이 겹치면 취소나 환불을 먼저 끝낸 쪽이 같은 트랜잭션에서 `orders.refundNoticeKind`에 자기 종류를 남기고, 그 종류만 보낸다(`apps/api/src/orders/refund-notice-claim.ts`). 정산 정리가 실패해도 안내는 먼저 맡긴다. 취소나 환불을 저장한 뒤 답을 잃어 같은 요청(손님·관리자·회차 취소, 결제사 웹훅)이 다시 오면, 남겨 둔 종류와 같은 안내를 그 멱등 키의 발송 기록(`notificationDeliveries`)이 아예 없을 때만 보낸다(`apps/api/src/notifications/unrecorded-notice.ts`). 기록이 있으면 상태와 상관없이(보냄, 실패, 보내다 멈춤, 문자로 다시 보냄) 손대지 않고 감시 작업과 "운영 확인"에 맡긴다. 소비자·판매자 취소의 사유 칸에는 사유 뒤에 "(전액 환불했습니다)"를 붙이고, 100자를 넘으면 사유 쪽을 줄인다. 템플릿 본문은 바꾸지 않는다.

고객 알림 본문의 `#{orderId}`에는 고객이 결제 완료·MY 주문 화면에서 보는 주문번호(`orderNumber`, 예: `20261101-000003`)를 넣는다. 주문번호가 없는 옛 주문만 문서 ID를 쓴다. 발송 기록(`notificationDeliveries.orderId`)·멱등 키·운영 이슈 연결은 계속 문서 ID를 쓴다. 직접 근거: `apps/api/src/notifications/customer-order-label.spec.ts`.

세부 생성 규칙은 실제 호출부와 회차 직배송 spec을 함께 확인한다.

## 5. 내부 논리 코드와 ALIGO `tpl_code`

내부 `NotificationTemplateCode`와 provider의 `tpl_code`는 같은 값으로 취급하지 않는다.

운영 환경 변수:

- `ALIGO_API_KEY`
- `ALIGO_USER_ID`
- `ALIGO_SENDER_KEY`
- `ALIGO_SENDER_PHONE`
- `ALIGO_TEMPLATE_CODES_JSON`
- `ALIGO_OUTBOUND_PROXY_URL` (선택)

ALIGO는 등록된 송신 IP의 호출만 허용한다(`code=-99 인증되지 않는 서버 IP`). 호스팅 송신 IP가 고정되지 않으면 `ALIGO_OUTBOUND_PROXY_URL`에 고정 IP HTTP 프록시(`http(s)://user:password@host:port`)를 설정하고, 그 프록시의 고정 IP를 ALIGO 허용 IP에 모두 등록한다. 설정이 있으면 알림톡(`kakaoapi.aligo.in`)과 SMS(`apis.aligo.in`) 호출만 프록시를 거치고 다른 외부 호출은 그대로다. HTTPS는 CONNECT 터널로 전달되어 프록시가 본문을 볼 수 없다. 값은 비밀값으로 다루며 오류·로그에 남기지 않는다. 직접 근거: `apps/api/src/notifications/aligo-outbound-proxy.spec.ts`.

`ALIGO_TEMPLATE_CODES_JSON`은 논리 코드 → 실제 ALIGO `tpl_code` 문자열의 JSON 객체다.

`apps/api/src/notifications/aligo-template-codes.ts`의 계약:

- JSON 객체만 허용
- `NOTIFICATION_TEMPLATES`에 없는 논리 키 거부
- 문자열이 아닌 provider code 거부
- trim 후 빈 문자열 거부
- 요청한 논리 코드의 매핑 누락 시 외부 요청 전에 실패
- 실제 `tpl_code` 원문은 문서·로그·Git 증거에 기록하지 않음

## 6. 회차 직배송 출시 필수 템플릿

회차 직배송 출시 준비 검사는 아래 8종의 실제 provider 매핑을 모두 요구한다.

1. `ORDER_ACCEPTED`
2. `ORDER_PREPARING`
3. `ORDER_DELIVERING`
4. `ORDER_DELIVERY_HELD`
5. `ORDER_REDELIVERY_PAYMENT_REQUESTED`
6. `ORDER_REDELIVERY_SCHEDULED`
7. `ORDER_DELIVERED`
8. `ORDER_CANCELLED`

이 목록은 `ROUND_DIRECT_NOTIFICATION_TEMPLATE_CODES`가 코드 정본이다.

`ORDER_HUB_ARRIVED`, 공동구매, 판매자 배치 등의 legacy 템플릿은 registry에 존재하지만 위 8종 회차 직배송 출시 readiness 목록에는 포함되지 않는다.

## 7. ALIGO 전달 계약

`AligoClient.sendAlimtalk()`의 현재 최소 계약:

1. 먼저 본문을 render하고 필수 변수를 검증한다.
2. ALIGO 필수 자격 증명 4개가 없으면 외부 요청 없이 실패한다.
3. `ALIGO_TEMPLATE_CODES_JSON`에서 실제 provider `tpl_code`를 해석한다.
4. 알림톡을 최대 **3회** 시도한다.
5. 3회 모두 실패하면 SMS를 **1회** 시도한다.
6. 성공 채널과 시도 횟수를 결과로 반환한다.
7. 알림톡과 SMS가 모두 실패하면 최종 실패를 반환한다.

### 대체문자와 실제 결과 확인 (2026-12-25 결정)

ALIGO의 `code=0`은 접수일 뿐이고 카카오 전달은 그 뒤에 실패할 수 있다([공식 문서](https://smartsms.aligo.in/alimapi.html)).

- 알림톡 요청에 대체문자(`failover=Y`, `fsubject_1`, 알림톡 본문 앞에 `[그린러브] `를 붙인 `fmessage_1`)를 싣는다. 직접 보내는 SMS도 본문 앞에 같은 말을 붙인다. 알림톡 본문과 템플릿, 알림 기록의 본문은 그대로다. 접수된 뒤 전달이 실패하면 ALIGO가 문자를 보낸다(실패한 건만 문자 요금). 접수가 거절되면 대체문자도 없으므로 그때만 위 5의 SMS를 코드가 보낸다. 두 문자는 겹치지 않는다.
- 접수된 알림톡은 `notifications.resultCheck`에 `PENDING`으로 남기고, 10분 감시 작업(`NoticeWatchService.checkAlimtalkResults`)이 10분·1시간·6시간·26시간 뒤 최대 네 번 `/akv10/history/detail/`로 결과를 묻는다. 끝난 상태는 `DELIVERED`, `SMS_FALLBACK`(대체문자 번호 `smid`가 있음), `FAILED`, `UNCONFIRMED`다.
- `FAILED`면 운영 기록(`CUSTOMER_NOTICE_FAILED`, `failureStage=alimtalk_result`)을 연다. `SMS_FALLBACK`은 사유만 6시간에 한 번 텔레그램으로 알린다. 26시간이 지나도 결과가 없어 `UNCONFIRMED`로 닫으면 건수만 묶어 텔레그램으로 알린다. 조회가 한 건도 되지 않은 실행이 두 번 이어지면 "알림톡 결과를 조회하지 못하고 있어요"로 알린다(실행 수는 `jobLeases/ops-watch-alimtalk-lookup`). 조회 실패는 정기 작업 실패로 보지 않는다. 두 알림 모두 09:00~21:00에 하루 한 번만 보낸다.
- 공식 문서가 성공일 때의 `rslt` 값을 밝히지 않아 결과를 셋으로 나눈다. `0`이거나 성공 문구면 전달, 대체문자 번호(`smid`)가 있거나 `rslt_message`가 분명한 실패 문구(실패·않음·차단·불가·없음·오류·초과·거부·만료. "오류 없음" 같은 문구는 뺀다)면 실패, 나머지는 모르는 값이다.
- 모르는 값은 실패로 보지 않는다. 운영 기록을 열지 않고 `UNCONFIRMED`로 닫으며 받은 `rslt`와 사유를 `resultCheck`에 남긴다. 텔레그램은 09:00~21:00에 값·사유별 건수로 묶어 하루 한 번만 보낸다(그날 뒤에 생긴 것은 다음 날 아침에 보낸다). 번호처럼 보이는 숫자는 지우고 본문은 싣지 않는다.
- 대체문자 번호가 늦게 붙을 수 있어 첫 조회를 10분 뒤에 한다. 문자 없는 실패와 모르는 값은 그 조회에서 확정한다. 대체문자 자체의 도착 여부는 확인하지 않는다.
- 직접 근거: `apps/api/src/notifications/alimtalk-result-watch.spec.ts`.

### 재시도 backoff와 provider 오류 분류 — `NOTIFICATION_RETRY_BACKOFF_POLICY`

`apps/api/src/notifications/aligo.client.ts`의 `NOTIFICATION_RETRY_BACKOFF_POLICY`가 retry 상한과 지연 범위를 소유한다.

- `maxAlimtalkAttempts`: 알림톡 최대 시도 3회
- `maxSmsFallbackAttempts`: SMS fallback 최대 1회
- `baseBackoffMs`, `rateLimitBackoffMs`, `backoffMultiplier`, `maxBackoffMs`: 시도 사이 지연의 일반 base·rate-limit base·지수 배수·상한

`computeNotificationRetryDelayMs()`가 오류 분류와 retry index로 다음 시도 전 지연을 계산하며, 모든 지연은 `maxBackoffMs`로 상한된다.

provider 응답은 `classifyAlimtalkProviderError()`/`classifySmsProviderError()`로 다음처럼 분류한다.

- `RATE_LIMITED`: HTTP 429 또는 발송·요청·호출 한도/제한/초과 문구. 같은 채널을 `rateLimitBackoffMs` 이상 쉬게 한 뒤 재시도한다.
- `RETRYABLE`: 일시/시간 초과/5xx 등 일시 오류. bounded backoff 뒤 같은 채널을 재시도한다.
- `PERMANENT`: 명시적 요청 오류. 같은 채널 재시도를 멈춘다. 원인별로 SMS fallback 여부가 다르다(`ALIGO_PERMANENT_ERROR_SMS_FALLBACK`): 잔액 부족·송신 IP 미인증·계정 인증 오류·발신번호 미등록처럼 SMS도 같은 원인으로 실패하는 경우는 SMS를 건너뛰고, 템플릿·발신 프로필 오류처럼 알림톡에만 해당하는 경우는 SMS fallback 1회로 넘긴다. ALIGO는 `-99` 하나에 여러 원인을 담으므로 확인된 문구와 `-101`만 영구 사유로 분류하고, 사유를 알 수 없는 `-99`는 기존 재시도를 유지한다. 발송 기록에 `errorClass`·`permanentErrorReason`을 남긴다(#357).
- `RETRYABLE`(연결 전 실패): 요청이 ALIGO에 닿기 전에 끊긴 것이 확실한 경우(연결 거부, 주소 조회 실패, 연결 시간 초과, 고정 IP 중계 서버의 CONNECT 거절)다. 겹칠 일이 없으므로 다시 보내고 SMS fallback까지 시도한다. 알림톡과 문자가 모두 닿지 못하면 결과에 `providerUnreachable`을 싣고 "알림톡 발송 막힘: 알리고 연결 실패" 긴급 알림을 보낸다(`aligoNotReachedReason()`).
- `UNKNOWN`: 응답 파싱·transport 불확실, 8초 시간 초과. 닿았는지 모르므로 재시도하지 않고 수동 확인 대상(`needsVerify`)으로 남긴다. 주문 알림이면 운영 기록(`CUSTOMER_NOTICE_FAILED`, "고객 안내 확인 필요", `failureStage=delivery_unknown`)을 열어 텔레그램이 가게 하고, 주문이 없거나 기록을 남기지 못하면 텔레그램으로 바로 알린다.

`UNKNOWN` 결과는 접수 여부가 불확실하므로 SMS fallback을 포함한 blind 재발송을 하지 않는다. 위 4~7의 시도 상한은 유지되지만, `PERMANENT`는 3회를 다 채우지 않을 수 있다.

### 재시도 관측 — `NOTIFICATION_RETRY_METRICS`

`apps/api/src/notifications/notification-retry-metrics.ts`가 알림톡/SMS 재시도 관측의 in-process recorder를 소유한다.

- `NotificationRetryMetricsRecorder`는 채널별(`alimtalk`/`sms`) provider 오류 분류 counter(`RATE_LIMITED`/`RETRYABLE`/`PERMANENT`/`UNKNOWN`)와 재시도 사이 실제 적용 지연 집계(`count`/`totalMs`/`minMs`/`maxMs`/`lastMs`)를 기록·노출한다.
- 분류 counter는 실제 provider 시도가 실패(`REJECTED`/`UNKNOWN`)했을 때만 늘어난다. 성공한 시도와 설정 누락·본문 변수·템플릿 매핑 등 local fail-closed 거부는 provider 오류가 아니므로 기록하지 않는다.
- 적용 지연은 알림톡 재시도 loop에서 `computeNotificationRetryDelayMs()` 계산값이 실제 대기에 적용될 때만 기록한다. SMS는 1회 시도 계약상 재시도 지연이 없다.
- 관측 상태는 고정 크기(채널 2 × 분류 4 counter + 채널별 지연 집계)만 유지하며 event별 기록을 쌓지 않는다. 노출은 in-process `snapshot()` 복제본뿐이고 endpoint·영속 저장·외부 전송은 이 계약에 없다.
- 관측 기록은 채널·오류 분류·지연 밀리초만 담는다. 전화번호·본문·variables·provider receipt·템플릿 코드 등 PII는 recorder API가 입력으로 받지 않고 기록하지 않는다. 잘못된 입력은 예외 없이 무시해 관측이 전달 경로를 깨지 않는다.
- wiring은 `AligoClient` 생성자의 선택적 두 번째 인자다. 기본값은 process 공유 `notificationRetryMetrics` instance이며, 기존 1-인자 생성자 호출과 `NotificationDeliveryResult` 계약·외부 provider 호출 동작은 그대로 유지한다.

`notification-retry-metrics.spec.ts`가 이 계약을 직접 회귀한다.

- 분류 counter: 알림톡 일시·rate-limit·영구·UNKNOWN 분류와 SMS fallback·직접 SMS 분류, 설정 누락 fail-closed 미기록
- 적용 지연 기록: 일반 backoff와 rate-limit 별도 base·`maxBackoffMs` 상한이 계산값 그대로 집계에 반영
- PII 미기록: 전화번호·본문 변수·receipt·템플릿 코드가 관측 snapshot에 존재하지 않고 노출 필드가 counter·집계로 고정
- 기존 전달 결과 불변: 기존 1-인자 생성자 결과와 recorder 주입 여부 무관 동일 결과

이 관측 계약은 in-process counter 노출만 소유한다. metric 외부 export·alerting·대시보드 연동은 별도 계약이며, 실제 외부 provider 승인 상태나 발송 성공을 주장하지 않는다.

### 설정 오류의 fail-closed

다음은 SMS fallback까지 실행하지 않고 요청 전 실패한다.

- 필수 본문 변수 누락
- ALIGO 필수 자격 증명 누락
- `ALIGO_OUTBOUND_PROXY_URL` 형식 오류(`http:`·`https:` 외 또는 URL 아님) — 직접 호출로 우회하지 않는다
- 수신번호가 단일 국내 휴대폰 번호(`010` 11자리, `011·016·017·018·019` 10~11자리)로 정규화되지 않음(쉼표 등으로 이은 여러 번호 포함)
- `ALIGO_TEMPLATE_CODES_JSON` 파싱 오류
- 허용되지 않은 논리 코드
- 현재 템플릿의 provider 매핑 누락

### 직접 검증 상태

2026-08-24 기준 `notifications-delivery.spec.ts`, template/mapping 관련 spec은 다음을 직접 검증한다.

- 알림톡 성공 시 추가 재시도·SMS 없음
- 실패 시 최대 3회 알림톡 재시도
- 3회 실패 뒤 동일 본문 SMS 1회 fallback
- 설정·mapping·필수 변수 오류의 외부 요청 0 fail-closed
- 성공 channel과 attempt count 기록
- 최종 실패 운영 예외
- 동일 delivery idempotency key의 단일 발송

`notification-retry-policy.spec.ts`는 위 상한 위에서 다음을 추가로 직접 검증한다.

- `NOTIFICATION_RETRY_BACKOFF_POLICY` 상한·지연 계산의 유한성과 `maxBackoffMs` 상한
- 재시도 사이 bounded backoff 실제 적용(경과 시간 = 계산된 지연 합)
- rate-limit 응답의 별도 지연과 재시도
- 명시적 영구 오류의 blind 재시도 축소와 SMS 1회 fallback
- `UNKNOWN`에서 blind 중복 SMS 미발생
- 설정 누락 fail-closed와 직접 SMS rate-limit 분류

따라서 위 **격리된 client/service 전달 계약은 직접 테스트 근거가 있다.** 다만 이 증거를 ALIGO provider 실제 승인 상태나 실제 외부 발송 성공으로 확장하지 않는다. 실제 provider 검증은 활성 출시 PLAN의 별도 승인 게이트다.

## 8. 수신자와 최종 실패 처리

`NotificationsService.sendToUser()`는 주문 snapshot과 사용자 정보를 기준으로 수신 전화번호를 해석한다.

- 공백·하이픈·괄호를 지우고 `+82`를 `0`으로 바꿔 단일 휴대폰 번호(숫자만)로 정규화되는 값만 쓴다.
- 주문자 본인 알림은 주문 배송 연락처(`deliveryPhone`)를 먼저 쓰고, 비었거나 휴대폰 형식이 아니면 프로필 연락처로 대체한다.

- 유효한 전화번호가 없고 주문 연계 알림이면 고객 안내 실패 운영 이슈를 만든다.
- 외부 발송 결과는 `notifications`에 기록한다.
- 최종 실패이고 주문이 있으면 `CUSTOMER_NOTICE_FAILED` 계열 운영 이슈를 생성한다.
- idempotency key가 주어진 알림은 `notificationDeliveries`를 사용해 `PROCESSING`/`SENT` 중복 전달을 차단한다. 서버 여러 대가 같은 키를 동시에 맡으면 소유 기록을 커밋한 한 대만 보낸다.
- 실패한 전달은 `FAILED`로 닫히며 후속 운영 처리 대상이 될 수 있다.
- 서버가 꺼져 `PROCESSING`에 멈춘 전달은 소유 기한(5분)이 지나면 10분 감시 작업이 `NEEDS_VERIFY`로 닫고 "고객 안내 확인 필요" 운영 기록을 연다. 보냈는지 모르므로 다시 보내지 않는다. 접수까지 확인된 것(`lastOutcome=ACCEPTED`)은 `SENT`로 닫는다.

### 주문 상태 전이 알림은 응답 뒤에 보낸다

`OrdersLifecycleService.updateStatus()`(판매자 준비 시작·취소, 기사 배송 시작·재개·완료·보류 등)와 `reconcileDeliveryCompletion()`은 주문 상태와 정산 후속효과를 커밋한 뒤 응답하고, 상태 전이 고객 알림은 `OrderNoticeDispatcher`(`apps/api/src/orders/order-notice-dispatcher.ts`)에 맡겨 응답 뒤에 보낸다(2026-10-21). 알림톡 발송·멱등 기록의 Firestore 왕복과 알리고 재시도를 판매자·기사가 기다리지 않게 하려는 것이다.

- 같은 주문의 알림은 맡긴 순서대로 하나씩 보낸다. 다른 주문끼리는 서로 기다리지 않는다.
- 알림 작업이 예외로 끝나면(Firestore 일시 오류 등) 1초·4초 뒤 같은 멱등 키로 최대 2번 더 시도한다. `notificationDeliveries`가 `SENT`·`NEEDS_VERIFY`·접수 확인(`lastOutcome=ACCEPTED`) 상태면 다시 보내지 않으므로 재시도로 중복 발송되지 않는다. 알리고 거절·연락처 없음은 예외가 아니라 위 최종 실패 처리(운영 이슈)로 간다.
- 끝까지 예외면 주문 id·전이·오류 종류만 오류 로그로 남기고 운영 알림(`docs/specs/ops/ops-alerts.md`)을 보낸다. 상태 변경 요청의 결과는 바뀌지 않는다(예전에는 알림 예외가 상태 변경 뒤 500 응답으로 번졌다).
- 서버 종료 신호(`enableShutdownHooks`)를 받으면 남은 알림을 최대 30초 기다리고, 그 뒤에 끝나는 요청은 알림을 응답 전에 보낸다(Nest는 진행 중 요청을 마무리한 다음 Firestore 연결을 닫는다). 그 사이 프로세스가 강제 종료되면 응답 전 동기 발송 때와 같이 그 알림은 보내지 못할 수 있다(`PROCESSING` 발송 기록이 남는다).
- 결제 확정(접수), 늦은 결제 환불, 회차 취소, 관리자 환불, 배송 후 환불, 회차 주문의 소비자 직접 취소 안내도 같은 디스패처로 보낸다(2026-12-25). 접수 안내의 멱등 키는 `payment-confirmed:{orderId}`이고 나머지는 §4의 키 그대로다. 디스패처는 `OrderNoticeModule`의 한 인스턴스를 주문·결제·관리자 모듈이 함께 쓴다. legacy 공동구매 소비자 취소(`GROUP_CANCELLED_SELF`)만 예전처럼 응답 전에 보낸다.
- 멱등 키(#549, `apps/api/src/orders/order-transition-notice.ts`): 취소는 `order-transition:{orderId}:CANCELLED`(주문당 한 번), 배송 보류 회차에 묶인 전이(보류 진입·보류에서 재개·준비 중에서 배송 시작)는 보류가 있었으면 `order-transition:{orderId}:{from}:{to}:hold-{N}`, 그 밖은 `order-transition:{orderId}:{from}:{to}`다.
- 보류 회차 상한: 보류 회차 번호가 3(`MAX_NOTIFIED_DELIVERY_HOLDS`)을 넘으면 그 회차의 보류·재배송·재개 알림은 보내지 않는다. 상태 전이는 막지 않고, 배송 완료·취소·거점 도착 알림은 주문당 한 번 보낸다.
- 직접 근거: `apps/api/src/orders/order-notice-dispatcher.spec.ts`(순서·재시도·운영 알림·종료 대기), `apps/api/src/orders/orders-lifecycle-completion.spec.ts`(응답이 알림을 기다리지 않음, 예외 뒤 같은 키로 재시도). 상태 전이 알림 내용을 단언하는 주문 스펙은 `apps/api/test/helpers/settled-orders-lifecycle.ts`로 명령 뒤 알림 처리 완료를 기다린 다음 단언한다.

### 빠진 접수 안내 찾기

결제 확정 직후 발송 기록을 만들기 전에 서버가 꺼지면 접수 안내가 흔적 없이 빠진다. 10분 감시 작업의 `MissingAcceptedNoticeService`가 최근 24시간 안에 확정된 `ACCEPTED` 회차 주문 가운데 다음을 모두 만족하는 것을 찾아 같은 멱등 키 `payment-confirmed:{orderId}`로 보낸다.

- 확정된 지 10분이 지났다. 확정 시각은 같은 트랜잭션이 만든 `payments/{orderId}.createdAt`으로 본다.
- `payment-confirmed:{orderId}` 발송 기록이 없거나, 이 작업이 보내다 알리고에 닿지 않아 다시 보낼 기록(`retryUnreached`)이다. 실패로 끝났거나 확인이 필요한 기록이 있으면 다시 보내지 않는다.
- 그 주문의 `ORDER_ACCEPTED` 알림 기록이 없다(멱등 키 없이 보내던 때의 주문에 두 번 보내지 않는다).
- 취소가 진행 중이 아니다. 다시 보내기 전에 준비를 시작한 주문에는 준비 안내가 가므로 보내지 않는다.

직접 근거: `apps/api/src/ops-watch/missing-accepted-notice.spec.ts`.

### 감시 작업이 보내는 안내(아침 완료 안내, 빠진 접수 안내)

두 작업은 `NoticeBatch`(`apps/api/src/ops-watch/notice-batch.ts`)로 한 건씩 차례로 보낸다. 남은 것은 다음 10분 실행이 발송 기록을 보고 이어서 보낸다.

| 한 건의 결과 | 그 건 | 그 실행 |
|---|---|---|
| 접수됨 | `SENT` | 다음 건으로 간다 |
| 알리고가 답으로 거절함(번호·템플릿·잔액 등) | `FAILED`, 운영 기록 | 다음 건으로 간다 |
| 보냈는지 모름 | `NEEDS_VERIFY`, 운영 기록. 다시 보내지 않는다 | 멈춘다 |
| 알림톡과 문자가 모두 알리고에 닿지 않음(`providerUnreachable`), 포기 시각 전 | `FAILED`와 `retryUnreached: true`. 다음 실행이 같은 멱등 키로 다시 보낸다 | 멈춘다 |
| 같은 실패, 포기 시각부터 | `FAILED`, 운영 기록 | 다음 건으로 간다 |

- 포기 시각은 아침 완료 안내가 09:00(서울), 빠진 접수 안내가 결제 확정 2시간 뒤다. 그 뒤에는 자동으로 다시 보내지 않고 사람이 운영 기록에서 문자를 보낸다.
- 다시 보낼 건은 운영 기록과 `notifications` 기록을 남기지 않는다. 운영 기록을 열면 사람이 보낸 문자와 다음 자동 발송이 겹칠 수 있기 때문이다. 사람은 처음 닿지 않은 때 오는 "알림톡 발송 막힘: 알리고 연결 실패" 긴급 알림(1시간에 한 번)으로 안다.
- 한 실행은 25초가 지나면 새 건을 시작하지 않는다.
- 주문 상태를 바꾸거나 결제가 확정될 때 바로 보내는 안내는 이어 보내는 작업이 없으므로, 닿지 않으면 지금처럼 바로 운영 기록을 연다.
- 직접 근거: `apps/api/src/orders/night-notice.spec.ts`, `apps/api/src/ops-watch/missing-accepted-notice.spec.ts`.

### 밤 시간 고객 알림 (2026-12-25 사용자 결정)

서울 시각 21:00~07:00에는 자는 고객을 깨우지 않게 다음처럼 한다. 07:00~21:00은 바로 보낸다. 코드: `apps/api/src/orders/night-notice.ts`(시간대는 공용 `packages/shared/src/night-notice.ts`). 기사 앱의 배송 시작·재개 확인 창도 같은 시간대에 "밤에는 손님에게 시작 알림이 가지 않아요."라고 알린다.

| 알림 | 21:00~07:00 |
|---|---|
| 배송 시작(`ORDER_DELIVERING`, 보류 뒤 다시 배송 시작 포함) | 보내지 않는다. 나중에도 보내지 않는다 |
| 배송 완료(`ORDER_DELIVERED`) | 아침 7시부터 보낸다 |
| 배송 보류(`ORDER_DELIVERY_HELD`), 재배송비 결제 안내(`ORDER_REDELIVERY_PAYMENT_REQUESTED`)와 그 밖의 알림 | 바로 보낸다 |

- 아침 발송은 예약을 메모리에 두지 않는다. 10분 감시 작업의 `MorningDeliveryNoticeService`가 07:00~21:00에 "지난밤에 완료됐고 완료 알림 기록(`notificationDeliveries`)이 없거나 다시 보낼 것(`retryUnreached`)인 주문"을 찾아 평소와 같은 멱등 키 `order-transition:{orderId}:DELIVERING:DELIVERED`로 보낸다. 서버가 다시 켜져도 빠지거나 겹치지 않는다. 실패로 끝났거나 확인이 필요한 기록이 있으면 다시 보내지 않는다(운영 기록이 맡는다). 멈추고 이어 보내는 규칙은 아래 "감시 작업이 보내는 안내"를 따른다.
- 그사이 취소·환불되었거나 고객이 후기를 남긴 주문에는 보내지 않는다.
- 공동구매 묶음 알림과 거점 수령 주문에는 적용하지 않는다.
- 직접 근거: `apps/api/src/orders/night-notice.spec.ts`.

운영 이슈에서 명시적으로 SMS 재발송하는 경로는 기존 실패 알림 기록의 전화번호·template code·variables를 사용해 `AligoClient.sendSms()`를 호출한다.

- 끝난 주문에는 그 끝을 알리는 안내만 다시 보낸다: 배송 완료(`DELIVERED`)는 `ORDER_DELIVERED`·`GROUP_DELIVERED`, 취소(`CANCELLED`)는 `ORDER_CANCELLED`·`GROUP_CANCELLED_LACK`·`GROUP_CANCELLED_SELF`. 고객 사유 종결은 다시 보낼 안내가 없다.
- 재배송비 결제 안내(`ORDER_REDELIVERY_PAYMENT_REQUESTED`)는 손님의 결제를 기다릴 때만 다시 보낸다.
- 보낼 수 없으면 `409`와 까닭을 준다: 끝난 주문의 지난 안내, 이미 결제했거나 받을 것이 없는 재배송비의 결제 안내, 다시 보낼 알림 기록이 없음(휴대폰 번호가 없었거나 보관 기간이 지남), 다른 조치가 진행 중. 이미 닫힌 기록은 닫힌 그대로 돌려준다.

## 9. 사용자 API와 선택 마케팅 동의

모든 endpoint는 `JwtAuthGuard`를 사용한다.

### `GET /notifications/me`

현재 사용자 알림을 조회한다.

현재 service는 사용자 문서를 조회해 생성일 내림차순으로 정렬한 뒤 최대 50건을 반환한다.

```ts
{
  items: Notification[]
  total: number
}
```

과거 cursor 기반 응답 형식은 현재 구현 계약이 아니다.

### `PATCH /notifications/me/preferences`

허용 body:

```ts
{
  alimtalk?: boolean
  sms?: boolean
}
```

규칙:

- 빈 object 거부
- `alimtalk`, `sms` 외 키 거부
- boolean 외 타입 거부
- 한 채널만 전달하면 기존 다른 채널 값을 보존
- 저장 위치: `users/{userId}.notificationPreferences`

### 마케팅과 정보성 연락의 경계

consumer UI는 이 값을 **선택 마케팅 수신 상태**로 표시하고, 주문·결제·배송 정보성 연락은 마케팅 동의와 별개라고 안내한다.

따라서 주문 상태 알림을 단순히 `notificationPreferences`가 false라는 이유로 막는 것은 현재 안전 계약이 아니다. 거래 수행에 필요한 정보성 연락과 선택 마케팅 sender를 구분한다.

### 현재 파일럿 정책 — `MARKETING_NOT_USED_IN_PILOT`

현재 통제된 공개 파일럿에서는 선택 마케팅을 사용하지 않는다.

1. round checkout에 선택 마케팅 checkbox를 노출하지 않는다.
2. 신규 round 주문 request에 `marketingConsent`를 보내지 않는다.
3. `RoundOrderCreateService`는 방어적으로 `marketingConsent` 요청을 거부하고 신규 마케팅 consent
   retention record를 생성하지 않는다.
4. MY 마케팅 설정 진입은 파일럿에서 비활성화한다.
5. 과거에 이미 저장된 `notificationPreferences` 또는 consent 기록은 이 정책 전환만을 이유로
   삭제하지 않는다.

이는 미래 marketing 기능 전체를 삭제했다는 뜻이 아니다. legacy preference API·코드는 향후 별도
정책과 lifecycle 정합화 뒤 재사용할 수 있으나, 현재 파일럿의 선택 마케팅 sender로 사용하지 않는다.

`ORDER_ACCEPTED`, `ORDER_PREPARING`, `ORDER_DELIVERING`, `ORDER_DELIVERY_HELD`,
`ORDER_REDELIVERY_PAYMENT_REQUESTED`, `ORDER_REDELIVERY_SCHEDULED`, `ORDER_DELIVERED`,
`ORDER_CANCELLED`는 주문·결제·배송 수행을 위한 거래성 알림이며 선택 마케팅과 별개다. 마케팅
선호 상태를 이유로 거래성 알림을 막지 않는다.

현재 외부 provider의 실제 승인·운영 발송 여부는 이 source contract만으로 확정하지 않으며,
ALIGO 실제 발송은 별도 승인된 운영 readiness 검증의 대상이다.

## 10. Legacy 공동구매 알림

현재 코드에는 다음 legacy 공동구매 흐름이 유지된다.

- 마감 임박 스케줄러
- 목표 달성 시 참여 주문 `CONFIRMED` 전환 및 참여자 알림
- 목표 미달 시 환불 후 `CANCELLED` 전환 및 참여자 알림 의도
- 판매자 그룹 확정/취소 알림

### 목표 미달 consumer 취소 알림 계약 (resolved)

`cancelGroupBuyLack()`는 RECRUITING 주문을 환불한 뒤 `CANCELLED`로 전환한다. consumer `GROUP_CANCELLED_LACK` 알림은 상태 변경 전에 확정한 취소 대상 participant snapshot을 기준으로 consumer 명시적 recipient 집합에 정확히 1회 직접 전달한다. `CANCELLED` 전환 뒤에는 terminal filtering에 걸려 recipient가 사라지므로 snapshot을 별도로 보존한다.

`sendToGroupParticipants()`는 `PENDING`, `CANCELLED`, `REVIEWED`를 terminal status로 제외하며, 이 terminal filtering은 `GROUP_CONFIRMED`·`GROUP_DEADLINE_SOON` 등 다른 template에 대해 그대로 유지한다. `GROUP_CANCELLED_LACK`만 snapshot recipient 집합으로 우회 전달한다.

판매자 `SELLER_GROUP_CANCELLED_LACK` 알림은 기존대로 유지한다.

회귀는 `apps/api/src/notifications/legacy-group-cancel-notification.spec.ts`에서 취소 대상 participant snapshot 기준 consumer 알림 1회 전달, 판매자 알림 유지, 다른 template의 terminal filtering 의미 유지를 직접 확인한다.

### 처리 lease와 알림 멱등 키

- 마감 cron과 목표 도달 조기 확정은 `groupProductConfig/{productId}.processingLease`(`id`, `expiresAt`, 5분)를 트랜잭션으로 잡은 실행만 처리한다. 성공하면 같은 lease일 때만 `isProcessed: true`로 닫고, 실패하면 lease를 풀어 다음 실행이 다시 처리한다. 확정·취소 판단은 lease 트랜잭션의 최신 값으로 한다.
- 조기 확정 트리거는 주문 생성 트랜잭션이 커밋된 뒤에만 실행한다.
- 공동구매 알림은 멱등 키로 주문당 1회만 보낸다: `group-buy:{productId}:{templateCode}:{orderId}`(소비자 확정·미달 취소), `group-buy:{productId}:{templateCode}`(판매자 확정·미달 취소), `group-deadline-soon:{productId}:{orderId}`(마감 임박).
- 회귀: 같은 spec의 처리 lease 묶음(중복 실행, 조기 확정 선점, 유효·만료 lease, 실패 뒤 재처리, 마감 임박 멱등 키).

## 11. FCM 상태

`fcm` 타입과 `fcmToken` 필드는 호환 구조로 남아 있으나 현재 notifications API 코드에는 `sendFcmPush()` 구현이 없다. 따라서 FCM을 현재 운영 발송 채널로 문서화하지 않는다.

FCM을 다시 도입할 경우 별도 Task에서 다음을 함께 정의한다.

- 토큰 등록·회전·삭제
- Service Worker
- 수신 동의
- 실패·만료 토큰 처리
- 알림톡/SMS와의 우선순위

## 12. 보안·증거 원칙

- 실제 API key, sender key, 전화번호, `tpl_code` 원문을 저장소 문서에 기록하지 않는다.
- 테스트에서 실제 고객에게 알림톡·SMS를 발송하지 않는다.
- provider 실제 발송은 승인된 격리 수신자와 명시적 승인 게이트에서만 수행한다.
- provider 등록·승인 상태는 빠르게 바뀌므로 이 spec에 복제하지 않는다.
- 마케팅 consent의 존재를 실제 마케팅 발송 활성화 증거로 사용하지 않는다.
- 거래 정보성 연락과 선택 마케팅 수신 거부를 혼동하지 않는다.

## 13. 검증 진입점

알림 변경 시 최소 확인 대상:

- `apps/api/src/notifications/notification-templates.ts`
- `apps/api/src/notifications/aligo-template-codes.ts`
- `apps/api/src/notifications/aligo.client.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/notifications.controller.ts`
- `apps/api/src/notifications/notifications-delivery.spec.ts`
- `apps/api/src/notifications/notification-retry-policy.spec.ts`
- `apps/api/src/notifications/notification-retry-metrics.ts`
- `apps/api/src/notifications/notification-retry-metrics.spec.ts`
- `apps/api/src/notifications/notifications-provider-outcome.spec.ts`
- `apps/api/src/notifications/notifications-preferences.spec.ts`
- `apps/consumer/src/app/mypage/notifications/settings/**`
- `apps/consumer/src/app/checkout/**`
- `apps/api/src/orders/round-order-create.service.ts`
- `apps/api/src/retention/retention.service.ts`
- `packages/shared/src/notification.types.ts`
- 회차 알림이면 `docs/specs/mvp-sales-round-direct-delivery.md`와 활성 출시 HANDOFF/PLAN
- consent/ALIGO 공개 고지 변경이면 `docs/specs/legal/README.md`

외부 실제 발송은 단위·통합 테스트의 대체물이 아니며 별도 승인된 운영 readiness 검증이다.

향후 선택 마케팅을 재개하는 변경은 단일 화면의 checkbox 동작만 확인하지 않고 consent → authoritative
state → withdrawal → retention evidence → sender gating의 lifecycle을 직접 검증한다. 현재 파일럿은
그 lifecycle을 사용하지 않는다.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-26 | 감시 작업이 보내는 안내는 알리고에 닿지 않으면 멈췄다가 다시 보내고(아침 9시, 확정 2시간 뒤까지) 한 실행을 25초로 제한한다. 재배송비 결제 안내는 결제를 기다릴 때만 문자로 다시 보낸다 |
| 2026-12-26 | 끝난 취소·늦은 결제 환불의 요청이 다시 오면 같은 종류의 안내를 같은 키로 다시 맡김(§4) |
| 2026-12-26 | 끝난 취소·늦은 결제 환불의 요청이 다시 오면 같은 종류의 안내를 발송 기록이 없을 때만 다시 맡김(§4) |
| 2026-12-26 | 회차 주문 취소 안내를 취소가 끝난 뒤의 결제로 정하고 주문마다 하나만 보냄. 소비자·판매자 취소 사유 뒤에 환불했다는 말을 붙임(§4) |
| 2026-12-25 | 읽지 못한 알림톡 결과 값은 실패로 보지 않고 하루 한 번 묶어 알린다. 빠진 접수 안내를 감시 작업이 찾아 보낸다 |
| 2026-12-25 | 밤 시간(21:00~07:00) 배송 시작 알림 생략, 완료 알림 아침 7시 발송 |
| 2026-12-25 | 접수·환불·소비자 취소 안내를 `OrderNoticeDispatcher`로 보내고 접수 안내에 멱등 키를 둔다 |
| 2026-12-25 | 알림톡 대체문자(`failover`)와 실제 결과 확인, 보내다 멈춘 전달 정리 |
| 2026-12-25 | 연결 전 실패는 다시 보내고, 보냈는지 알 수 없는 결과는 운영 기록과 텔레그램으로 남긴다 |
| 2026-10-24 | 코드 대조: 판매자 입력 변수의 링크·전화번호 고정 문구 대체와 취소 사유 입력 거부, 상태 전이 알림 멱등 키 형식과 보류 3회차 알림 상한(#549) 반영 |
| 2026-10-21 | 주문 상태 전이 고객 알림을 응답 뒤 발송(`OrderNoticeDispatcher`: 주문별 순서, 예외 재시도 2회, 최종 예외 운영 알림, 종료 시 30초 대기)으로 변경 |
| 2026-10-09 | 알림 본문 변수 한 줄 정리·변수별 길이 상한(이름 링크 차단), 수신번호 단일 휴대폰 형식 강제, legacy 공동구매 처리 lease·알림 멱등 키 반영 |
| 2026-09-28 | 선택 설정 `ALIGO_OUTBOUND_PROXY_URL`(고정 IP 프록시 경유)과 형식 오류 fail-closed 계약 추가 |
| 2026-09-28 | 소비자 회차 직접 취소 `ORDER_CANCELLED` 발송 정책 결정과 구현 반영(고정 사유 `고객 요청`, PENDING·기취소 제외, 멱등 키) |
| 2026-09-26 | `NOTIFICATION_RETRY_METRICS` in-process 관측 recorder 계약(채널별 오류 분류 counter·적용 지연 집계·PII 미기록·전달 결과 불변) 및 전용 회귀 추가 |
| 2026-09-25 | `NOTIFICATION_RETRY_BACKOFF_POLICY` 토큰과 provider 오류 분류·bounded backoff·rate-limit 지연·blind 중복 SMS 방지 계약 및 전용 회귀 추가 |
| 2026-08-30 | 파일럿 선택 마케팅 미사용, 거래성 `ORDER_*` 8종 유지, 과거 preference·consent 보존 정책을 반영 |
| 2026-08-24 | checkout consent·user preference·철회·retention evidence 분리와 legacy 목표미달 consumer 취소 알림 누락 가능성을 기록 |
| 2026-08-24 | ALIGO 3회 retry+SMS fallback·fail-closed·delivery idempotency의 직접 테스트 근거와 실제 provider 검증을 분리 |
| 2026-08-23 | 현행 ALIGO/SMS 구현, 3회 retry+1회 fallback, FCM 미구현 상태, 회차 8종 매핑 계약에 맞춰 전면 정합화 |
| 2026-08-22 | 내부 논리 코드와 ALIGO `tpl_code` 매핑 분리, 필수 본문 변수와 회차 알림 변수 계약 반영 |
| 2026-03-26 | 초기 알림 도메인 초안 작성 |
