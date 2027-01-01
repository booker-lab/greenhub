<!-- Language: ko -->

# Payments API / Domain Spec

> **최종 정합화**: 2026-12-23
> **상태**: Current
> **공통 타입 정본**: `packages/shared/src/payment.types.ts`
> **서버 구현 정본**: `apps/api/src/payments/**`
> **주문 연계 계약**: `docs/specs/api/orders.md`, `docs/specs/mvp-sales-round-direct-delivery.md`

## RC-D source alignment note

현재 작업 트리의 결제 finalization·환불·재배송비 연결 동작을 기준으로 문서의 current 사실을
정렬한다. 이 문서는 실제 provider 호출이나 production 결제·환불 성공을 주장하지 않는다.

## 1. 소유권과 범위

- 결제 검증·최종화·환불·재배송비 결제 처리는 NestJS API가 소유한다.
- consumer는 PortOne V2 SDK로 결제 UI를 시작하지만 결제 성공 여부를 클라이언트 반환값만으로 확정하지 않는다.
- 현재 일반 진입 경로는 PortOne V2 API를 재조회한 뒤 상태·금액에 따라 주문/결제를 수렴시킨다.
- `PaymentFinalizationService.finalizePaidOrder()`는 전달받은 `paymentData.status`가 `PAID`가 아니면
  상태 변경·환불·알림 없이 종료한다. 결제 금액도 주문 금액과 일치하는지 서버에서 확인한다.
- webhook은 중요한 수렴 경로지만 유일한 수렴 경로가 아니다. 15분 이상 `PENDING` 주문도 scheduler가 PortOne을 재조회해 paid/cancel/확인필요 상태로 수렴시킨다.
- 손님 결제 완료·주문 상세 화면은 `PENDING`이 이어지면 `POST /payments/orders/:orderId/check`로 서버 결제 확인을 요청한다. 서버는 PortOne이 `PAID`라고 답할 때만 같은 `finalizePaidOrder()`로 확정하고, 그 밖에는 주문을 바꾸지 않는다(취소는 15분 scheduler만 한다). 상세는 §11.
- legacy 본 결제와 회차 직배송 본 결제는 같은 payment finalization 기반을 공유하지만, 회차 주문은 `checkoutReservations`와 용량 반환·재확보 규칙을 추가로 사용한다.
- 재배송비는 본 결제와 별개의 `orderCharges` 결제로 관리한다.

## 2. PortOne V2 서버 설정

현재 서버가 사용하는 비밀 설정:

- `PORTONE_V2_SECRET`
- `PORTONE_WEBHOOK_SECRET`(실연동 모드 웹훅 시크릿)
- `PORTONE_WEBHOOK_SECRET_TEST`(선택, 테스트 모드 웹훅 시크릿. PortOne은 두 모드의 시크릿이 다르다. LIVE 전환 전 운영 앱이 테스트 채널로 결제하는 동안 그 알림을 받으려고 둔다. 2026-11-02 테스트 모드 웹훅이 staging으로 가 운영 주문이 `PENDING`에 멈춘 일로 추가)

결제 확정 때 재조회 결과와 비교하는 비밀 아닌 설정: `PORTONE_STORE_ID`(consumer `NEXT_PUBLIC_PORTONE_STORE_ID`와 같은 값, §6 상점·통화·채널 검증).

client channel/store 설정은 각 frontend 환경의 현재 코드를 따른다. 실제 결제 수단의 계약·심사·활성화 상태는 외부 상태이므로 이 spec에 “현재 승인됨/대기 중”으로 고정하지 않는다. 결제 수단을 변경하는 작업은 PortOne 콘솔과 대상 환경을 직접 재조회한다.

소비자 앱 결제수단과 채널 키(공개값):

| 결제수단 | 공개 채널 키 env | 결제창 파라미터 |
|---|---|---|
| 카카오페이 | `NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY` | `payMethod: 'EASY_PAY'`, `easyPayProvider: 'KAKAOPAY'` |
| 네이버페이 | `NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY` | `payMethod: 'EASY_PAY'`, `easyPayProvider: 'NAVERPAY'` |
| 카드(토스페이먼츠) | `NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY` | `payMethod: 'CARD'`, 구매자 이름·전화(`customer`) |

키가 비어 있는 결제수단은 결제 화면과 재배송비 결제에서 선택지로 보이지 않는다(카카오페이는 기본 결제수단). 모든 채널은 `NEXT_PUBLIC_PORTONE_STORE_ID`와 같은 PortOne 상점에 있어야 한다. 서버는 결제수단을 검증하지 않고 PortOne 재조회 결과의 상태·금액과 상점·통화·채널(§6)로 확정한다.

운영에서는 모든 결제수단 채널(카카오페이·네이버페이·카드)이 LIVE 채널이고 같은 상점이어야 한다. TEST 채널 키가 운영에 남아 있으면 그 결제수단의 결제는 확정되지 않고 환불된다(재배송비 포함). 다른 상점의 채널이면 확정도 환불도 하지 않고 멈춘다(§6). 운영 채널 키를 LIVE로 바꾸면 `PORTONE_WEBHOOK_SECRET_TEST`는 더 필요 없다(TEST 채널 결제는 웹훅이 와도 확정되지 않는다).

운영 설정 점검(`prod-config-check`)은 결제수단별 채널 키가 있는지, 모양이 맞는지, 서로 다른지, 마지막으로 언제 바뀌었는지, 그 뒤에 손님 앱을 배포했는지와 두 웹훅 시크릿의 모양·중복을 값 없이 보인다. 채널이 LIVE인지, 키가 그 결제사의 것인지, 시크릿이 PortOne에 등록된 것과 같은지는 알 수 없다. 이 셋은 바꾸는 날 결제창과 실제 결제 1건, PortOne의 웹훅 전송 결과로 확인한다(회차 런북 §4.3).

비밀값 원문은 문서·로그·Git에 기록하지 않는다.

## 3. 본 결제 식별자와 기록

현재 일반 본 결제는 주문 ID를 PortOne `paymentId`로 사용한다.

```text
orderId == paymentId == payments/{paymentId}.id
```

결제 성공 후 `payments/{orderId}`에는 다음 핵심 필드가 기록된다.

```ts
{
  id: string
  orderId: string
  userId: string
  storeId: string
  amount: number
  payMethod: string | null
  status: 'PAID' | 'CANCELLED' | 'FAILED' | 'PENDING'
  portonePaymentId: string
  portoneTransactionId: string
  refundAmount: number | null
  refundedAt: Timestamp | null
  refundReason: string | null
  refundClaim?: {
    token: string
    owner: string
    status: 'READY' | 'CLAIMED' | 'UNKNOWN'
    providerKey: string
    reason?: string // 이 키로 PortOne에 보낸 사유
    expiresAt: number
    autoRetryCount?: number // 10분 작업이 이어받은 횟수
    autoRetryExhaustedAt?: Timestamp // 10분 작업이 사람에게 넘긴 시각
    updatedAt: Timestamp
  } | null
  createdAt: Timestamp
  updatedAt: Timestamp
}
```

공개 shared `Payment`에는 `refundClaim` 같은 내부 동시성 필드가 포함되지 않는다. Firestore 내부 필드와 공개 DTO를 동일시하지 않는다.

`PENDING` 주문 단계에서는 본 결제 문서가 아직 없을 수 있다. 결제 성공 시 transaction 안에서 `PAID` 문서를 생성한다.

## 4. Webhook 보안 계약

Endpoint:

```text
POST /payments/webhook/portone
```

이 endpoint는 JWT를 사용하지 않지만 인증이 없는 endpoint가 아니다. 서버는 raw body와 다음 PortOne webhook header를 검증한다.

```text
webhook-id
webhook-timestamp
webhook-signature
```

현재 `PortoneClient.verifyWebhookSignature()` 계약:

- `PORTONE_WEBHOOK_SECRET`·`PORTONE_WEBHOOK_SECRET_TEST` 중 하나 이상 필요(둘 다 있으면 어느 쪽 서명이든 통과)
- raw body 필요
- header 세 개 모두 필요
- timestamp 허용 오차: ±5분
- HMAC SHA-256 signature를 timing-safe 비교
- 검증 실패 시 `401` 계열 실패. PortOne은 실패한 웹훅을 최대 5번(1·4·16·64·256분 간격) 다시 보낸다. 웹훅이 닿지 않는 동안에도 본 결제는 손님 결제 확인과 15분 정리(§8)가 확정하지만, 확정된 뒤 결제사 쪽에서 취소된 것은 웹훅으로만 알 수 있다
- 검증 실패는 요청마다 audit 문서를 쓰지 않는다. controller가 요청 값(header·body) 없이 60초 구간마다 이유(`missing_credentials`·`timestamp_out_of_range`·`signature_mismatch`)를 담은 경고 한 줄과 직전 구간에 묶인 건수만 로그로 남긴다.
- 헤더 세 개가 모두 있는데 서명이 맞지 않으면(`signature_mismatch`) 운영 텔레그램으로 1시간에 한 번 알린다. 요청 값은 싣지 않고, 응답을 기다리게 하지 않으며, 알림이 실패해도 응답은 그대로다.

과거 문서의 “웹훅 인증 미적용, IP allowlist 권장만” 설명은 현행 계약이 아니다.

## 5. Webhook 이벤트 처리

`PaymentsService.handleWebhook()`의 현재 흐름:

1. `paymentId`가 `order-charge-` prefix이면 재배송비 결제 경로로 분기한다.
2. 본 결제라면 `orders/{paymentId}`를 조회한다.
3. `Transaction.Ready`는 상태 변경 없이 무시한다.
4. `Transaction.Paid`가 아닌 이벤트가 `PENDING` 주문에 오면 웹훅 종류만 보고 닫지 않고 PortOne을 다시 읽는다(`readProviderPaymentOutcome()`, 재배송비와 공용). 실패·취소(`FAILED`·`CANCELLED`)로 끝났을 때만 `payment_failed`로 취소·release하고, `PAID`면 `finalizePaidOrder()`로 확정한다. 멈춘 주문(§6)은 `CANCELLED`일 때만 닫는다. 진행 중(`READY`·`PAY_PENDING`·부분 취소 등)이거나 조회하지 못하거나 결제가 아직 없으면 그대로 두고 200으로 답하며 §7의 15분 정리가 본다. `PENDING`이 아니면 PortOne을 읽지 않는다. 직접 증거: `failed-webhook-provider-check.spec.ts`. 끝나지 않은 확정 환불(`finalizationRefund`)이 있는 주문은 여기서 취소하지 않는다(§6 "확정과 확정 환불의 배타성"). `Transaction.Cancelled`는 다시 읽지 않고 취소 사실을 남긴 뒤 그 환불을 PortOne 재조회로 마무리해 본다(§6 "결제사에서 전액 취소된 결제").
   `PENDING`이 아닌 주문에 `Transaction.Cancelled`·`Transaction.PartialCancelled`·`Transaction.CancelPending`·`Transaction.DisputeCreated`가 오면
   주문 상태와 결제·정산 문서는 바꾸지 않고(전액 취소면 주문에 `providerCancelledAt`만 더함) 결제사 상태·정산 상태를 담은 `PROVIDER_REVERSAL_DETECTED` critical 운영 기록을 남긴다.
   취소 계열은 우리 쪽 취소·환불 흐름이 소유한 경우(주문 `CANCELLED`, 결제 `CANCELLED`/`refundedAt`/`refundClaim`, `finalizationRefund`)를 제외하고, 분쟁은 항상 기록한다. 재전송은 같은 기록에 합치고, 관리자가 이미 닫은 기록은 다시 열지 않는다(최신 상태 정보만 합치고 알림·정산 보류를 다시 만들지 않는다, 2026-10-25). 새 취소·분쟁은 `cancellationId`·이벤트 유형이 달라 다른 기록이 된다.
5. `Transaction.Paid`이면 webhook body의 금액을 신뢰하지 않고 `GET /payments/{paymentId}`로 PortOne 원격 결제를 다시 조회한다.
6. `PaymentFinalizationService.finalizePaidOrder()`가 원격 `paymentData.status === 'PAID'`를 다시
   확인한 뒤 정상 finalization·취소 후 환불 수렴을 진행한다. 같은 결제의 환불을 다른 시도가 처리 중이면
   환불 완료로 답하지 않고 `503`(`RefundInFlightException`)으로 응답한다. PortOne이 다시 보내면 그때
   이어서 처리하지만 재전송 횟수·시점은 보장이 아니다. 재전송이 없어도 멈춘 환불은 §8의 10분 작업이 이어받는다.

중복 webhook은 최종화 service의 주문 상태 검사와 transaction으로 멱등 처리한다. “PENDING 아니면 무조건 skip”보다 실제 구현의 `canFinalize()` 조건을 따른다.

`timeout`이 아닌 사유로 `CANCELLED`됐거나 취소가 진행 중(`cancellation.status`가 `LOCAL_PENDING`·`LOCAL_FAILED`·`REFUNDING`·`REFUND_FAILED`, 판정 정본 `apps/api/src/orders/order-cancellation-state.ts`)인 주문에 `PAID`가 확인되면, 정상 확정 대신 `PAID` 결제를 기록한 뒤 `refundByOrderId()`로 환불한다. `PAID` 기록과 같은 트랜잭션에서 환불 대기 표시(`refundClaim.status = READY`, 환불 키 포함)를 남겨, 환불을 시작하기 전에 멈춰도 §8의 10분 작업이 찾는다. 환불이 실패하면 `cancellation.status = REFUND_FAILED`로 남긴다. 같은 결제의 다음 확정 시도(웹훅 재전송·`PENDING` 정리 scheduler)도 정상 접수(`ACCEPTED`)가 아니라 이 환불을 다시 시도하며, 결제 문서에 남은 `refundClaim`(`UNKNOWN`) 때문에 PortOne 재조회 뒤 같은 `providerKey`로만 다시 요청한다. 결제 문서를 `PAID`로 덮어쓰는 기록은 그 문서에 `refundClaim`·`refundedAt`·`CANCELLED` 같은 환불 기록이 남아 있으면 쓰지 않고 중단한다.

주문에 확정 환불 표시(`finalizationRefund`)가 있으면 이 경로로 `PAID`를 기록하거나 따로 환불하지 않고 확정 환불을 그 키로 이어서 끝낸다(§6). 결제가 이미 `PAID`로 기록돼 있으면 `PaymentRefundService`가 §6의 키 규칙대로 끝낸다.

이 환불은 첫 요청부터 `verifyProviderFirst`(§9)로 PortOne을 먼저 읽는다. 웹훅 재전송·정리 작업이 같은 결제를 다시 부르거나 배송 후 환불·콘솔 수동 환불이 먼저 끝난 결제에는 요청하지 않고 로컬만 `CANCELLED`로 맞춘다.

- 환불 실패 기록: 기존 `cancellation` 값(사유·처리자 등)을 지킨 채 `status`만 `REFUND_FAILED`로 바꾸고 `autoRefundFailures`를 1 올린다. 취소 기록이 없거나 이미 `COMPLETED`였으면 `owner: 'payment-finalization'`을 남긴다. 진행 중 취소는 원래 소유자를 그대로 둔다. 같은 트랜잭션에서 읽은 결제가 이미 환불됐으면 늦게 도착한 실패이므로 아무것도 쓰지 않는다.
- 환불 성공 뒤 마무리(결제 문서가 `CANCELLED`이거나 `refundedAt`이 있을 때만):
  - `PENDING` + `REFUND_FAILED` 주문: 결제 예약(legacy는 일일 한도)을 `decrementHeld: false`로 돌려주고 `CANCELLED`·`cancellation.status = COMPLETED`로 닫는다. 원래 취소 사유를 지킨다.
  - 이미 `CANCELLED`이고 `owner: 'payment-finalization'`인 진행 기록: `COMPLETED`로 닫는다.
  - 그 밖(다른 소유자의 진행 중 취소, 배송 후 주문 등): 정산 정리·재배송비 환불까지 그 소유자가 맡으므로 건드리지 않는다.
- 손님 안내: 결제 전에 취소된 주문(`PENDING`, 시스템이 `payment_failed`로 닫음, `cancelledBeforePaymentAt`)의 결제를 환불했으면 `LATE_PAYMENT` 사유의 `ORDER_CANCELLED` 안내를 주문당 한 번 보낸다(키 `refund-notice:LATE_PAYMENT:{orderId}`). 결제한 뒤 취소한 주문은 취소 소유자가 안내하므로 보내지 않는다. 겹친 취소가 이미 알렸으면(`orders.refundNoticeKind`) 보내지 않는다. 환불이 실패하면 보내지 않고, 환불을 끝낸 시도가 보낸다. 환불을 끝낸 뒤 같은 결제의 완료·취소 웹훅이나 결제 확인이 다시 오면 그 키의 발송 기록이 없을 때만 다시 맡긴다(`resendLatePaymentRefundNotice()`, 자리가 없어 바로 환불한 늦은 결제 포함).
- 직접 증거: `p0-002-race.spec.ts`, `cancelled-before-payment.spec.ts`.

## 6. 결제 성공 최종화

`PaymentFinalizationService.finalizePaidOrder()`의 현재 구현을 설명한다.

### provider 상태 최종 방어

현재 구현은 다음을 자체 검사한다.

- 주문 존재 여부
- 전달된 provider 결제 상태가 `PAID`인지 여부
- 주문이 `canFinalize()` 가능한 상태인지
- PortOne 상점(storeId)·통화(currency)·채널(channel.type) 일치 여부
- PortOne 금액과 주문 금액 일치 여부
- 회차 reservation/capacity 조건

비`PAID` 입력은 상태 변경·환불·알림 없이 `payment_not_paid`로 종료한다. 정상 `PAID` 경로는
주문 수락, 결제 기록, reservation/capacity 수렴과 거래성 알림으로 이어진다. 이 설명은 현재
source behavior이며, 전체 release 회귀 통과를 뜻하지 않는다.

### 상점·통화·채널 검증

금액 검증보다 먼저 PortOne 재조회 결과의 상점·통화·채널을 확인한다(`apps/api/src/payments/portone-payment-context.ts`). 본 결제와 재배송비(§10)가 같은 규칙을 쓴다(2026-12-23 사용자 결정).

운영 runtime(`isProductionRuntime`)의 판정. 위에서부터 먼저 걸리는 것 하나로 정한다.

| 순서 | PortOne 재조회 결과 | 처리 |
|---|---|---|
| 1 | 상점이 `PORTONE_STORE_ID`와 다름, 상점·통화·채널·결제 금액 값이 하나라도 없음, 채널이 `LIVE`도 `TEST`도 아님, 금액이 유한한 숫자가 아님 | **멈춤**: 확정도 환불도 하지 않고 한 번 바로 알린다 |
| 2 | 통화가 `KRW`가 아니거나 채널이 `TEST` | **환불**: 한 번 자동 환불하고 운영 기록을 남긴다 |
| 3 | 금액이 다름 | 아래 "금액 검증" |
| 4 | 모두 맞음 | 확정 |

- 멈춤이 환불보다 먼저다. 우리 상점의 결제라고 확신할 수 없는 돈은 돌려주지도 않는다. 2와 3이 겹치면 2로 한 번만 환불한다.
- 운영에서 TEST 채널을 허용하는 설정은 없다. `PORTONE_STORE_ID`가 비어 있으면 같은 상점인지만 건너뛰고(기동할 때 경고) 응답에 상점 값이 있는지는 본다. 운영 설정 점검(`prod-config-check`)이 이 값의 존재와 consumer 값과의 일치를 확인한다.
- 비운영 runtime(스테이징·E2E stub·로컬)은 TEST 채널을 허용하고 없는 값은 건너뛴다. 값이 있는데 통화나(설정된 경우) 상점이 다르면 본 결제는 환불, 재배송비는 `400`이고 청구를 그대로 둔다. 회차 E2E의 가짜 PortOne은 운영 표식이 있으면 기동을 거부하므로 운영 판정과 함께 켜지지 않는다(`portone-payment-context.spec.ts`).

판정은 확정 트랜잭션 안에서, 이미 시작된 처리 **다음에** 적용한다. 확정 환불 표시가 있으면 그 키로, `PAID`로 기록된 취소 주문이면 `refundClaim`의 키로 끝낸다. 이미 확정된 주문은 `already_processed`로 끝나 환불·취소되지 않는다.

| 경로 | 환불(TEST·비KRW) | 멈춤 | 설정을 고친 뒤 |
|---|---|---|---|
| `PENDING`: 웹훅, 15분 정리, 손님 결제 확인 | 환불 뒤 `CANCELLED`(`payment_context_mismatch`) | `PENDING` 유지, 예약 유지 | 다음 웹훅·매분 정리·손님 확인이 원래 예약으로 확정 |
| `CANCELLED`/`timeout`: 웹훅, 10분 확인 | 환불, 취소 사유 유지 | 그대로 | 10분 작업이 한도를 다시 잡아 확정하거나, 자리가 없으면 늦은 결제로 환불 |
| 그 밖의 취소 주문(`payment_failed`, 손님·회차 취소 등) | 환불, 취소 사유 유지. `payments`에 기록하지 않음 | 그대로 | 10분 작업이 취소 주문 결제로 기록하고 환불(§5) |
| 취소가 진행 중인 `PENDING` | 환불 뒤 `CANCELLED` | 그대로 | §5의 취소 주문 환불 |

직접 증거: `payment-context-paths.spec.ts`.

**배포 주의**: 이전 버전 서버는 멈춤 표시(`paymentContextHold`)와 환불 사유 `payment_context_mismatch`를 모른다. 함께 도는 동안 멈춘 주문을 확정하거나 자동 환불을 사람에게 넘길 수 있다. 주문을 받는 회차가 없을 때 배포하고, 되돌리기 전에 남은 멈춤과 환불을 끝낸다. 절차는 `docs/specs/ops/mvp-sales-round-runbook.md` §10 "결제 확정 검증(#829) 배포와 되돌리기"가 소유한다.

#### 환불

`payment.context_mismatch` audit을 남기고, 확정 환불 소유 표시(`payment_context_mismatch`)와 운영 기록 `PAYMENT_CONTEXT_REFUNDED`(critical, 주문당 하나)를 같은 트랜잭션에 쓴 뒤 환불한다. 이후는 금액 불일치와 같다(소유 표시·키·10분 작업의 이어받기·`FINALIZATION_REFUND_FAILED`). 손님에게는 알림을 따로 보내지 않고 주문 상세의 취소 사유로 알린다. 늦은 결제 환불(`latePaymentRefundedAt`)로 기록하지 않는다. 기록이 커밋되면 운영자에게 바로 알린다(`ops-alerts.md` §1). 결제 설정이 틀리면 결제마다 기록이 열리므로 본 결제와 재배송비의 알림을 한 키로 묶어 30분에 한 번만 보낸다. 커밋 직후 서버가 멈추면 그 알림은 다시 보내지 않고 기록만 남는다. 기록은 아침 점검과 판매자 앱 "운영 확인"에도 보이며 관리자가 결제 채널 설정을 확인하고 닫는다. 운영 PortOne 상점에 LIVE 채널이 없으면 운영의 모든 결제가 이 경로로 환불된다.

소유 표시는 환불을 맡았다는 뜻이고, 요청 허가는 따로다. 확정 환불과 재배송비 환불은 사유와 상관없이 요청 바로 앞의 트랜잭션에서 소유권과 `providerCancelledAt`을 다시 본다. 그 사이 취소 웹훅이 왔으면 요청하지 않고 환불 완료로 기록한다. 불일치 환불은 운영에서 처음 시도와 이어받기 모두 그 전에 PortOne도 다시 읽는다.

| 다시 읽은 결과 | 처리 |
|---|---|
| `CANCELLED` | 요청하지 않고 환불 완료로 기록 |
| `PAID`, 멈춤 조건 | 요청하지 않는다. 키와 사유를 그대로 둔 채 표시를 `UNKNOWN`으로 두고 멈춘다. 자동 재시도 횟수는 세지 않는다. 10분 작업이 다시 읽어, 설정을 고쳤으면 같은 키로 끝낸다 |
| `PAID`, 그 밖 | 소유권을 다시 확인하는 트랜잭션에서 멈춤을 끝내고 같은 키로 요청 |

금액 불일치·늦은 결제·주문 취소 환불은 다시 판정하지 않고 기존 키로 끝낸다. 우리 결제로 확인한 뒤 시작했고, 설정 오류 하나로 손님의 모든 취소 환불이 서면 안 되기 때문이다. `PortoneClient.refund()`는 금액이 양의 정수가 아니면 요청하지 않는다(`INVALID_REFUND_AMOUNT`). PortOne은 금액이 빠진 취소를 전액 취소로 처리한다.

#### 멈춤

주문(재배송비는 청구)에 `paymentContextHold { status: 'HELD', field, heldAt, alertAttemptedAtMs, alertSettledAt }`를 남긴다. `updatedAt`은 바꾸지 않는다.

- 알림: `PAYMENT_CONTEXT_HELD`(critical, 관리자만 닫기, 결제당 하나)를 만들고 알림이 실제로 나갔는지까지 확인한다. 나가지 않았으면(전송 실패, 보내기 전후 중단) 마지막 시도에서 10분이 지난 다음 확인이 다시 보낸다. 보낸 직후 기록 전에 중단되면 한 번 더 갈 수 있다. 나갔거나 알림이 설정되지 않은 환경이면 `alertSettledAt`을 적고 그 뒤로는 아무것도 쓰지 않는다. `payment.context_mismatch` audit은 처음 멈출 때만 남긴다. 멈춤이 끝난 뒤 다시 멈추면 닫힌 기록을 다시 열어 새로 알린다. 같은 멈춤에서 사람이 먼저 닫은 기록은 다시 열지 않으며, 주문은 계속 멈춰 있고 계속 확인한다.
- 자리: 멈춘 `PENDING` 주문은 시간 초과, 늦게 온 결제 실패·부분 취소 웹훅, `404`·비결제 조회 결과로 취소하지 않는다. PortOne이 `CANCELLED`라고 할 때만 닫는다.
- 다시 확인: `PENDING`은 15분이 지나면 매분 정리 작업이, 취소 주문은 10분 작업이 30분 간격으로 본다. 취소 사유와 72시간 제한을 따지지 않는다(`paymentContextHold.status` 단일 조건, 복합 인덱스 불필요).
- 웹훅 응답은 `200`(`{ ok: false, reason: 'payment_context_on_hold' }`)이다. 재전송으로 풀리는 문제가 아니고, 위 작업이 모든 멈춘 결제를 다시 확인하므로 재전송에 기대지 않는다. 운영 기록을 남기지 못했으면 오류로 답해 재전송을 받는다.
- 끝: 확정, 환불 요청 허가, PortOne의 취소 확인과 같은 트랜잭션에서 표시를 `RELEASED`로 바꾸고 열린 `PAYMENT_CONTEXT_HELD`를 `RESOLVED`로 닫는다(`resolution` 없음).
- 돌려줘야 하는 결제면 PortOne 콘솔에서 취소한다. `Transaction.Cancelled` 웹훅이나 위 작업이 `PENDING` 주문을 닫고 멈춤을 끝낸다.
- 손님이 취소하면: 결제 기록이 없어 결제 전 주문처럼 취소되고 예약이 풀린다. 돈은 멈춘 채 남고 기록도 열려 있다. 설정을 고치면 10분 작업이 환불한다.
- 손님이 다시 결제하면: 같은 주문은 PortOne 결제 ID가 같아 PortOne이 이중 결제를 막는다. 같은 회차에서 같은 상품을 다시 주문하면 서버가 `PAYMENT_ON_HOLD`로 거절한다. 다른 상품의 새 주문은 막지 않으므로 화면이 다시 결제하지 않게 안내한다.
- 손님 안내(2026-12-23 사용자 승인): 주문 응답의 `paymentOnHold`와 `redeliveryPayment.onHold`가 `true`면 주문 상세·MY 목록·결제 직후 화면·재배송비 안내에 "결제를 확인하고 있어요. 다시 결제하지 마세요."를 보이고, 자동 취소·장바구니 안내와 이어서 결제·다시 주문·재배송비 결제 버튼을 숨긴다. 멈춘 동안 취소된 주문도 같다. 멈춘 재배송비는 `canPay: false`다. 필드가 없는 이전 API 응답에서는 화면이 바뀌지 않는다.
- 응답에는 멈췄는지만 참·거짓으로 싣는다. `paymentContextHold`·`providerCancelledAt`·`finalizationRefund`(불일치 항목·사유·환불 키)는 손님·판매자·기사·관리자 주문 응답에 싣지 않는다(`orders-query.service.ts`의 `normalizeOrder()`).

- 결제 정보 재요청: 멈춘 주문의 이어서 결제·같은 결제 시도 재요청(취소됐어도)과 멈춘 재배송비의 청구 생성은 409 `PAYMENT_ON_HOLD`와 위 문장으로 거절한다(`_lib/payment-on-hold-rejection.ts`). 소비자 앱은 이 거절을 받으면 결제 시도 ID를 지우지 않는다. 지우면 다음 누름이 새 주문이 되어 이중 결제가 된다.

### 결제사에서 전액 취소된 결제

PortOne이 `CANCELLED`라고 확인된 결제는 주문(재배송비는 청구)에 `providerCancelledAt`을 남기고 지우지 않는다. 취소 전에 읽은 `PAID` 응답이 늦게 도착해도, 확정 트랜잭션과 새 환불의 소유권 트랜잭션이 이 기록을 보고 아무것도 하지 않는다(`provider_cancelled`).

- 남기는 곳: `Transaction.Cancelled` 웹훅과 PortOne을 읽는 모든 자리. 본 결제·확정 환불·재배송비 서비스마다 `readProviderPayment()` 하나로 읽고, 이 함수가 `CANCELLED`를 웹훅과 같게 처리한 뒤 돌려준다. 예외는 셋이다. 본 결제 환불(`PaymentRefundService`)은 `payments.status = CANCELLED`로 완료하며, 부분 취소·분쟁 기록 중의 상태 확인은 같은 처리를 직접 부르며, 영수증 조회는 상태를 쓰지 않는다. `provider-payment-read-contract.spec.ts`가 직접 호출 자리를 고정한다. 부분 취소는 남기지 않는다.
- 기록, 멈춤 해제, `PAYMENT_CONTEXT_HELD` 닫기, `PENDING` 주문의 취소(청구는 `FAILED`)를 한 트랜잭션에서 한다. 멈춘 적이 없는 결제도 같다.
- 이미 확정된 주문은 상태를 바꾸지 않고 취소 사실과 `PROVIDER_REVERSAL_DETECTED`를 한 트랜잭션에 남긴다. 하나만 남는 상태는 없고, 알림은 커밋 뒤에 보낸다. 우리 환불의 결과면 둘 다 남기지 않는다. 이 표시는 관리자 환불·배송 후 환불·회차 취소의 결과를 바꾸지 않는다. 조회로 알게 된 취소도 PortOne 응답의 마지막 취소 ID를 써 취소 웹훅과 같은 기록에 합친다.
- 확정 환불이 끝나지 않은 주문에는 취소 사실만 남기고, 그 환불을 맡은 시도가 요청 없이 끝낸다.
- 취소 중이던 `PENDING` 주문에 `PAID` 결제 기록이 남아 있으면 취소 사실을 남긴 뒤 그 환불을 요청 없이 완료로 맞추고, 같은 경로가 그 취소의 사유로 주문을 닫는다. 결제 기록이 없으면 바로 그 취소의 사유로 닫는다.
- 대기 주문을 닫는 transaction은 회차 쓰기 줄의 앞줄을 쓴다. 차례를 얻지 못하면 웹훅은 오류로 답하고 주기 작업은 다음 실행이 닫는다. PortOne 조회와 환불 요청은 줄 밖에서 한다.
- 정상 결제(`PAID`)로 기록된 재배송비가 취소되면 `PAID`는 그대로 두고 취소 사실과 `PROVIDER_REVERSAL_DETECTED`(critical, `chargeId`, `paymentId: null`, 키 `provider-reversal:charge:{chargeId}`)를 한 트랜잭션에 남긴다. 이 청구로는 재배송을 재개하거나 환불 없이 종결할 수 없고, 손님 화면은 고객센터로 안내한다. 우리가 환불하는 재배송비(`refundClaim` 있음, 취소·취소 진행 주문)는 되돌림으로 기록하지 않는다. 주문을 취소하면 요청 없이 `REFUNDED`가 된다.
- 조회는 됐는데 이 처리가 실패하면 조회 실패(`PAYMENT_LOOKUP_FAILED`)로 기록하지 않는다. 웹훅은 오류로 답해 결제사의 재전송을 받고, 주기 작업은 로그만 남기며, 손님 확인은 저장된 최신 상태로 답한다. 대기 중이면 다음 확인이 다시 처리한다.
- 남는 틈: 조회하는 사이 확정됐는데 그 처리가 실패하고 취소 웹훅도 끝내 오지 않은 경우. 확정된 결제는 주기적으로 조회하지 않으므로, 확정 뒤의 취소는 원래부터 웹훅이 와야 안다.
- 정상 결제를 막지 않는 근거: PortOne V2 결제 연동 문서는 같은 `paymentId`로 여러 번 시도할 수 있지만 결제 성공은 한 번뿐이라고 정한다. 취소된 결제는 이미 한 번 성공한 결제다. 취소 뒤 같은 ID로 다시 결제하는 경우를 따로 적은 문장은 찾지 못했다.

### 금액 검증

```text
PortOne payment.amount.total === orders.totalAmount
```

불일치 시:

1. `payment.amount_tampered` audit 기록
2. 주문의 `finalizationRefund` 소유 표시를 먼저 기록한 뒤 PortOne 전액 환불 시도
3. 환불이 끝났고 주문이 아직 `PENDING`이면 `amount_mismatch` 사유로 `CANCELLED`
4. 연결된 capacity/reservation 반환

환불 결과가 불명확(throw·시간 초과 포함)하면 소유 표시를 `UNKNOWN`으로 남기고 `FINALIZATION_REFUND_FAILED` 운영 이슈를 기록한다. 다음 시도는 PortOne 재조회로 상태를 확인한 뒤에만 다시 환불을 요청한다. 같은 소유 표시는 늦은 결제 환불(회차·legacy)에도 쓰인다.

환불 요청은 소유 표시에 고정한 `Idempotency-Key`(`finalizationRefund.providerKey`, `ghr-finalization-refund-<uuid>`)와 함께 보낸다. 키는 처음 소유할 때 정하고, 불명확한 결과 뒤 재조회를 거친 재요청과 소유 인계(만료·`UNKNOWN`)에서도 같은 키를 그대로 쓴다. 이 필드가 생기기 전의 소유 표시처럼 키가 없거나 형식이 맞지 않으면 인계할 때 새 키를 정한다(그 이전 요청은 키 없이 나갔다). 본 결제 환불·재배송비 환불(`refundClaim.providerKey`)과 같은 규칙이다.

클라이언트가 보낸 금액을 최종 검증값으로 사용하지 않는다.

### 확정과 확정 환불의 배타성

확정 트랜잭션과 확정 환불 소유권 획득은 같은 주문·결제 문서를 읽고 주문에 쓴다. 겹치면 먼저 커밋한 쪽만 남는다.

- 확정이 먼저면 확정 환불을 시작하지 않고 `already_processed`로 끝낸다. 확정된 주문은 이 경로로 환불하지 않는다.
- 확정 환불 표시가 있으면(`CLAIMED`·`UNKNOWN`·`REFUNDED`, 만료 포함) 주문을 확정하거나 결제를 `PAID`로 기록하지 않는다. 같은 결제가 나중에 정상 금액·한도로 판정돼도 그 환불을 끝낸다.
- 한 결제의 환불 키는 하나다. 만료는 이어받을 권한만 준다. 이어받을 때 `providerKey`와 사유 분류(`reason`)를 그대로 쓴다. 결제 문서가 이미 `PAID`면 `refundClaim`이 소유하므로 `PaymentRefundService`로 끝낸다.
- `PaymentRefundService`는 처음 소유할 때와 이어받을 때 모두 같은 트랜잭션에서 주문의 확정 환불 표시를 읽는다. 결제 쪽 키가 없으면 확정 환불 키를 이어 쓰고 PortOne을 먼저 확인한다. 유효한 두 키가 다르면 요청하지 않고 `AUTO_REFUND_FAILED`를 남긴 뒤 `503`(`RefundOwnershipConflictException`)으로 끝낸다.
- 같은 키의 재요청은 처음 보낸 사유를 그대로 쓴다(확정 환불은 `reason` 분류의 고정 문구, 본 결제 환불은 `refundClaim.reason`). 금액은 두 경로 모두 PortOne 결제 전액이고, 재요청 전에 PortOne 금액과 같은지 확인한다.
- 이 버전이 모르는 소유자·상태·사유의 표시는 결제가 `PAID`여도 덮어쓰거나 환불하지 않는다. 기한이 지났으면 운영 기록(확정 환불 경로는 `FINALIZATION_REFUND_FAILED`, 본 결제 환불 경로는 `AUTO_REFUND_FAILED`)을 남기고 `503`으로 끝낸다.

| 확정 환불 표시 | `PENDING` | `CANCELLED` | 확정된 주문(`ACCEPTED`·`RECRUITING` 이후) |
|---|---|---|---|
| 없음 | 확정, 금액 불일치·받을 수 없는 결제면 환불, 우리 결제인지 모르면 멈춤 | `timeout`이면 재확보 뒤 확정·환불, 그 밖은 취소 주문 환불 | `already_processed` |
| `CLAIMED`, 5분 안 | `503`, 주문 그대로 | `503`, 주문 그대로 | `already_processed` |
| `CLAIMED` 만료·`UNKNOWN` | 재조회 → 같은 키로 환불 → `CANCELLED` | 재조회 → 같은 키로 환불 | 환불하지 않음. 10분 작업이 운영 기록 1회 |
| `REFUNDED` | `CANCELLED`로 닫음(금액 불일치·받을 수 없는 결제면 닫는 쪽과 상관없이 `amount_mismatch`·`payment_context_mismatch`) | 변경 없음 | `already_processed` |
| 모르는 표시, 기한 지남 | `503`, 주문·표시 그대로. 운영 기록 | `503`, 표시 그대로. 운영 기록 | `already_processed` |

호출자별 처리 중(`503`) 응답: 웹훅은 그대로 `503`, 손님 결제 확인은 오류 없이 현재 주문 상태, 주기 작업은 로그만 남기고 다음 건으로 넘어간다. 늦은 결제 환불 안내는 환불 완료를 커밋한 시도가 보낸다. 완료를 커밋한 직후 안내 전에 프로세스가 멈추거나 커밋 응답을 잃으면, 같은 결제의 웹훅이나 결제 확인이 다시 올 때 발송 기록이 없으면 다시 맡긴다(위 "손님 안내"). 다시 오지 않으면 안내가 빠진 채 남는다(`docs/BACKLOG.md`의 `CANCEL-FINISH-STEPS-RESUME`).

중단된 확정 환불은 §8의 10분 작업이 이어서 끝낸다. 직접 증거: `finalization-refund-exclusion.spec.ts`.

### 정상 결제

호출자가 실제 `PAID` 결제만 전달했다는 전제 아래 현재 finalization은:

- `saleType === 'group'` → `RECRUITING`
- 그 외 → `ACCEPTED`
- `payments/{orderId}`를 `PAID`로 기록
- 법정 보관용 retention record 생성
- `ORDER_ACCEPTED` 또는 `GROUP_JOINED` 알림 요청

### 회차 주문(`schemaVersion: 2`)

- 정상 `PENDING` 결제는 기존 `checkoutReservation`을 transaction에서 consume한다.
- reservation이 없으면 정상 결제 최종화를 완료하지 않는다.
- 주문/결제/capacity가 한 transaction 경계에서 중복 적용되지 않도록 처리한다.
- 확정 transaction은 주문 만들기와 같은 회차 쓰기 줄에 선다(orders.md §5). 이미 낸 돈이라 기다리는 주문 만들기보다 앞이다. 줄을 짧게 잡도록 왕복은 세 번이다: 이 주문의 문서(주문·결제·예약), 여러 주문이 함께 고치는 문서(회차·회차 상품·옵션 재고), 저장.
- 15초를 기다려도 차례가 오지 않으면 아무것도 쓰지 않고 `503`(`retryable: true`)이 된다. 환불하지 않고 주문도 그대로이므로 다음 확인이 처음부터 다시 한다. 웹훅은 `503`으로 답해 PortOne이 다시 보내고, 손님 화면은 다음 결제 확인을 보내며, 둘 다 없어도 15분 정리(§7)가, `timeout`으로 닫힌 주문이면 10분 작업(§8, 닫힌 지 72시간이 지났어도)이 확정한다. 직접 증거: `round-write-line.spec.ts`.

## 7. 15분 `PENDING` 수렴

`PaymentsService.cleanupPendingOrders()`는 매분 실행하며 15분보다 오래된 `PENDING` 주문을 찾는다.
PortOne 조회는 최대 4건씩만 동시에 보내고, 같은 프로세스에서 이전 실행이 끝나기 전의 다음 실행은 건너뛴다.

중요: 현재 동작은 **바로 삭제하거나 무조건 취소하지 않는다.**

각 주문마다 PortOne 원격 결제를 먼저 조회한다.

| 원격 결과 | 처리 |
|---|---|
| `PAID` | 정상 finalization 시도 |
| `FAILED`·`CANCELLED`(결제를 시도했지만 실패·취소로 끝남) | `payment_failed` 취소. 실패 웹훅이 오지 않은 경우다. 멈춘 주문(§6)은 `CANCELLED`일 때만 닫는다 |
| `PARTIAL_CANCELLED`(확정 전에 결제사에서 일부만 환불됨) | 남은 금액이 있으므로 닫지 않고 `PROVIDER_REVERSAL_DETECTED` 운영 이슈를 주문당 한 번 기록. 결제사에서 나머지까지 환불하면 다음 실행이 `payment_failed`로 닫는다 |
| `READY`·`PAY_PENDING`·`VIRTUAL_ACCOUNT_ISSUED`(돈이 잡히지 않음) | `timeout` 취소. 멈춘 주문은 그대로 |
| 서버가 모르는 상태 | 결제 없음으로 보지 않고 아래 조회 오류와 같이 둔다 |
| `404 + PAYMENT_NOT_FOUND` | `timeout` 취소. 멈춘 주문은 그대로 |
| 인증/네트워크/기타 조회 오류 | 주문 상태를 추측해 취소하지 않고 `PAYMENT_LOOKUP_FAILED` 운영 이슈 기록. 알림은 30분에 한 번만 보낸다. 그 뒤 주문이 확정되거나 시스템이 닫거나 확정 환불이 끝나면(사람이 취소한 주문은 결제가 환불된 기록이 있으면) 10분 작업이 기록을 닫는다 |

주문을 닫는 transaction이 회차 쓰기 줄에서 차례를 얻지 못하거나 Firestore 일시 오류로 끝나면 주문은 `PENDING` 그대로다. 조회 실패가 아니므로 `PAYMENT_LOOKUP_FAILED`나 작업 실패 알림을 남기지 않고, 나머지 주문을 계속 처리한 뒤 다음 실행(1분 뒤)이 다시 닫는다. 결제 실패 웹훅이 닫지 못한 주문도 여기서 닫는다.

`PAID` 주문의 finalization 실패(취소 뒤 환불 실패 포함)는 조회 실패가 아니므로 `PAYMENT_LOOKUP_FAILED`로 기록하지 않고 로그만 남긴다. 환불 실패는 환불 경로가 `AUTO_REFUND_FAILED`로 따로 기록한다. 조회한 뒤의 취소나 결제사 취소 처리가 실패해도 같다. 주문이 `PENDING`이면 다음 실행이 다시 처리한다.

취소가 진행 중인데 이미 확인된 결제(`PAID` 기록)가 남은 주문은 바로 닫지 않는다. PortOne 상태에 맞춰 그 환불을 먼저 끝내고(`retryCancelledOrderRefund()`) 그 경로가 주문까지 닫는다.

끝나지 않은 확정 환불이 있는 주문은 PortOne 조회·취소 없이 건너뛴다. §8의 10분 작업이 환불을 끝내고 닫는다. 10분 작업의 조회 조건에 걸리지 않는 표시(`status` 없음)는 이 정리 작업이 운영 기록으로 한 번 넘긴다.

자동 재시도 상한: `cancellation.status = REFUND_FAILED`이고 `autoRefundFailures`가 `AUTO_REFUND_RETRY_LIMIT`(5) 이상인 주문은 PortOne 조회 없이 건너뛴다. 그 뒤로는 운영 조치(`AUTO_REFUND_FAILED`의 `RETRY_REFUND`)나 PortOne 웹훅 재전송이 맡는다. 직접 증거: `payments.service.spec.ts`의 `PENDING 정리 작업의 취소 뒤 환불 실패 처리` 블록.

legacy 비택배 주문은 취소 시 daily cap을 반환하고, `schemaVersion: 2` 회차 주문은 reservation을 `timeout`이면 `EXPIRED`, `payment_failed`면 `RELEASED` 처리해 확보량을 반환한다. 직접 증거: `pending-cleanup-cancel-reason.spec.ts`.

## 8. 늦은 결제

회차 주문에서는 timeout 취소 뒤 실제 PortOne 결제가 늦게 `PAID`로 확인될 수 있다.

현재 `canFinalize()`은 다음 주문을 다시 수렴 대상으로 허용한다.

- `PENDING`
- 시스템이 `timeout`으로 닫았고(`systemCloseReason()`) 아직 late-payment refund가 확정되지 않은 `CANCELLED` 주문

사람이 취소할 때 적은 사유도 같은 `cancelReason` 칸에 들어가므로 값만 보지 않는다. `systemCloseReason()`(`order-cancellation-state.ts`)은 `cancellation` 기록과 `cancelledBeforePaymentAt` 표시가 모두 없을 때만 시스템이 닫은 주문으로 본다(닫은 뒤 확인된 결제의 환불 실패로 결제 확정 경로가 새로 만든 기록은 예외). 하나라도 있으면 사람이 취소한 주문이고, 늦은 결제는 주문을 되살리지 않고 환불한다. 시간 초과로 닫힌 주문을 손님이 다시 취소한 경우도 같다.

회차(`schemaVersion: 2`) timeout 취소 주문의 늦은 결제 처리:

1. 같은 회차/상품/배송지 한도를 다시 확보하려 시도한다.
2. 재확보 성공 → 새 reservation을 consume하며 정상 주문으로 최종화한다.
3. 재확보 실패 → PortOne 전액 환불 후 `latePaymentRefundedAt`과 `CANCELLED` payment 기록으로 수렴한다.

재확보는 1인 상한도 본다. 같은 손님이 그 회차에서 이미 결제한 같은 상품의 수량(`CONSUMED` 예약)과 합쳐 상한을 넘으면 자리가 없는 때와 같이 환불하고 `LATE_PAYMENT` 안내를 한 번 보낸다. 결제하지 않은 다른 예약(`HELD`)은 세지 않는다.

닫힌 주문을 만든 뒤에 같은 손님이 같은 회차 상품을 다시 주문해 결제까지 했으면, 자리와 상한이 남아도 되살리지 않고 똑같이 환불하고 안내한다. 손님은 처음 주문이 취소됐다고 안내받고 새로 샀으므로 되살리면 두 번 사게 된다.

- 1인 상한을 보려고 읽은 `CONSUMED` 예약만 쓴다. 회차 상품(`roundItemId`)이 하나라도 같고 예약의 `createdAt`이 닫힌 주문의 `createdAt`보다 뒤면 다시 산 것이다. 옵션과 배송지는 보지 않는다.
- 먼저 결제해 둔 주문, 결제하지 않은 예약(`HELD`), 취소한 주문(`RELEASED`), 다른 손님·가게의 주문은 세지 않는다. 닫힌 주문의 `createdAt`을 읽을 수 없으면 보지 않고 확정한다.
- 두 주문의 결제가 모두 늦게 확인되면 먼저 확인된 하나만 확정한다. 되살린 예약의 `createdAt`은 되살린 시각이라 다른 주문보다 뒤다.
- 환불 분류는 자리가 없는 때와 같은 `late_capacity_round`다.

직접 증거: `late-payment-customer-limit.spec.ts`.

아직 `PENDING`인 회차 주문의 결제가 `PAID`인데 결제 예약(15분)이 만료 시각을 지난 경우(웹훅 지연·누락, 생성 15분 뒤만 보는 scheduler)에는 그 예약이 아직 `HELD`라면 그대로 소비해 `ACCEPTED`로 확정한다. 해제된 적 없는 `HELD` 예약은 한도를 계속 차지하고 있어 소비해도 한도를 넘지 않는다. 해제 뒤 재확보하면 그 사이 다른 주문이 자리를 가져가 결제 고객이 환불될 수 있어 쓰지 않는다. 결제 확인 없는 일반 consume은 만료 예약을 계속 거부한다.

따라서 “timeout 뒤 webhook은 무조건 무시” 또는 “timeout 주문은 무조건 삭제”는 잘못된 구현 가정이다.

### 웹훅 밖 늦은 결제 수렴(`reconcileCancelledOrderPayments`)

위 늦은 결제 처리는 결제 완료 웹훅이나 손님 결제 확인 요청이 와야 시작된다. 주문이 `timeout`(15분 수렴)이나 `payment_failed`(결제 실패 웹훅이나 15분 수렴)로 먼저 취소된 뒤 결제가 늦게 완료되고 웹훅까지 빠지면, 손님 돈은 빠져나갔는데 주문은 취소된 채 남는다(2026-11-28 야간 감사 MONEY-2). `PaymentsService.reconcileCancelledOrderPayments()`가 10분마다(`@Cron`, Cloud Run에서는 Cloud Scheduler 작업 `payments-reconcile-cancelled-orders`) 이 주문을 PortOne에 다시 묻는다.

- 대상 세 가지. 앞의 둘은 `latePaymentRefundedAt`·`finalizationRefund`가 있거나 취소가 진행 중이면 그 경로가 소유하므로 보지 않는다. 결제사에서 전액 취소된 주문(`providerCancelledAt`)은 어느 쪽이든 보지 않는다.
  - 시스템이 `timeout`·`payment_failed`로 닫았고(`systemCloseReason()`) `updatedAt`이 72시간 안인 주문(`orders` `status`·`cancelReason`·`updatedAt` 복합 인덱스).
  - 손님·가게·관리자·회차 취소로 결제 전에 끝난 주문. 취소를 끝낸 트랜잭션이 남긴 `cancelledBeforePaymentAt`이 72시간 안인 것만 본다. 취소가 진행 중일 때 실패 웹훅이나 15분 정리가 먼저 닫아도 같은 트랜잭션에서 그 취소의 사유로 닫고 취소와 이 표시를 함께 끝낸다(자리는 한 번만 돌려준다)(단일 필드 조건, 이 필드가 없는 예전 취소는 찾지 않는다). `PAID`면 취소 주문의 결제로 환불한다.
  - 결제가 멈춘 취소 주문(§6). 취소 사유·기간·`cancellation`과 상관없이 본다. 확정 환불이 끝나지 않았으면 위의 환불 이어받기가 본다.
- 결제된 것을 확인했지만 끝내지 못한 주문은 72시간과 상관없이 이어받는다. `CANCELLED` 주문의 `PAID`를 확인하면(이 작업, 닫힌 주문에 온 늦은 웹훅) 확정을 시작하기 전에 `orders/{orderId}.latePaymentUnsettledAt`을 남기고, 확정·환불 결과가 나오면 `null`로 지운다. 확정이 `503`(회차 쓰기 줄, §6)이나 다른 오류로 실패하거나 도중에 멈추면 표시가 남아 다음 실행이 다시 처리한다(단일 필드 조건, 간격은 아래 30분).
  - 확정 환불(`finalizationRefund`)·진행 중인 취소처럼 다른 경로가 맡았거나, 주문이 `CANCELLED`가 아니거나, PortOne에서 결제가 취소됐거나, 결제가 멈췄으면(멈춤 표시가 기한 없이 다시 확인하게 한다) 표시를 지우고 더 보지 않는다. 자동 재시도를 멈춘 환불도 결과가 나온 것이라 지운다.
  - 표시를 남기지 못한 채 확정도 실패하면 표시를 한 번 더 남긴다. 그것도 실패하면 10분 작업은 나머지 주문을 모두 처리한 뒤 그 실행을 실패로 끝내 작업 실패 알림을 보내고, 웹훅은 확정의 오류로 답해 PortOne이 다시 보내게 한다.
  - 닫힌 지 72시간이 넘었는데 또 실패하면 운영 기록 `PAYMENT_LOOKUP_FAILED`(critical, 키 `late-payment-unsettled:{orderId}`)를 주문당 한 번만 남긴다. 다시 시도는 계속한다. 나중에 처리돼도 기록은 저절로 닫지 않는다.
  - 직접 증거: `unsettled-late-payment.spec.ts`.
- 주문별 조회 간격 하한 30분. 대상 확인과 조회 시각(`orders/{orderId}.latePaymentCheckedAtMs`, epoch ms) 기록을 한 트랜잭션에서 해 여러 서버·겹친 실행에서도 지킨다. `status`·`cancelReason`·`updatedAt`은 바꾸지 않는다.
- 실행당 최대 50건(조회한 적 없는 주문부터)이고, 조회 기한이 없는 멈춘 주문은 따로 최대 20건을 뒤에 본다. 멈춘 주문이 많아도 72시간 기한이 있는 주문의 자리가 줄지 않는다. PortOne 동시 4건, 같은 프로세스에서 이전 실행이 끝나기 전의 다음 실행은 건너뛴다.
- PortOne이 `PARTIAL_CANCELLED`면 남은 금액이 있으므로 `PROVIDER_REVERSAL_DETECTED` 운영 이슈를 주문당 한 번 기록한다(§7 표와 같은 키). 저절로 환불하지 않는다.
- PortOne이 `PAID`면 웹훅과 같은 `finalizePaidOrder()`로 넘긴다. 확정 로직을 따로 두지 않는다. 그래서 `timeout`은 위 늦은 결제 처리(한도 재확보 → 확정, 실패 → 환불)를, `payment_failed`는 취소 주문 결제 환불(`cancelled_paid_refunded`)을 그대로 따른다. 웹훅과 겹쳐도 finalize 트랜잭션의 상태 확인으로 한 번만 반영된다.
- `PAID`가 아니거나 `404`(`PAYMENT_NOT_FOUND`, E2E 가짜 PortOne의 `E2E_PAYMENT_OUT_OF_SCOPE`)면 아무것도 바꾸지 않는다. `CANCELLED`면 §6 "결제사에서 전액 취소된 결제"대로 기록한다. 그 밖의 조회 오류·시간 초과·확정 오류는 상태를 바꾸지 않고 `[LatePaymentScheduler]` 로그(상태·유형만)를 남긴 뒤 다음 간격에 다시 본다.

### 중단된 환불 마무리

같은 10분 작업이 늦은 결제 확인에 앞서 끝나지 않은 환불 세 가지를 이어받는다. 소유 표시를 남긴 뒤 프로세스가 내려가거나 결과가 불명확한 환불이 대상이고, 웹훅 재전송이 없어도 동작한다. 세 조회 모두 단일 필드 조건이라 복합 인덱스가 필요 없다. 각각 실행당 최대 50건, 동시 4건이고 한 건의 실패가 나머지를 막지 않는다.

확정 환불(`orders.finalizationRefund`):

- 대상: `status`가 `REFUNDED`가 아니고 `expiresAt`이 지난 주문. 주문 상태·취소 사유·기간과 상관없다.
- PortOne을 다시 읽어 `CANCELLED`면 요청 없이 기록만 맞추고, `PAID`면 같은 키로 환불한다. 끝나면 `PENDING` 주문을 닫고(금액 불일치·받을 수 없는 결제), 늦은 결제면 손님에게 안내한다.
- 상한: 이어받은 횟수(`finalizationRefund.autoRetryCount`)가 `AUTO_REFUND_RETRY_LIMIT`(5)에 닿으면 요청하지 않고 PortOne을 한 번 더 읽는다. 이미 `CANCELLED`면(마지막 요청의 응답만 잃은 경우) 기록을 맞추고 닫는다. 아니거나 조회가 실패하면 `FINALIZATION_REFUND_FAILED`를 남긴 뒤 `autoRetryExhaustedAt`을 적어 다시 보지 않는다.
- 이 버전이 읽을 수 없는 표시는 요청하지 않고 바로 같은 방식으로 넘긴다. 표시의 원래 값은 지킨다.
- 넘긴 뒤: 사람이 PortOne을 확인한다. `PENDING` 주문은 그동안 회차 예약을 계속 잡고 있다. 읽을 수 있는 표시면 콘솔 환불의 `Transaction.Cancelled` 웹훅이나 `Transaction.Paid` 재전송이 주문과 표시를 닫는다. 그 웹훅도 오지 않거나 읽을 수 없는 표시면 자동으로 닫히지 않는다.

취소가 끝난 주문의 본 결제 환불(`payments.refundClaim`):

- 대상: `refundClaim.expiresAt`이 지난 결제 중 주문이 `CANCELLED`이고, 취소가 끝났거나(진행 기록 없음·`COMPLETED`) 이 경로가 만든 `REFUND_FAILED`(`owner: 'payment-finalization'`)인 것. 손님·관리자가 `PENDING` 주문을 취소한 뒤 늦게 결제된 경우가 여기 든다. 다른 취소 소유자가 진행 중인 취소(`REFUNDING`·`LOCAL_*` 등)와 취소되지 않은 주문은 건드리지 않는다. 이 판정은 환불 소유권 트랜잭션이 최신 주문으로 다시 한다(§9).
- 늦은 결제 확인도 `finalizePaidOrder()`에 자동 호출임을 넘겨 같은 상한·중단 판정을 받는다. 사람에게 넘긴 환불을 다시 요청하지 않는다.
- PortOne을 다시 읽은 뒤 같은 키로 끝낸다. 상한(`refundClaim.autoRetryCount`)과 마지막 재조회는 확정 환불과 같고, 넘길 때는 `AUTO_REFUND_FAILED`와 `refundClaim.autoRetryExhaustedAt`을 남긴다. 두 표시의 키가 다르거나 읽을 수 없는 표시면 요청하지 않고 바로 넘긴다.
- 넘긴 뒤: 콘솔에서 환불해도 `Transaction.Cancelled` 웹훅은 이 결제 문서를 바꾸지 않는다. 운영 조치 `RETRY_REFUND`가 PortOne을 다시 읽어 닫는다. 키가 다르거나 읽을 수 없는 표시는 이 조치로도 닫히지 않는다.

재배송비 환불(`orderCharges.refundClaim`):

- 찾는 법: 취소(진행) 주문이나 필요 없어진 결제를 `PAID`로 기록하는 트랜잭션이 환불 대기 표시(`READY`, 5분 기한, 키 포함)를 함께 남긴다. 작업은 `refundClaim.expiresAt`이 지난 청구만 읽는다. 정상 재배송비에는 이 표시가 없어 쌓여도 읽지 않는다. `expiresAt`이 숫자가 아니거나 없는 표시는 조회되지 않아 작업이 찾지도 넘기지도 않는다.
- 대상: 웹훅 재전송이 환불을 이어 가는 조건(`continuedChargeRefund()`: 취소된 주문이거나 `unneededPaidAt`·`paymentContextMismatch`)과 같다. 취소가 진행 중(`isOrderCancellationInProgress()`)이고 주문이 아직 `CANCELLED`가 아니면 그 소유자가 끝내므로 제외한다. 이미 `CANCELLED`면 취소 표시와 상관없이 이어받고, 실행 중인 다른 시도와는 청구의 claim으로 조정한다. 표시가 있어도 정상 재배송비는 환불하지 않는다. 환불 소유권 트랜잭션이 최신 주문으로 판정하며, 대상이 아니면 아무것도 쓰지 않고 50건 상한도 쓰지 않는다.
- PortOne을 다시 읽은 뒤 저장된 키와 첫 사유로 끝낸다. 상한(`refundClaim.autoRetryCount`)과 마지막 재조회는 본 결제와 같고, 넘길 때 `AUTO_REFUND_FAILED`(청구당 하나)와 `refundClaim.autoRetryExhaustedAt`을 남긴다. 다음은 묻거나 환불하지 않고 바로 넘긴다: 주문 문서나 주문 상태가 없음, 이 버전이 읽을 수 없는 표시, 청구 문서 ID·PortOne 결제 ID·주문·가게가 서로 다름, `unneededPaidAt`이 있는데 주문의 마지막 유료 보류에 연결된 결제(재배송 대기 중이거나 그 결제로 재개한 주문. 고객 사유 종결은 제외). 뒤의 두 경우는 웹훅 재전송과 `RETRY_REFUND`도 환불하지 않는다.
- 기록과 알림: 넘기는 순간에는 사람이 닫은 기록도 한 번 다시 열어 알린다. `autoRetryExhaustedAt`이 있으면 기록을 건드리지 않아 그 뒤 닫은 기록은 다시 열리지 않는다. 넘기기 전에 닫은 기록은 다음 실패가 다시 연다.
- 넘긴 뒤: `expiresAt`을 비워 조회에서 뺀다. 운영 조치 `RETRY_REFUND`는 같은 키와 첫 사유로 이어 가고, 실패해도 기한을 비운 채로 둔다. 주문 문서가 없거나 모르는 소유자의 표시는 이 조치로도 닫히지 않는다.
- 배포 중 주의: 예전 서버는 환불 표시를 통째로 다시 써서 `autoRetryCount`와 `autoRetryExhaustedAt`을 지울 수 있다. 그러면 새 서버가 횟수를 처음부터 다시 세거나 넘긴 환불을 한 번 더 이어받는다. 키는 유지되고 요청 전에 PortOne을 먼저 읽는다.
- 주문을 확인할 수 없을 때 `unneededPaidAt`이 있는 청구의 처리는 호출자마다 다르다.

| 주문 | 웹훅 재전송 | `RETRY_REFUND` | 10분 작업 |
|---|---|---|---|
| 문서 없음 | 환불 | 환불하지 않음(`CHARGE_REFUND_NOT_ELIGIBLE`) | 환불하지 않고 넘김 |
| 문서는 있고 `status` 없음 | 다른 확인을 통과하면 환불 | 다른 확인을 통과하면 환불 | 환불하지 않고 넘김 |

- 직접 증거: `order-charge-late-refund.spec.ts`.

### 멈춘 취소 알림

같은 10분 작업이 끝나지 않고 멈춘 취소를 찾아 운영 기록 `ORDER_CANCELLATION_STALLED`(critical, 관리자만 닫기)를 남겨 알린다. 위의 이어받기는 다른 소유자가 진행 중인 취소를 건드리지 않으므로, 이 단계가 없으면 손님이 문의해야 알 수 있다. 판정은 어드민 "처리할 일"과 같은 `isStoppedCancellation()`이다(`_lib/stalled-cancellation.ts`).

- 기준: `REFUND_FAILED`·`LOCAL_FAILED`는 바로. `REFUNDING`은 `refundClaim.expiresAt`이 숫자면 그 시각에서 10분, 없거나 읽을 수 없으면 `cancellation.updatedAt`에서 30분이 지난 것. `LOCAL_PENDING`(환불은 끝났고 마무리 전)은 `updatedAt`에서 30분. `updatedAt`도 읽을 수 없으면 멈춘 것으로 본다. 환불 실패는 `AUTO_REFUND_FAILED` 기록도 따로 있다(그 기록은 환불, 이 기록은 주문 취소가 끝났는지를 본다). `orders`의 `cancellation.status` 단일 조건으로 찾아 복합 인덱스가 필요 없다.
- 한 번만: 주문과 취소 시도(`refundClaim.token`의 해시, 없으면 자동 재시도의 첫 실패 시각 `attemptStartedAt`, 그것도 없으면 `updatedAt`. 시각은 ISO 문자열과 Timestamp를 모두 읽는다)마다 기록 하나다. 이미 있으면 다시 쓰지 않고, 사람이 닫은 기록을 다시 열지 않는다. 새 시도가 멈추면 새 기록이 된다. 다만 `refundClaim`이 없는 회차 취소·배송 후 환불을 `REFUNDING`에서 다시 실행하면 `updatedAt`이 바뀌지 않아, 그 실행이 또 멈춰도 같은 시도로 본다.
- 기록이 없는 건만 오래 멈춘 순서로 실행당 최대 50건, 동시 4건. 기록과 같은 트랜잭션에서 주문과 기존 기록을 다시 읽어, 취소가 끝났거나 다른 시도로 바뀌었거나 다른 서버가 먼저 남겼으면 쓰지 않는다.
- 자동으로 닫기: 열린 기록의 주문이 `CANCELLED`이고 취소가 진행 중이 아니며 정산 취소도 끝났으면(`isSettlementCancellationFinished()`) `RESOLVED`로 닫고 `resolution`에 `method: 'AUTO'`와 까닭을 남긴다. 알리지 않는다. 그전에 사람(관리자)이 닫아도 된다. `operationIssues`의 `type`·`status` 동등 조건으로 찾아 복합 인덱스가 필요 없다.
- 자동 조치 없음: 주문·결제·정산을 바꾸지 않고 PortOne에 요청하지 않는다. 스냅샷은 주문 상태·결제 상태·취소 경로(`cancellationPath`)만 담는다.
- 사람이 할 일: PortOne에서 본 결제와 재배송비가 각각 환불됐는지 확인한 뒤 아래 방법으로 이어 간다. 취소가 끝나면 다음 10분 작업이 기록을 닫는다.

| 멈춘 취소 | 이어 가는 방법 |
|---|---|
| 일반 주문(`refundClaim` 있음) | `ACCEPTED`·`CONFIRMED`·`PREPARING`은 관리자 주문 목록의 환불, `DELIVERY_HELD`는 판매자 주문 상세의 취소·환불. `RECRUITING`과 읽을 수 없는 `refundClaim`은 관리자·판매자 화면에 방법이 없다 |
| 회차 취소(배송 후 환불 제외), 결제 `PAID` | 관리자 주문 목록의 환불(`PENDING`은 주문 취소) |
| 회차 취소(배송 후 환불 제외), 결제 `CANCELLED` | 재배송비 상태와 상관없이 같은 버튼. `PAID`로 남은 재배송비가 있으면 환불하고 한 번에 끝낸다. 우리 기록이 이미 환불됨인 본 결제·재배송비는 다시 요청하지 않는다. 재배송비 환불이 실패하면 완료하지 않고 `REFUND_FAILED`로 남기며, 같은 버튼을 다시 누르면 PortOne을 다시 읽고 이어 간다 |
| 배송 후 환불(배송 완료 주문) | 결제·재배송비 상태와 상관없이 관리자 주문 목록의 배송 후 환불. 재배송비도 함께 환불한다. 판매자 화면은 `REFUNDING`이면 버튼을 숨긴다 |
| 이미 `CANCELLED`인 주문 | 화면에 버튼이 없다. PortOne 확인 뒤 기술 담당자에게 넘긴다 |

- PortOne 콘솔에서 손으로 환불해 우리 기록만 `PAID`인 결제는 회차 취소의 첫 요청이 환불을 요청했다가 PortOne의 거절로 실패한다. 다시 누르면 PortOne을 먼저 읽고 추가 요청 없이 기록만 맞춘다. 본 결제나 재배송비 한쪽이면 두 번째에, 둘 다면 세 번째에 끝난다. 그래서 안내가 "실패하면 두 번까지 더"라고 말한다.

직접 증거: `stalled-cancellation-report.spec.ts`, `round-cancellation-redelivery-charge.spec.ts`.

## 9. 환불

외부에 범용 환불 endpoint를 노출하지 않는다. 주문 취소·운영 예외 등 승인된 서버 흐름이 내부 환불 service를 호출한다.

`PaymentRefundService.refundByOrderId()`의 현재 계약:

1. 주문에 연결된 payment를 찾는다.
2. `PAID`이면서 아직 환불되지 않은 경우에만 refund claim을 획득한다. 10분 작업의 호출(`autoRetryLimit`)은 같은 트랜잭션에서 주문을 다시 읽어 자동 환불 대상(`isAutomaticRefundTarget()`)이 아니면 아무것도 쓰지 않고 끝낸다.
3. claim TTL은 5분이다.
4. PortOne `/payments/{paymentId}/cancel`을 claim에 고정된 `Idempotency-Key`(`providerKey`)와 함께 호출한다. 헤더 값은 PortOne 문서(RFC 8941)대로 큰따옴표로 감싸고, 저장하는 키에는 따옴표를 넣지 않는다. PortOne은 끝난 요청을 같은 키로 다시 받으면 3시간(문서상 바뀔 수 있음) 동안 앞선 응답을 그대로 돌려준다. 그래서 취소가 `FAILED`로 끝난 뒤 3시간 안의 재시도는 자동이든 사람이 누르든 같은 실패를 받을 수 있다. 결제를 다시 읽어 결제사에서 이미 취소됐으면 그대로 끝낸다. 급하면 PortOne 콘솔에서 환불한 뒤 다시 누르고, 아니면 3시간 뒤에 다시 누른다. 새 키로 바꿔 요청하지 않는다. 시험용 가짜 PortOne도 같은 키에 같은 응답을 준다(`refund-cancellation-status.spec.ts`).
5. 성공 시 payment를 `CANCELLED`, `refundAmount/refundedAt/refundReason` 기록으로 갱신한다.
6. 법정 분쟁·고객지원 보존 record를 생성한다.
7. PortOne은 접수만 됐거나(`REQUESTED`) 실패한(`FAILED`) 취소에도 200으로 답한다. 응답 본문의 `cancellation.status`가 `SUCCEEDED`일 때만 환불 완료로 적고, 아니면(본문을 읽지 못한 때 포함) `PORTONE_CANCELLATION_NOT_CONFIRMED` 오류로 결과 불명확과 같게 다룬다. 확정 환불·재배송비 환불도 같다. provider 결과가 불명확(throw·시간 초과·로컬 완료 실패 포함)하면 claim을 해제하지 않고 같은 `providerKey`를 유지한 `UNKNOWN`으로 남기며 `AUTO_REFUND_FAILED` 운영 이슈를 생성한다. 다음 시도는 PortOne 재조회로 `CANCELLED`면 로컬만 수렴하고, 여전히 `PAID`·금액 일치일 때만 같은 key로 다시 요청하며, 그 밖의 상태는 요청 없이 실패로 닫는다.

이미 `CANCELLED`, `refundedAt` 존재, 다른 유효 claim이 존재하는 경우 외부 환불을 중복 호출하지 않는다. 다른 유효 claim 때문에 끝내지 못한 호출은 `claim_in_flight`를 돌려준다. 결제 확정 경로는 이를 `503`으로, 관리자 환불과 손님·판매자·공동구매 취소는 기존 처리 중 응답(`409`)으로 바꾸고 취소를 완료하지 않는다. 회차 취소·배송 후 환불·`RETRY_REFUND`는 완료 전에 결제를 다시 읽어 `PAID`면 완료하지 않는다. PortOne 요청 뒤 소유권을 잃어 완료를 커밋하지 못한 호출도 결제가 이미 환불됐을 때만 완료로, 아니면 `claim_in_flight`로 답한다.

선택 `verifyProviderFirst: true`(배송 후 환불이 사용)는 첫 요청 전에도 7번의 PortOne 재조회를 먼저 한다. PortOne에서 이미 `CANCELLED`(예: 콘솔 수동 환불)면 추가 요청 없이 로컬만 `CANCELLED`로 맞추고, `PAID`·금액 일치일 때만 요청하며, 그 밖에는 요청 없이 실패로 닫는다. 직접 증거: `payment-refund-provider-ambiguity.spec.ts`의 `verifyProviderFirst` suite.

`payments.refundClaim` 상태별 처리(결제 `PAID`, 주문이 자동 환불 대상일 때):

| `refundClaim` | 자동: 10분 작업 | 자동: 매분 `PENDING` 정리 | 명시적: 웹훅·손님 결제 확인·관리자·운영자·취소·배송 후 환불 |
|---|---|---|---|
| 없음 | PortOne을 먼저 읽고 새 키로 환불. 취소 환불 이어받기는 조회하지 않음 | PortOne을 먼저 읽고 새 키로 환불 | 새 키로 환불. 웹훅·손님 확인·배송 후 환불은 PortOne을 먼저 읽음 |
| `READY` | 기한과 상관없이 PortOne을 먼저 읽고 같은 키로 환불. 취소 환불 이어받기는 기한이 지난 것만 조회 | 기한과 상관없이 PortOne을 먼저 읽고 같은 키로 환불 | 매분 정리와 같음 |
| `CLAIMED` 유효(5분 안) | 쓰지 않고 처리 중 | 쓰지 않고 처리 중 | 쓰지 않고 처리 중 |
| `CLAIMED` 만료 | PortOne을 먼저 읽고 같은 키로 이어받음. 상한 적용 | PortOne을 먼저 읽고 같은 키로 이어받음 | 매분 정리와 같음 |
| `UNKNOWN` | 5분 안이면 처리 중. 지나면 `CLAIMED` 만료와 같음 | 기한과 상관없이 PortOne을 먼저 읽고 같은 키로 이어받음 | 매분 정리와 같음 |
| 중단됨(`autoRetryExhaustedAt`) | 요청 없이 끝. 늦은 결제 확인 단계는 그 전에 결제 상태를 한 번 조회하고 조회 시각을 남김 | 확정 환불 표시가 끝나지 않은 주문이면 건너뜀. 아니면 저장된 상태의 행을 따름 | 저장된 상태의 행을 따름(다시 환불할 수 있음) |
| 모름(읽을 수 없는 표시) | 5분 안이면 처리 중. 지나면 요청 없이 운영 기록을 남기고 중단됨으로 바꿈 | 5분 안이면 처리 중. 지나면 요청 없이 운영 기록과 `503` 오류(로그) | 5분 안이면 처리 중. 지나면 요청 없이 운영 기록과 `503` |
| 확정 환불 표시와 키 충돌 | `CLAIMED`·`UNKNOWN`이 5분 안이면 처리 중. 아니면 요청 없이 운영 기록을 남기고 중단됨으로 바꿈 | 확정 환불 표시가 끝나지 않은 주문이면 건너뜀. 아니면 `CLAIMED`가 5분 안일 때 처리 중, 그 밖에는 운영 기록과 `503` 오류(로그) | `CLAIMED`가 5분 안이면 처리 중. 아니면 요청 없이 운영 기록과 `503` |

- 10분 작업은 확정 환불 이어받기, 취소 환불 이어받기, 재배송비 환불 이어받기(§8), 멈춘 취소 알림(§8, 환불하지 않음), 늦은 결제 확인의 다섯 단계다. 주문이 자동 환불 대상이 아니면 어느 상태든 아무것도 쓰지 않는다.
- 매분 정리는 `PENDING` 주문만 보며 상한은 `cancellation.autoRefundFailures`(§7)다. 이 작업은 `autoRetryLimit`을 넘기지 않는다.
- 새 키로 환불하는 경우에도 주문에 확정 환불 표시가 있으면 그 키를 쓴다(§6).
- 처리 중 응답: 웹훅 `503`, 손님 결제 확인은 현재 주문 상태, 취소·관리자 환불·배송 후 환불은 `409`(공동구매 미달 취소는 멈추지 않고 환불이 끝난 주문만 닫으며, 취소 소유자가 처리 중인 주문은 그 소유자가 닫는다), `RETRY_REFUND`는 `REFUND_PENDING`, 주기 작업은 로그.
- 옛 형식(`status`·`owner` 필드가 아예 없음)은 이 서비스의 `CLAIMED`로 읽는다.
- 직접 증거: `finalization-refund-exclusion.spec.ts`의 `본 결제 환불 표시 상태별 처리`.

실제 사용자 취소·판매자 취소·공동구매 취소의 상태 허용 범위는 orders lifecycle이 소유한다.

## 10. 재배송비 결제

재배송비는 `payments/{orderId}` 본 결제와 섞지 않고 `orderCharges`로 관리한다.

PortOne payment ID 형식:

```text
order-charge-{chargeId}
```

현재 지원 type:

```text
REDELIVERY_FEE
```

`Transaction.Paid`가 아닌 웹훅은 본 결제와 같이 PortOne을 다시 읽는다. `PAID`면 확정하고, 실패·취소로 끝났으면 아래 `웹훅 밖 수렴`과 같은 기준(다시 필요해질 수 없는 청구이고 손님이 마지막으로 결제하려 한 지 24시간이 지남)일 때만 `FAILED`로 닫는다. 지금 보류에 필요한 청구는 실패해도 `PENDING`으로 남아 같은 결제 ID로 다시 결제할 수 있다. 진행 중이거나 조회하지 못하면 바꾸지 않고 매분 작업에 맡긴다.

이미 `FAILED`인 청구도 지금 보류에 필요하면 다시 결제할 수 있다. 주문 응답의 `redeliveryPayment`는 `PENDING`·`canPay: true`로 답하고, 손님이 결제를 요청하면 청구를 `PENDING`으로 되돌린다(그래야 매분 작업과 손님 결제 확인이 웹훅 없이도 결제를 찾는다). 고객 사유 종결도 `FAILED`를 `PENDING`과 같게 다룬다(24시간 보호, 종결 직전 PortOne 확인).

손님에게 `PENDING`·`FAILED` 청구의 결제 정보를 다시 줄 때마다 청구에 `paymentRequestedAt`을 남긴다. 닫기와 종결의 24시간, 매분 작업의 5분·1시간 조회 간격은 `createdAt`과 이 시각 가운데 늦은 쪽부터 센다(`chargePaymentActivityMs()`). 오래된 청구를 막 다시 연 손님의 결제창이 끝나기 전에 닫혀 늦은 승인의 환불이 빠지는 일을 막는다. 응답에는 싣지 않는다. 직접 증거: `redelivery-fee-reopened.spec.ts`.

`OrderChargePaymentService`는 `Transaction.Paid` webhook에서 다음을 검증한다.

- charge 존재
- 상태가 `PENDING` 또는 `FAILED`(닫힌 뒤 실제 결제가 확정된 경우)
- type이 `REDELIVERY_FEE`
- 저장된 `portonePaymentId`와 webhook payment ID 일치
- PortOne 원격 상태 `PAID`
- 원격 금액과 charge 금액 일치
- PortOne 상점·통화·채널 일치(§6과 같은 판정·순서)

금액만 다르면 `400`으로 거절하고 charge를 바꾸지 않는다. 운영에서 상점·통화·채널이 맞지 않으면 웹훅·주기 확인·손님 확인·종결 전 확인이 모두 §6의 두 규칙을 따른다.

| | 환불(TEST·비KRW) | 멈춤 |
|---|---|---|
| 청구 | `PAID` + `paymentContextMismatch { field, amount }` + `refundClaim: READY`로 기록한 뒤 환불해 `REFUNDED` | 상태를 바꾸지 않고 `paymentContextHold`만 남김 |
| 운영 기록 | `PAYMENT_CONTEXT_REFUNDED`(`chargeId`, 청구와 같은 트랜잭션, 커밋 뒤 알림. 본 결제와 묶어 30분에 한 번) | `PAYMENT_CONTEXT_HELD`(`chargeId`, 알림이 나갈 때까지 확인) |
| 웹훅 | `200`, `payment_context_mismatch` | `200`, `payment_context_on_hold` |
| 고객 사유 종결 전 확인 | `not_pending`(종결은 `REDELIVERY_PAYMENT_NEEDS_REVIEW`로 막힘) | `inconclusive`(종결 불가). 미리보기와 종결 트랜잭션도 최신 청구가 멈춰 있으면 `REDELIVERY_PAYMENT_NEEDS_REVIEW`로 거절 |
| 중단·이후 | 10분 작업(§8)이 이어받음 | 주기 확인이 계속 보고, 설정을 고치면 확정(취소됐거나 필요 없어졌으면 환불) |

- `paymentContextMismatch`가 있는 청구는 주문에 연결돼 있어도 재배송비를 낸 것으로 보지 않는다. `PAID`로 남아 있는 동안에도 배송 재개 게이트가 막고 화면은 결제 완료로 표시하지 않는다(`isChargeForCurrentHold()`). 그래서 이어받기는 이 청구를 `charge_in_use`로 넘기지 않고 환불한다. 환불 금액은 청구 금액이 아니라 실제로 결제된 `paymentContextMismatch.amount`다.
- 멈춘 청구는 실패 웹훅이나 조회 결과로 `FAILED`가 되지 않는다. 실패 웹훅이 먼저 와 `FAILED`였던 청구도 멈춘 동안 주기 확인이 본다.
- 재배송비 불일치는 audit을 남기지 않는다. 아침 점검에는 S1이 아니라 S3(운영 확인 기록)로 나온다.
- 환불된 뒤 같은 보류의 재배송비는 손님이 다시 결제할 수 없다. 결제 만들기가 `409`이고 화면은 고객센터 안내를 보인다. 보류마다 청구가 하나인 기존 계약 때문이며, 다른 이유로 환불된 재배송비도 다시 결제할 수 없다.

검증을 통과한 결제는 PortOne이 승인한 돈이다. 연결 주문이 `DELIVERY_HELD`·`PREPARING`이고 현재 보류의 `redeliveryChargeId`, `storeId`, `userId`가 일치하면 `PAID`로 반영한다. 주문이 취소(진행)됐으면 `PAID`로 기록한 뒤 환불하고, 그 밖에 현재 보류에 필요 없는 결제(주문 없음·보류 해소·다른 보류로 교체·배송 재개 뒤)는 `PAID` + `unneededPaidAt`로 기록한 뒤 환불한다. 환불이 끝나지 않으면 같은 결제의 `Transaction.Paid` 재전송이나 10분 작업(§8)이 환불을 이어 가고, 다른 시도가 만료 전 claim을 쥐고 있으면 `503`으로 응답해 재전송을 유도한다. 결제만 되고 기록·환불이 없는 상태를 남기지 않는다.

본 주문 취소 시 paid 재배송비도 별도 refund 경로로 환불할 수 있다. 본 결제와 재배송비 결제를 같은 payment record라고 가정하지 않는다.

재배송비 환불도 본 결제와 같이 `orderCharges.refundClaim`의 `providerKey`와 처음 보낸 사유(`reason`)를 함께 고정한다. `UNKNOWN` 재시도와 만료된 claim 인수는 이번 요청의 사유가 아니라 저장된 사유를 같은 키로 보내고, 완료 뒤 `refundReason`에도 PortOne에 보낸 그 사유가 남는다. 사유가 저장되지 않은 예전 claim은 이번 요청의 사유를 저장하고 이후 그 사유로 고정한다(처음 보낸 사유를 알 수 없어 그 첫 재요청은 본문이 다를 수 있다). 직접 증거: `order-charge-refund-provider-idempotency.spec.ts` I13~I15.

`refundClaim`이 있는데 `token`을 읽을 수 없으면 이미 요청했을 수 있어 어느 호출도 새 키로 환불하지 않는다. 취소는 미완료, 웹훅 재전송은 `503`, `RETRY_REFUND`는 `CHARGE_REFUND_CLAIM_UNREADABLE`로 끝나고 운영 기록은 열린 채로 남는다. 새 환불은 `refundClaim`이 없을 때만 시작한다.

만료된 `CLAIMED`나 `UNKNOWN`을 이어받은 시도는 실행하는 동안 표시를 5분 기한의 `CLAIMED`로 둔다. 응답이 늦는 사이 웹훅·`RETRY_REFUND`·배송 후 환불·취소가 끼어들면 요청하지 않고 처리 중으로 답한다. 표시가 있던 환불은 요청 전에 항상 PortOne을 먼저 읽는다. 실패하거나 결과가 불명확해지면 `UNKNOWN`이 되어 기한을 기다리지 않고 바로 다시 할 수 있다. 실행 중에 서버가 멈추면 기한이 지난 뒤에 이어받는다.

### 결제 전 금액 변경과 받지 않기

판매자가 결제 전 재배송비를 고치거나 받지 않기로 하면(`orders.md` §4) 옛 청구는 주문에서 떨어지고 `supersededAt`이 남는다. 상태는 `PENDING`·`FAILED` 그대로다.

- 새 금액의 청구 ID에는 주문의 `redeliveryChargeRevision`을 섞는다. 손님 앱이 늘 같은 멱등 키를 보내도 옛 결제 ID를 다시 쓰지 않는다. 한 번도 고치지 않은 주문의 청구 ID는 예전과 같다.
- 손님이 열어 둔 옛 결제창에서 결제하면 웹훅·매분 작업이 위 "필요 없는 결제"로 기록하고 환불한다. 금액이 다시 같아져도 `supersededAt`이 있는 청구는 지금 보류의 청구로 보지 않는다. 결제되지 않으면 아래 `closeUnneededCharge()` 기준으로 닫는다.
- 바꾸기 직전에 `checkChargeBeforeFeeChange()`가 PortOne을 읽는다. 확인한 뒤에 결제가 확정되거나 청구가 새로 생기면 바꾸는 트랜잭션이 청구를 다시 읽어 거절한다.

| 원격 결과 | 처리 |
|---|---|
| `PAID` | `finalizePaid()`로 확정하고 바꾸지 않는다 |
| `READY`·`FAILED`·`CANCELLED`·`404 + PAYMENT_NOT_FOUND` | 바꾼다 |
| `PAY_PENDING`·`VIRTUAL_ACCOUNT_ISSUED` | 결제 중으로 보고 바꾸지 않는다 |
| `PARTIAL_CANCELLED` 등 그 밖의 상태, 조회 오류·시간 초과 | 확인하지 못한 것으로 보고 바꾸지 않는다 |

직접 증거: `apps/api/src/orders/redelivery-fee-adjustment.spec.ts`.

### 웹훅 밖 수렴(`reconcilePendingCharges`)

웹훅이 빠지면 손님이 돈을 냈는데 charge가 `PENDING`에 남아 재배송이 재개되지 않는다. `OrderChargePaymentService.reconcilePendingCharges()`가 매분(`@Cron`, Cloud Run에서는 Cloud Scheduler 작업 `payments-reconcile-pending-charges`) PortOne을 직접 조회해 수렴시킨다.

- 대상: `orderCharges`의 `status == PENDING`이고 `createdAt`이 15분보다 오래된 청구(복합 인덱스 `status`·`createdAt`). `type == REDELIVERY_FEE`이고 `portonePaymentId == order-charge-{chargeId}`인 청구만 본다. 이미 `PAID`·`FAILED`·`REFUNDED`인 청구와 15분이 안 된 청구는 조회하지 않는다. 결제가 멈춘 청구(`paymentContextHold.status == HELD`, 단일 조건)는 `FAILED`여도 본다.
- 상한: PortOne 동시 호출 4건, 한 실행당 50건(조회한 적 없는 청구 → 오래전에 조회한 청구 순), 같은 프로세스에서 이전 실행이 끝나기 전의 다음 실행은 건너뛴다.
- 조회 간격: 같은 청구는 5분(만든 지 하루가 지나면 1시간)에 한 번만 조회한다. `PENDING` 확인과 조회 시각 기록(`orderCharges/{chargeId}.providerCheckedAtMs`, epoch ms)을 한 트랜잭션에서 해 겹친 실행·여러 서버에서도 지킨다. 이 기록은 `status`·`updatedAt`을 바꾸지 않는다.

| 원격 결과 | 처리 |
|---|---|
| `PAID` | 웹훅과 같은 `finalizePaid()`로 확정한다. 필요 없는 결제(취소 주문·보류 해소·교체·주문 없음)는 기존대로 `PAID`(+`unneededPaidAt`) 기록 뒤 환불한다. 웹훅과 겹쳐도 finalize 트랜잭션의 상태 확인과 환불 claim으로 반영·환불은 한 번이다. 검증 불일치(금액 등)는 확정하지 않고 오류 로그만 남긴다 |
| `READY`·`FAILED`·`404 + PAYMENT_NOT_FOUND`, 현재 보류에 필요한 청구 | 바꾸지 않는다. 이 작업은 `FAILED`를 다시 조회하지 않으므로 같은 결제 ID로 다시 결제한 것을 찾을 수 있게 `PENDING`으로 둔다 |
| `READY`·`FAILED`·`404 + PAYMENT_NOT_FOUND`, 다시 필요해질 수 없는 청구(주문 없음·주문 `CANCELLED`·현재 보류와 불일치)이고 손님이 마지막으로 결제하려 한 지 24시간이 지남 | `closeUnneededCharge()`로 `FAILED`. 필요 여부는 같은 트랜잭션에서 주문을 다시 읽어 판정한다. 그 뒤 PortOne `Transaction.Paid`가 와도 `finalizePaid()`가 `FAILED`를 받아 기록·환불한다 |
| `CANCELLED` | 취소 사실(`providerCancelledAt`)과 함께 `FAILED`로 닫는다. 같은 결제 ID로는 다시 결제될 수 없다(§6). 지금 보류의 청구면 손님은 결제할 수 없고, 판매자가 금액을 정하거나(같은 금액도 된다) 받지 않을 수 있다 |
| `PARTIAL_CANCELLED`·가상계좌 발급·결제 대기 등 그 밖의 상태 | 바꾸지 않고 다음 조회로 남긴다 |
| 인증·네트워크·시간 초과 등 그 밖의 오류 | 상태를 바꾸지 않는다. 오류 로그(`[OrderChargeScheduler]`, 상태·유형만)와 `PAYMENT_LOOKUP_FAILED`(critical, `chargeId`, `paymentId: null`, 키 `charge-payment-lookup-failed:{chargeId}`) 운영 기록을 남긴다. 같은 청구는 하나로 합쳐지고 새로 열릴 때만 알리며, 조회 간격 때문에 매분 기록되지 않는다 |

새 상태는 만들지 않는다. 확정·실패 기록은 각각 `finalizePaid()`·`closeUnneededCharge()`(결제사 전액 취소는 `closeProviderCancelled()`)만 거치므로 그 경로의 검증(상점·통화·채널 검증 포함)이 그대로 적용된다. E2E 가짜 PortOne(`e2e-portone.client.ts`)은 `order-charge-` 접두어를 뗀 chargeId가 이번 실행 범위일 때만 fixture대로 답하고, 범위 밖 재배송비 결제에는 닿지 않는다(`404 E2E_PAYMENT_OUT_OF_SCOPE`, 상태 변경 없음).

확정 뒤 환불이 멈춘 `PAID` 재배송비(취소 주문·`unneededPaidAt`)는 웹훅 재전송이 없어도 10분 작업이 이어받는다(§8 "중단된 환불 마무리"). 매분 경로는 `PENDING`만 훑는다. 손님 화면의 즉시 확인은 §11 "재배송비 결제 확인"이 맡는다.

남은 범위: 환불 표시(`refundClaim`)가 아예 없는 `PAID` 재배송비는 정상 재배송비와 구분해 조회할 수 없어 10분 작업이 찾지 않는다. 이 버전부터는 돌려줄 결제를 `PAID`로 기록하는 트랜잭션이 표시를 함께 남기므로, 배포 전에 표시 없이 남은 건만 해당한다.

## 10A. 결제 하위 계약 검증 상태

판정 기준은 `docs/DOCUMENT_CONSISTENCY.md`를 따른다.

### 본 결제 finalization provider 상태 `PAYMENT-FINALIZATION-PAID-GUARD` — `IMPLEMENTED / PROVEN`

`finalizePaidOrder()`가 비`PAID` provider 입력을 상태 변경·환불·알림 없이 자체 차단하고,
`PAID` 결제에 대해서만 정상 finalization과 금액·상점·통화·채널 불일치·timeout·late-payment 수렴을
수행한다. 비`PAID` 직접 거부와 정상/불일치/race 회귀가 직접 고정되어 있다.

직접 근거: `apps/api/src/payments/payment-finalization.service.ts`,
`apps/api/src/payments/payments.service.spec.ts`, `apps/api/src/payments/portone-payment-context.spec.ts`.

### PortOne webhook signature 검증 coverage `PAYMENT-WEBHOOK-SIGNATURE-COVERAGE` — `IMPLEMENTED / PROVEN`

`PortoneClient.verifyWebhookSignature()`가 raw body와 `webhook-id`·`webhook-timestamp`·
`webhook-signature`를 요구하고, `PORTONE_WEBHOOK_SECRET` 기반 HMAC SHA-256 timing-safe
비교와 ±5분 timestamp 창을 강제한다. 실제 controller HTTP boundary에서 known-valid HMAC
통과, raw body/id/signed timestamp/signature 변조 거부, 필수 header 누락 거부, timestamp
허용창 경계, invalid 요청의 업무 경계·side effect 0이 직접 고정되어 있다.

직접 근거: `apps/api/src/payments/portone.client.ts`,
`apps/api/src/payments/portone-webhook-boundary.spec.ts`.

### 본 결제 환불 멱등성 — `VERIFIED`

`PaymentRefundService` 구현과 `payments.service.spec.ts`의 직접 회귀가 다음을 함께 보장한다.

- `PAID`이며 미환불인 결제만 refund claim 획득
- 동시 환불 호출과 완료 뒤 재시도에서 PortOne 외부 환불 1회
- 성공 뒤 `CANCELLED`/환불 금액·시각 기록
- provider 결과 불명확 시 claim을 `UNKNOWN`으로 유지(같은 `Idempotency-Key`)하고 `AUTO_REFUND_FAILED` 운영 이슈, 재시도는 재조회 뒤에만 요청
- 법정 분쟁·고객지원 retention 기록에 provider 원문·민감정보를 복제하지 않음

### 재배송비 결제·환불 — `VERIFIED`

`OrderChargePaymentService` 구현과 직접 회귀가 다음을 확인한다.

- `Transaction.Paid`에서 원격 결제를 재조회하고 `PAID` 상태·금액·charge/order 연결 관계 검증
- 식별자·금액 불일치 시 charge를 확정하지 않음, 현재 보류에 필요 없는 승인 결제는 기록 후 환불
- 실패 webhook은 PortOne 상태를 따름: 필요한 청구는 `PENDING` 유지·재결제 가능, 필요 없어진 24시간 넘은 청구만 `FAILED`로 한 번 수렴(`failed-webhook-provider-check.spec.ts`)
- 손님 재배송비 결제 확인: 주문 당사자만, 연결된 `PENDING` 청구만 조회, 청구별 10초 간격 하한(동시 요청도 1회 조회), 원격 `PAID`면 `finalizePaid()`로 확정(취소 주문은 환불 1회), 비`PAID`·404·조회 오류는 청구 불변·운영 기록 없음, 웹훅·scheduler와 겹쳐도 반영 1회(`order-charge-payment-check.spec.ts`, `test/mvp-sales-round.e2e-spec.ts`)
- 웹훅 밖 수렴: 15분 넘은 `PENDING`만 조회, 원격 `PAID`면 `finalizePaid()`로 확정(필요 없는 결제는 기록 뒤 환불 1회), 웹훅과 동시 실행에서 반영·환불 1회, 원격 비`PAID`(전액 취소 제외)·404는 현재 보류에 필요한 청구를 바꾸지 않음, 다시 필요해질 수 없는 24시간 넘은 청구만 `FAILED`, 조회 오류·시간 초과는 상태 불변·청구별 합쳐지는 기록, 조회 간격·실행 겹침·한 실행 50건·동시 4건 상한(`order-charge-pending-reconcile.spec.ts`), 웹훅 없이 재배송비가 확정돼 재배송이 재개되는 통합 흐름(`test/mvp-sales-round.e2e-spec.ts`)
- paid 재배송비 환불의 동시 호출·완료 후 재시도에서 PortOne 환불 1회
- 주문 생성 측에서는 고객 책임 배송 보류, WEATHER 제외, 양수 재배송비, 주문자 소유권을 확인

이 `VERIFIED` 판정은 위 계약 범위에 한정한다. 주문 취소 전체의 상태 허용 범위와 side effect는 orders lifecycle 계약을 별도로 확인한다.

## 11. 현재 조회 API

### Webhook

```text
POST /payments/webhook/portone
```

PortOne provider용. JWT 없음, provider signature 검증 필수.

### Payment ID 조회

```text
GET /payments/:paymentId
```

`JwtAuthGuard` 적용.

현재 허용:

- payment 소유 사용자
- admin
- 같은 store 소속 seller

이 조회와 아래 Store 주문 결제 조회는 공통 타입 `Payment`의 필드만 돌려준다. `refundClaim`(환불 키) 같은 내부 기록은 싣지 않는다. 재배송비 청구 생성(`POST /stores/:storeId/orders/:orderId/redelivery-fee`)도 `OrderCharge`의 필드와 `portonePaymentParams`만 돌려준다.

### Store 주문 결제 조회

```text
GET /stores/:storeId/orders/:orderId/payment
```

`JwtAuthGuard` 적용. 현재 service는 admin 또는 해당 store 소속 사용자 역할/소유권을 확인한다.

### 손님 결제 확인

```text
POST /payments/orders/:orderId/check
```

웹훅이 늦거나 빠졌을 때 결제 완료 화면이 `PENDING`("결제 확인 중")에 오래 머물지 않게 하는 경로다. `JwtAuthGuard` 적용, 기본 요청 한도 적용, 요청 본문 없음.

- 권한: 주문의 `userId`가 요청자와 같을 때만 허용한다. 다른 손님·관리자·판매자는 `403`, 없는 주문이나 `[A-Za-z0-9_-]{1,128}`이 아닌 주문 ID는 `404`. 거절 시 PortOne을 조회하지 않는다.
- 주문이 `PENDING`이 아니면 PortOne을 조회하지 않고 현재 상태만 돌려준다.
- 조회 간격 하한: 같은 주문은 10초(`ORDER_PAYMENT_CHECK_MIN_INTERVAL_MS`, PortOne 조회 시간 상한과 같음)에 한 번만 PortOne을 조회한다. 주문 `PENDING` 확인과 조회 시각 기록(`orders/{orderId}.paymentCheckRequestedAtMs`, epoch ms)을 한 트랜잭션에서 해 여러 요청·여러 서버에서도 지킨다.
- PortOne이 `PAID`면 웹훅·scheduler와 같은 `PaymentFinalizationService.finalizePaidOrder()`로 확정한다. 확정 로직을 따로 두지 않으므로 금액 검증·늦은 결제 처리·상점·통화·채널 검증이 그대로 적용되고, 웹훅·scheduler와 겹쳐도 finalize 트랜잭션의 상태 확인으로 한 번만 확정된다.
- PortOne이 `CANCELLED`면 취소 웹훅처럼 주문을 닫고(§6 "결제사에서 전액 취소된 결제") `not_paid`와 바뀐 주문 상태를 돌려준다. 그 밖에 `PAID`가 아니거나 `404 + PAYMENT_NOT_FOUND`면 아무것도 바꾸지 않는다. 결제창이 아직 진행 중일 수 있어 취소하지 않는다.
- 그 밖의 PortOne 오류·시간 초과는 주문을 바꾸지 않고 경고 로그(`[PaymentCheck]`, 상태·유형만)만 남긴다. `PAYMENT_LOOKUP_FAILED` 운영 기록은 15분 scheduler의 최종 조회만 남긴다. 손님에게는 제공자 오류 내용을 돌려주지 않는다.

응답(`200`):

```json
{ "status": "PENDING", "result": "not_paid" }
```

| `result` | 의미 |
|---|---|
| `not_pending` | 이미 확정·취소된 주문. 조회하지 않음 |
| `throttled` | 간격 하한 안의 재요청. 조회하지 않음 |
| `not_paid` | PortOne이 결제 완료가 아님(결제 없음 포함). `CANCELLED`가 아니면 변경 없음 |
| `lookup_failed` | PortOne 조회 실패·시간 초과. 변경 없음 |
| `finalized` | PortOne `PAID`라 확정 경로를 거침. `status`는 확정 뒤 주문 상태 |

손님 화면(`useOrderStatus`의 `checkPendingPayment`): 결제 완료 화면과 주문 상세 화면이 켠다. 기존 3초 폴링(2분 창)은 그대로 두고, `PENDING`이 폴링 창 시작 뒤 6초·20초·45초를 넘겨 이어질 때 한 번씩(창마다 최대 3번, 동시에 하나) 요청한다. 응답 `status`가 `PENDING`이 아니면 바로 주문을 다시 읽고, 실패는 화면에 따로 알리지 않는다. 문구·레이아웃은 바뀌지 않는다.

재배송비(`order-charge-*`)는 이 경로 대상이 아니다. 재배송비의 웹훅 밖 수렴은 매분 scheduler(§10 "웹훅 밖 수렴")가, 손님 화면의 즉시 확인은 아래 "재배송비 결제 확인"이 맡는다.

### 재배송비 결제 확인

```text
POST /payments/orders/:orderId/redelivery-charge/check
```

재배송비 결제 뒤 주문 상세 화면이 서버 확인(웹훅 반영)을 기다리는 동안 부르는 경로다. `JwtAuthGuard` 적용, 기본 요청 한도 적용, 요청 본문 없음. 구현: `OrderChargePaymentService.checkOrderChargePayment()`.

- 권한: 주문의 `userId`가 요청자와 같을 때만 허용한다. 다른 손님·관리자·판매자는 `403`, 없는 주문이나 `[A-Za-z0-9_-]{1,128}`이 아닌 주문 ID는 `404`. 거절 시 PortOne을 조회하지 않는다.
- 대상: 주문의 `redeliveryChargeId`가 가리키는 청구가 `PENDING`이고 `orderId`·`userId`·`type: REDELIVERY_FEE`·`portonePaymentId: order-charge-{chargeId}`가 맞을 때만 PortOne을 조회한다. 그 밖에는 조회하지 않고 현재 청구 상태(없으면 `NONE`)를 돌려준다.
- 조회 간격 하한: 같은 청구는 10초(`ORDER_CHARGE_PAYMENT_CHECK_MIN_INTERVAL_MS`)에 한 번만 조회한다. `PENDING` 확인과 조회 시각 기록(`orderCharges/{chargeId}.paymentCheckRequestedAtMs`, epoch ms)을 한 트랜잭션에서 한다. `status`·`updatedAt`은 바꾸지 않는다. scheduler의 `providerCheckedAtMs`와는 별개다.
- PortOne이 `PAID`면 웹훅·scheduler와 같은 `finalizePaid()`로 확정한다(상점·통화·채널 검증 포함. 필요 없는 결제는 기록 뒤 환불, 셋이 겹쳐도 반영·환불 1회). 검증 불일치·환불 진행 중 오류는 그대로 응답 오류가 된다.
- PortOne이 `CANCELLED`면 취소 사실과 함께 `FAILED`로 닫는다. 그 밖에 `PAID`가 아니거나 `404 + PAYMENT_NOT_FOUND`면 아무것도 바꾸지 않는다.
- 그 밖의 PortOne 오류·시간 초과는 청구를 바꾸지 않고 경고 로그(`[OrderChargePaymentCheck]`, 상태·유형만)만 남긴다. `PAYMENT_LOOKUP_FAILED` 운영 기록은 scheduler만 남긴다.

응답(`200`): `{ "status": "<청구 상태 또는 NONE>", "result": "..." }`. `result`는 본 결제 손님 확인과 같은 `not_pending`·`throttled`·`not_paid`·`lookup_failed`·`finalized`다. `finalized`의 `status`는 확정 뒤 청구 상태(`PAID`, 필요 없는 결제면 `REFUNDED`)다.

손님 화면(주문 상세 `mypage/orders/[id]`):
- PC 결제창이 성공으로 끝나면 주문을 다시 읽기 전에 한 번 요청한다.
- 모바일 리다이렉트로 성공 복귀한 뒤 서버 확인을 기다리는 동안(3초 다시 읽기, 2분 창)에는 창 시작 뒤 6·20·45초에 한 번씩 요청한다(최대 3번, 동시에 하나, `REDELIVERY_PAYMENT_CHECK_AFTER_MS`).
- 응답 `status`가 `PENDING`·`NONE`이 아니면 바로 주문을 다시 읽는다. 실패는 화면에 따로 알리지 않고, 완료 판단은 여전히 주문 상세의 `redeliveryPayment.paid`만 본다. 문구·레이아웃은 바뀌지 않는다.

### 손님 결제 영수증 조회

```text
GET /payments/orders/:orderId/receipt
```

주문 상세 "영수증 보기"가 부르는 경로다(소비자 UX 감사 빠진 기능 7순위, 2026-12-05). `JwtAuthGuard` 적용, 기본 요청 한도 적용. 구현: `PaymentsService.getOrderReceipt()`.

- 권한: 본 결제 기록 `payments/{orderId}`의 `userId`가 요청자와 같을 때만 허용한다. 다른 사람은 `403`, 결제 기록이 없거나 `[A-Za-z0-9_-]{1,128}`이 아닌 주문 ID는 `404`. 거절 시 PortOne을 조회하지 않는다.
- 결제 기록에 `receiptUrl`(길이 2048 이하 https 주소)이 있으면 그대로 돌려주고 PortOne을 조회하지 않는다.
- 없으면 PortOne 결제 조회(`portonePaymentId`)의 `receiptUrl`을 읽는다. 쓸 수 있는 https 주소면 결제 기록에 `receiptUrl`만 더하고(`status`·`updatedAt`은 그대로) 돌려준다. 결제 상태는 보지 않아 환불된 결제도 PG사 영수증 주소를 준다.
- PortOne이 주소를 주지 않거나 https가 아니면 `404` `code: RECEIPT_NOT_AVAILABLE`, PortOne 오류·시간 초과는 `503` `code: RECEIPT_LOOKUP_FAILED`(경고 로그 `[PaymentReceipt]`, 상태·유형만)이고 결제 기록을 바꾸지 않는다.
- 재배송비(`order-charge-*`) 영수증은 이 경로 대상이 아니다.

응답(`200`): `{ "receiptUrl": "https://..." }`.

손님 화면(주문 상세 `mypage/orders/[id]`): 결제 대기·취소가 아닌 주문의 결제 금액 아래 "영수증 보기". 누르면 빈 새 창을 먼저 열고(팝업 차단 회피) 받은 주소로 옮긴다. 창을 못 열면 이 탭에서 연다. `RECEIPT_NOT_AVAILABLE`이면 고객센터 문의 안내, 그 밖의 실패는 다시 시도 안내를 보인다.

범용 `POST /refund` 같은 public endpoint는 없다.

## 12. PortOne client 오류 처리

`PortoneClient`는 provider 실패를 `PortoneError(status, type, message)`로 보존한다.

중요한 구분:

- `404 + PAYMENT_NOT_FOUND`: PENDING reconciliation에서 “결제가 존재하지 않음”으로 취급 가능
- `401`: 인증 실패이며 결제 없음으로 취급하면 안 됨
- 네트워크/파싱/기타 provider 오류: 결제 상태를 추측하지 않고 확인 필요로 남김
- 시간 상한: 결제 조회 10초, 취소 15초. 시간 초과는 요청이 PortOne에 닿았는지 알 수 없으므로 `PortoneError(504, PORTONE_TIMEOUT)`로 바꿔 위의 결과 불확실 경로(조회 실패 기록·환불 `UNKNOWN`)로 보낸다.

오류 메시지는 진단용으로 정제하며 비밀 인증 header를 로그에 출력하지 않는다.

## 13. 공개 공통 타입

현재 `packages/shared/src/payment.types.ts`:

```ts
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED'
export type PayMethod = 'kakaopay' | 'naverpay' | 'card'

export interface Payment {
  id: string
  orderId: string
  userId: string
  storeId: string
  amount: number
  payMethod: PayMethod | null
  status: PaymentStatus
  portonePaymentId: string
  portoneTransactionId: string
  refundAmount: number | null
  refundedAt: string | null
  refundReason: string | null
  createdAt: string
  updatedAt: string
}
```

주의: provider의 `method.type` 문자열과 shared `PayMethod`의 좁은 union 사이 정규화 범위를 변경할 때는 실제 service와 consumer 사용처를 함께 검토한다. 문서만 보고 provider 문자열을 가정하지 않는다.

## 14. 운영 이슈 연계

결제 계열 주요 운영 이슈:

- `PAYMENT_LOOKUP_FAILED`: timeout reconciliation 중 원격 결제 상태를 신뢰성 있게 조회하지 못함(재배송비는 `chargeId`·`paymentId: null`로 기록, 조치 버튼 없음). 닫힌 주문의 결제를 확인하고도 72시간 넘게 확정·환불을 끝내지 못한 때에도 쓴다(`failureStage: late_payment_finalization`, §8)
- `AUTO_REFUND_FAILED`: 자동 환불 provider 호출 결과 불명확(본 결제·재배송비)
- `FINALIZATION_REFUND_FAILED`: 금액 불일치·받을 수 없는 결제(TEST·비KRW)·늦은 결제 확정 환불의 결과 불명확
- `PROVIDER_REVERSAL_DETECTED`: 확정된 주문에 결제사 쪽 취소·부분 취소·취소 대기·분쟁 웹훅 수신, 조회로 취소 확인, 또는 확정 전 결제가 일부만 환불됨(§7 표, §8). 정상 결제된 재배송비의 취소는 `chargeId`로 기록
- `ORDER_CANCELLATION_STALLED`: 주문 취소가 끝나지 않고 멈춤(환불 중·환불 실패·마무리 전·마무리 실패, §8 "멈춘 취소 알림", 조치 버튼 없음)
- `PAYMENT_CONTEXT_HELD`: 우리 결제인지 확인하지 못해 확정도 환불도 하지 않음(§6 "멈춤", critical, 처리되면 서버가 닫음, 조치 버튼 없음)
- `PAYMENT_CONTEXT_REFUNDED`: 운영에서 받을 수 없는 결제를 자동 환불함(§6 "환불", critical, 조치 버튼 없음)

`AUTO_REFUND_FAILED`는 그 기록이 가리키는 본 결제나 재배송비가 환불되고 주문 취소와 정산 정리까지 끝나면 서버가 닫는다(2026-12-26, `_lib/finished-refund-issue.ts`). 취소를 다시 시도했든, 환불 재시도를 눌렀든, 정리 작업이 끝냈든 같다. 환불을 끝낸 요청이 바로 닫고, 남은 것은 10분 작업이 닫는다. 닫은 까닭은 `resolution`(`method: AUTO`)과 `resolutionHistory`에 남는다. 본 결제가 이미 환불된 뒤 늦게 도착한 실패는 닫힌 기록을 다시 열지 않는다(기록과 같은 트랜잭션에서 결제를 읽는다). 환불되지 않은 결제가 다시 실패하면 연다. 다른 종류의 기록, 다른 주문의 결제를 가리키는 기록, 운영자가 조치하는 중인 기록은 닫지 않는다. 직접 근거: `finished-refund-issue.spec.ts`.

`AUTO_REFUND_FAILED`의 `RETRY_REFUND` 조치는 환불만 하지 않고 진행 중이던 주문 취소(`isOrderCancellationInProgress()`)까지 끝낸다. 취소를 맡은 경로를 그대로 이어 가므로 처음 사유·환불 키를 쓰고, 이미 환불된 결제는 다시 요청하지 않는다.

| 주문 | 이어 가는 경로 |
|---|---|
| 결제 전에 취소된 주문의 늦은 결제(§5) | `retryCancelledOrderRefund()`. 끝나면 `LATE_PAYMENT` 안내 |
| 배송 후 환불을 시작한 주문 | `PostDeliveryRefundService.refund()`(처음 사유·메모·처리자). 돈과 주문은 끝나고 정산 취소만 남았어도 이어 가 정산과 안내까지 끝낸다 |
| 그 밖의 회차 주문 | `cancelForRound()`. 자리·재배송비·정산까지 정리하고 결제된 주문이면 안내한다. 회차가 취소됐거나 취소 중이면 회차 취소와 같은 `ROUND_CANCELLED`, 아니면 `ADMIN_REFUND` |
| 예전 방식 주문(회차 아님) | 환불만 한다(취소가 진행 중이어도 환불한다). 취소는 주문 화면에서 끝낸다 |

그 뒤 결제 문서와 주문을 다시 읽어, 결제가 `CANCELLED`/`REFUNDED`이고 주문도 끝났을 때만 `RESOLVED`로 바꾼다(본 결제 기록은 주문이 `CANCELLED`, 재배송비 기록은 진행 중인 취소가 없음, 배송 후 환불 주문은 `isSettlementCancellationFinished()`까지). 환불은 됐지만 주문이 끝나지 않았으면 `ORDER_CANCELLATION_INCOMPLETE`로 `OPEN`을 유지한다. 직접 증거: `operations-refund-retry-completes-order.spec.ts`. 그 밖에도 `OPEN`을 유지하고 `failureCode`(`REFUND_PENDING`·`REFUND_NOT_CONFIRMED`·`PAYMENT_NOT_FOUND`·`PAYMENT_ORDER_MISMATCH` 등)를 남긴 뒤 `409`로 응답한다.

재배송비 환불 결과가 불명확하면 `AUTO_REFUND_FAILED`를 charge의 `storeId`, `paymentId: null`, `chargeId`로 기록한다. 그래서 가게 범위 운영 기록 목록에 보이고, `RETRY_REFUND`는 기록이 가리키는 `orderCharges/{chargeId}` 한 건을 `retryOrderChargeRefund()`로 다시 환불하고, 주문 취소가 진행 중이면 위와 같이 취소까지 끝낸 뒤 charge가 `REFUNDED`일 때만 해결로 바꾼다. 취소된(취소 중인) 주문이나 필요 없어진 결제인지 최신 주문으로 확인하고, 아니면 환불하지 않고 `CHARGE_REFUND_NOT_ELIGIBLE`과 이유를 남긴다(`order-charge-refund-provider-ambiguity.spec.ts` C8, `operations.service.spec.ts` 재배송비 환불 기록 블록). 수정 전에 빈 `storeId`로 남은 기록은 가게 범위 조회로 닿지 않는다(BACKLOG `CHARGE-REFUND-ISSUE-ROUTING`).

이 이슈가 열려 있으면 상태를 추측하거나 PortOne 콘솔에서 반복 환불하지 않는다. 운영 조치는 `docs/specs/ops/mvp-sales-round-runbook.md`를 따른다.

## 15. 검증 원칙

결제 계약 변경 시 최소 확인:

- `apps/api/src/payments/payments.controller.ts`
- `apps/api/src/payments/payments.service.ts`
- `apps/api/src/payments/payment-finalization.service.ts`
- `apps/api/src/payments/payment-refund.service.ts`
- `apps/api/src/payments/order-charge-payment.service.ts`
- `apps/api/src/payments/portone.client.ts`
- 관련 unit/e2e tests
- `packages/shared/src/payment.types.ts`
- 회차 결제면 `docs/specs/mvp-sales-round-direct-delivery.md`
- 운영 예외면 runbook

특히 finalization 안전성 변경 시 `PENDING`, `FAILED`, `CANCELLED`, `PAID`, 금액 불일치와 회차/legacy 경로를 각각 회귀 테스트로 확인한다. 문서에 적힌 원하는 불변식을 구현 완료 증거로 대신하지 않는다.

실제 결제·환불은 테스트 문서에 적힌 예시만으로 실행하지 않는다. 대상 환경과 승인 범위를 확인한다.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-26 | 환불이 끝난 뒤 도착한 실패는 닫힌 `AUTO_REFUND_FAILED` 기록을 다시 열지 않음 |
| 2026-12-26 | 늦은 결제 환불 뒤 다시 온 웹훅이 발송 기록이 없는 안내를 다시 맡김(§5) |
| 2026-12-26 | 환불이 끝난 `AUTO_REFUND_FAILED` 기록을 까닭과 함께 자동으로 닫음. 늦은 결제 안내가 겹친 취소 안내와 두 번 가지 않음(§5·운영 기록) |
| 2026-12-25 | 상점·통화·채널 검증(#829)을 회차 쓰기 줄·늦은 결제 이어받기·재배송비 변경과 합침. 멈춘 주문에는 `latePaymentUnsettledAt`을 남기지 않고 멈춤 확인이 기한 없이 다시 봄(§8). 취소 중이던 주문의 결제가 결제사에서 취소되면 결제 기록을 먼저 환불로 맞춘 뒤 닫음(§6). 결제 전에 취소된 재배송비 청구는 다시 결제하지 못하고 판매자가 금액을 다시 정하거나 받지 않을 수 있음(§10). 직접 증거: `payment-context-round-flow.spec.ts` |
| 2026-12-25 | 닫힌 주문의 결제가 늦게 확인됐을 때 그 뒤에 같은 상품을 다시 사서 결제했으면 되살리지 않고 환불하고 안내함(§8) |
| 2026-12-25 | 닫힌 주문의 결제를 확인하고도 확정·환불을 끝내지 못하면 `latePaymentUnsettledAt`을 남겨 72시간 뒤에도 10분 작업이 이어받음. 72시간이 넘으면 운영 기록을 한 번 남김(§8) |
| 2026-12-25 | 결제 확정과 결제 대기 주문 닫기를 주문 만들기와 같은 줄에 세움(확정이 먼저). 확정 transaction의 왕복을 세 번으로 줄임. 15분 정리는 잠시 닫지 못한 주문을 조회 실패로 기록하지 않음(§6·§7) |
| 2026-12-25 | 늦은 결제로 자리를 다시 잡을 때 이미 결제한 수량과 합쳐 1인 상한을 넘으면 환불하고 안내함(§8) |
| 2026-12-25 | 결제 전 재배송비를 고치거나 받지 않으면 옛 청구를 떼고 새 결제 ID를 씀. 옛 결제창의 늦은 결제는 환불(§10) |
| 2026-12-25 | 취소가 끝난 주문의 `ORDER_CANCELLATION_STALLED` 기록을 10분 작업이 자동으로 닫음. Timestamp로 적힌 시도도 구분함(§8) |
| 2026-12-25 | 재배송비를 닫는 24시간을 손님이 마지막으로 결제 정보를 받아 간 때(`paymentRequestedAt`)부터 셈(§10) |
| 2026-12-25 | 사람이 적은 취소 사유와 시스템이 닫은 사유를 구분하고(`systemCloseReason()`), 결제 전 취소는 어느 경로가 끝내도 `cancelledBeforePaymentAt`을 남김(§7·§8) |
| 2026-12-26 | 받을 수 없는 결제를 환불한 기록(`PAYMENT_CONTEXT_REFUNDED`)을 critical로 올리고 커밋 뒤 30분에 한 번 알림(#829, §6·§10) |
| 2026-12-25 | 15분 정리가 PortOne에서 실패·취소로 끝난 결제를 보면 `timeout`이 아니라 `payment_failed`로 닫음(§7) |
| 2026-12-25 | 운영 조치 `RETRY_REFUND`가 진행 중인 주문 취소까지 끝내고, 주문이 끝나지 않았으면 기록을 닫지 않음(§14) |
| 2026-12-25 | 멈춘 취소 알림이 `REFUNDING`뿐 아니라 `REFUND_FAILED`·`LOCAL_PENDING`·`LOCAL_FAILED`도 봄(§8) |
| 2026-12-25 | PortOne 취소 응답의 `cancellation.status`가 `SUCCEEDED`일 때만 환불 완료로 적음(§9) |
| 2026-12-25 | 10분 작업이 결제 전에 취소된 회차 주문의 늦은 결제도 찾아 환불함(§8). 이미 취소된 주문의 결제를 환불하면 `LATE_PAYMENT` 안내를 한 번 보냄(§5) |
| 2026-12-25 | 결제 실패·취소 웹훅은 PortOne을 다시 읽어 실패·취소로 끝난 결제만 닫음(§5·§10). 지금 보류에 필요한 재배송비는 실패해도, 이미 `FAILED`여도 다시 결제할 수 있음 |
| 2026-12-24 | PortOne을 읽는 모든 자리가 `CANCELLED`를 취소 웹훅과 같게 처리(#829, §6). 조회 중 확정된 주문과 정상 결제된 재배송비의 취소를 `PROVIDER_REVERSAL_DETECTED`로 남기고, 그 재배송비로는 재배송을 재개하지 못하게 함. 취소 사실과 되돌림 기록은 한 트랜잭션에 쓰고, 조회 뒤 처리 실패를 `PAYMENT_LOOKUP_FAILED`와 구분함. 확정·재배송비 환불은 요청 바로 앞에서 취소 기록을 다시 봄. 멈춘 주문·청구의 결제 정보 재요청은 409 `PAYMENT_ON_HOLD`. 결제 조회·청구 생성 응답에서 내부 기록을 뺌 |
| 2026-12-23 | 본 결제·재배송비 확정에 PortOne 상점·통화·채널 검증 추가(#829, §6·§10). 운영에서 TEST·비KRW는 자동 환불, 상점이 다르거나 값이 없으면 확정도 환불도 하지 않고 멈춘 뒤 한 번 알림. 멈춘 결제는 설정을 고치면 주기 작업이 확정하고 기록을 닫음. 운영 기록 `PAYMENT_CONTEXT_HELD`·`PAYMENT_CONTEXT_REFUNDED` 추가. 결제사 전액 취소를 `providerCancelledAt`으로 남겨 늦은 `PAID` 응답의 재확정을 막고, 불일치 환불은 요청 직전에 다시 판정하며, 멈춤 알림은 나갔는지까지 확인. 멈춘 주문·재배송비는 손님에게 다시 결제하지 말라고 안내하고, 주문 응답에서 내부 멈춤·환불 표시를 뺌 |
| 2026-12-23 | 주문 확정과 확정 환불을 배타적으로 만들고 한 결제의 환불 키를 하나로 고정(§6). 다른 시도가 처리 중이면 환불 완료 대신 `503`, 중단된 확정 환불과 취소가 끝난 주문의 본 결제 환불은 10분 작업이 같은 키로 최대 5회 이어받아 끝냄(§8). 두 표시의 키가 다르거나 읽을 수 없는 표시는 환불하지 않고 운영 기록으로 넘김. 자동 환불은 소유권 트랜잭션에서 최신 주문으로 대상을 다시 확인하고, 취소 호출자는 다른 시도가 환불 중이면 취소를 끝내지 않음(§9 상태별 표) |
| 2026-12-05 | #904 후속 — 취소 주문 결제 환불을 첫 요청부터 `verifyProviderFirst`로 보냄. 환불 실패는 기존 `cancellation`을 지키며 `REFUND_FAILED`·`autoRefundFailures`만 갱신. 재시도 환불 성공 시 `PENDING`+`REFUND_FAILED` 주문을 `CANCELLED`·`COMPLETED`로 닫고 결제 예약 반환. `PENDING` 정리 작업은 finalization 실패를 `PAYMENT_LOOKUP_FAILED`로 기록하지 않고, 자동 재시도 5회 뒤 건너뜀 |
| 2026-12-23 | 10분 작업에 멈춘 취소 알림(`ORDER_CANCELLATION_STALLED`) 추가(§8) |
| 2026-12-23 | 10분 작업이 취소 완료 뒤 확정됐거나 필요 없어진 재배송비의 멈춘 환불을 이어받음(§8·§10). 돌려줄 결제를 `PAID`로 기록할 때 `refundClaim: READY`를 함께 남기고, 환불 전에 PortOne을 먼저 읽음. 이어받아 실행 중인 환불은 `CLAIMED`로 보호하고, `RETRY_REFUND`는 기록이 가리키는 재배송비 한 건만 확인 뒤 환불 |
| 2026-12-23 | 본 결제만 환불된 채 멈춘 회차 취소를 다시 실행하면 재배송비까지 환불하고 한 번에 끝나므로 이어 가는 방법을 고침(§8). 재배송비 환불의 첫 사유를 `refundClaim.reason`에 고정(§10) |
| 2026-12-05 | 손님 결제 영수증 조회 `GET /payments/orders/:orderId/receipt` 추가 — 본 결제 기록의 주문자만, 기록에 남은 `receiptUrl`이 없을 때만 PortOne 조회, https 주소만 받아 결제 기록에 `receiptUrl` 저장, 없으면 `404 RECEIPT_NOT_AVAILABLE`, 조회 실패 `503 RECEIPT_LOOKUP_FAILED`. 주문 상세 "영수증 보기" |
| 2026-11-28 | 결제 확정의 취소 진행 판정에 `REFUND_FAILED`를 더함(주문 쪽 정본 `isOrderCancellationInProgress()` 재사용) — 취소 후 환불이 실패한 주문에 같은 `PAID`가 다시 와도 `ACCEPTED`·접수 알림·`refundClaim` 삭제로 가지 않고 PortOne 재조회·같은 `providerKey`로 환불을 다시 시도. `PAID` 결제 기록은 환불 기록이 남은 결제 문서를 덮어쓰지 않고 중단 |
| 2026-11-07 | 손님 재배송비 결제 확인 `POST /payments/orders/:orderId/redelivery-charge/check` 추가 — 주문 당사자만, 연결된 `PENDING` 청구만 PortOne 조회, 청구별 10초 간격 하한, `PAID`일 때만 기존 `finalizePaid()`로 확정하고 그 밖에는 변경 없음. 주문 상세가 PC 결제창 성공 직후 1번, 모바일 복귀 대기 중 6·20·45초에 요청 |
| 2026-12-05 | 본 결제 웹훅 밖 늦은 결제 수렴 추가(§8) — 10분마다 72시간 안의 `timeout`·`payment_failed` 취소 주문을 PortOne에 조회해 `PAID`면 기존 `finalizePaidOrder()`로 넘김. 주문별 30분 간격, 실행당 50건·동시 4, `orders` `status`·`cancelReason`·`updatedAt` 인덱스, Cloud Scheduler 작업 `payments-reconcile-cancelled-orders` |
| 2026-11-07 | 재배송비 웹훅 밖 수렴 추가 — 매분 15분 넘은 `PENDING` 청구를 PortOne에 조회해 `PAID`면 기존 `finalizePaid()`로 확정(필요 없는 결제는 기록 뒤 환불), 비`PAID`는 현재 보류에 필요하면 그대로 두고 다시 필요해질 수 없는 24시간 넘은 청구만 기존 `markFailed()`로 `FAILED`. 청구별 조회 간격 5분·1시간, 동시 4·실행당 50건, `orderCharges` `status`·`createdAt` 인덱스, Cloud Scheduler 작업 `payments-reconcile-pending-charges` |
| 2026-11-06 | 손님 결제 확인 `POST /payments/orders/:orderId/check` 추가 — 주문 당사자만, `PENDING`일 때만 PortOne 조회, 주문별 10초 간격 하한, `PAID`일 때만 기존 `finalizePaidOrder()`로 확정하고 그 밖에는 변경·취소 없음. 결제 완료·주문 상세 화면이 `PENDING` 6·20·45초 뒤 요청 |
| 2026-10-21 | 본 결제 환불에 `verifyProviderFirst` 선택(첫 요청 전 PortOne 재조회) 추가 — 배송 후 환불이 콘솔 수동 환불과 중복되지 않게 함 |
| 2026-10-21 | 소비자 앱에 토스페이먼츠 카드 결제(`NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY`, `payMethod: 'CARD'`)를 추가하고 결제수단별 채널 키와 #540 병합 뒤 운영 카드 채널 LIVE·같은 상점 조건을 명시 |
| 2026-10-10 | 웹훅 거절 로그 집계, 결제사 취소·분쟁 운영 기록, PENDING 정리 cron 동시성, PortOne 시간 상한, 환불 `UNKNOWN` claim·`Idempotency-Key`, 확정 환불 소유 표시, `RETRY_REFUND` 확인 조건, 재배송비 취소 주문 환불을 current source에 맞춰 정합화하고, 상점·통화·채널 미확인(#426 미병합)과 재배송비 환불 운영 기록 라우팅 제약을 명시 |
| 2026-09-25 | `PAYMENT-FINALIZATION-PAID-GUARD`와 `PAYMENT-WEBHOOK-SIGNATURE-COVERAGE`를 직접 회귀 증거와 함께 `IMPLEMENTED / PROVEN`으로 정합화하고 stale 최종 회귀 요구 표현 제거 |
| 2026-08-30 | `finalizePaidOrder()`의 자체 `PAID` guard와 실제 PortOne·PG 결제/환불 역할을 current source에 맞춰 정렬 |
| 2026-08-24 | 문서 정합성 기준에 따라 finalization P0, 본 결제 환불, 재배송비 결제·환불의 검증 상태를 분리 |
| 2026-08-23 | webhook 서명, PortOne 재조회, PENDING reconciliation, 늦은 결제 재확보/환불, refund claim, 재배송비 결제에 맞춰 전면 정합화 |
| 2026-03-27 | PortOne V2 초기 전환 |
| 2026-03-26 | 초기 payments 설계 초안 |
