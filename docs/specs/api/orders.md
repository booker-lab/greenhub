<!-- Language: ko -->

# Orders API / Domain Spec

> **최종 정합화**: 2026-08-30
> **상태**: Current
> **공통 타입 정본**: `packages/shared/src/order.types.ts`
> **FSM 구현 정본**: `apps/api/src/orders/orders.helpers.ts`, `apps/api/src/orders/*lifecycle*`
> **회차 직배송 제품 계약**: `docs/specs/mvp-sales-round-direct-delivery.md`
> **운영 계약**: `docs/specs/ops/mvp-sales-round-runbook.md`

## RC-D source alignment note

현재 작업 트리의 A/B/C 구현 결과를 기준으로 이 문서의 주문 경계를 정렬한다. 전체 회귀 통과나
production 활성화를 이 문서만으로 주장하지 않는다.

## 1. 소유권

`orders`는 consumer·seller·driver가 공유하는 핵심 도메인이다.

- 주문 생성·상태 전이·취소·재배송비·보류·사진 완료 write는 NestJS API가 소유한다.
- 공개 주문 타입은 `packages/shared/src/order.types.ts`가 소유한다.
- Firestore 원문에는 `reservationId`, `clientOrderPayloadHash`, `marketingConsent` 등 공개 DTO 외 내부 필드가 존재할 수 있다.
- legacy와 `schemaVersion: 2` 회차 주문이 공존하므로 한 흐름의 규칙을 다른 흐름에 자동 적용하지 않는다.

## 2. 주문 상태

```ts
type OrderStatus =
  | 'PENDING'
  | 'RECRUITING'
  | 'CONFIRMED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'DELIVERING'
  | 'DELIVERY_HELD'
  | 'HUB_ARRIVED'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REVIEWED'
  | 'CLOSED_UNDELIVERED'
```

`DELIVERY_HELD`는 회차 직배송 배송 실패·재배송 흐름의 현재 상태다.
`CLOSED_UNDELIVERED`는 고객 사유 종결(환불 없음, §8E)이다. 끝난 주문이며 나가는 전이가 없고, 역할별 FSM(일반 `PATCH :orderId/status`)으로는 갈 수 없다. `CANCELLED`(환불)와 다르다.

## 3. 역할별 FSM

`orders.helpers.ts`의 전이 허용 목록은 **필요조건일 뿐 충분조건이 아니다**. service/lifecycle의 소유권·delivery method·결제·회차 불변식을 추가로 통과해야 한다.

### Seller

- `ACCEPTED → PREPARING`
- `CONFIRMED → PREPARING`
- `PREPARING → DELIVERED` — 실제 lifecycle의 parcel 조건 추가
- `PREPARING → DELIVERY_HELD`
- `DELIVERING → DELIVERY_HELD`
- `DELIVERY_HELD → PREPARING`
- `DELIVERY_HELD → CANCELLED`
- seller 취소 기본 허용 상태: `ACCEPTED`, `CONFIRMED`, `PREPARING`

### Driver

- `PREPARING → DELIVERING`
- `PREPARING → DELIVERY_HELD`
- `DELIVERING → HUB_ARRIVED`
- `DELIVERING → DELIVERED`
- `DELIVERING → DELIVERY_HELD`
- `DELIVERY_HELD → DELIVERING`

### 배송 방법 제약 (모든 역할 공통, #549)

역할·상태표로 허용된 전이도 주문의 배송 방법에 맞지 않으면 거부한다(`apps/api/src/orders/orders.helpers.ts` `deliveryTransitionViolation`, 회귀 `delivery-method-transition-guard.spec.ts`).

- `HUB_ARRIVED`: 픽업 코드가 있는 legacy 거점(`hub`) 주문만. 회차 주문(`roundId` 또는 `schemaVersion: 2`)은 배송 방법과 무관하게 금지
- `DELIVERED`: `PREPARING`에서 바로 완료는 택배(`parcel`)만. 거점 주문은 고객 픽업 확인(`HUB_ARRIVED → PICKED_UP`)으로만 끝나고, 배송 방법을 알 수 없으면 거부
- `DELIVERING`: 기사가 나르는 직배송(`direct`)·거점(`hub`) 주문만

### Consumer

- `DELIVERED → REVIEWED`
- `PICKED_UP → REVIEWED`

직접 취소 가능 여부(2026-12-25):

- 손님의 `GET /orders/:orderId`는 취소된 주문의 본 결제에서 환불이 끝난 금액을 `refundedAmount`(원, 양의 정수)로 준다(2026-12-26). 결제 전에 취소했거나, 환불이 아직 끝나지 않았거나, 결제 기록으로 확인되지 않으면 칸이 없다. 늦게 확인된 결제를 환불한 주문에도 있고, 재배송비 환불은 더하지 않는다. `CANCELLED` 주문일 때만 결제 기록을 읽고, 읽지 못하면 칸만 빠진다. 목록(`GET /orders`)과 판매자·기사·관리자 응답에는 없다. 결제 ID·수단·결제사 정보는 싣지 않는다. 직접 증거: `apps/api/src/orders/consumer-refunded-amount.spec.ts`.
- 손님의 `GET /orders/:orderId`는 지금 직접 취소할 수 있는지를 `canCancel`(참·거짓)로 준다. 목록(`GET /orders`)에는 없다. 취소 요청(`PATCH /stores/:storeId/orders/:orderId/cancel`)과 같은 조건 함수를 쓴다(`apps/api/src/orders/order-cancellation-state.ts` `canCustomerCancelOrder`).
- 회차 주문: 취소할 수 있는 상태(`CANCELLABLE_ORDER_STATUSES`)이고 같은 매장 회차의 `orderCloseAt` 전이면 true다. 마감 전이면 `PREPARING`·`DELIVERY_HELD`도 true다. 환불·마무리 단계까지 간 취소(`REFUNDING`·`LOCAL_PENDING`·`LOCAL_FAILED`)는 다시 눌러 이어서 끝낼 수 있어 마감 뒤에도 true다.
- 옛 일반 주문: 공동구매 모집 중(`RECRUITING`)이고 다른 취소 요청이 처리 중이 아니면 true다.
- 이미 `CANCELLED`인 주문은 남은 마무리가 있어도(예: 환불은 끝났고 정산 마무리만 실패한 `LOCAL_FAILED`) false다. 취소 요청은 받아 주지만 손님에게는 끝난 주문이고, 남은 마무리는 매장·관리자 쪽(멈춘 취소 알림, 환불 재시도)이 맡는다.
- 회차를 읽지 못하면 칸을 싣지 않는다. 화면은 칸이 없으면(예전 API 포함) 예전처럼 주문 상태로 정한다. 표시용 값이고, 취소 요청은 트랜잭션에서 다시 판정한다.
- 직접 증거: `apps/api/src/orders/customer-can-cancel.spec.ts`(상태·마감·진행 중 취소마다 `canCancel`과 실제 취소 요청의 결과가 같음, 이미 `CANCELLED`인데 마무리만 남은 주문은 뜻한 예외, 회차 읽기 실패).

### Admin

helper 수준에서는 seller·driver 전이의 합집합과 seller 취소 가능 상태를 허용한다. 실제 endpoint별 추가 불변식은 별도 확인한다.

FSM 표만 근거로 Firestore 주문 상태를 직접 수정하지 않는다.

## 4. 배송 보류·재배송 계약

`DeliveryHoldSnapshot` 핵심 필드:

```ts
{
  heldAt: string
  reasonCode:
    | 'WEATHER'
    | 'ACCESS_UNAVAILABLE'
    | 'ADDRESS_ISSUE'
    | 'CUSTOMER_UNREACHABLE'
    | 'RECEIPT_REFUSED'
    | 'PRODUCT_DAMAGED'
    | 'OTHER'
  reasonMessage: string
  customerResponsible: boolean
  redeliveryFee: number | null
  nextContactAt: string | null
  nextDeliveryAt: string | null
  resolvedAt: string | null
}
```

현재 제품·운영 불변식:

- `WEATHER`는 고객 책임 유료 재배송으로 취급하지 않는다.
- `WEATHER` 외 보류는 고객 책임이면 0원보다 큰 재배송비가 있어야 하고, 고객 책임이 아니면 재배송비를 둘 수 없다. 어긋나면 API가 `400`으로 거절한다(`delivery-hold-policy.ts`).
- 재배송비는 한 번에 10,000원까지다(2026-12-25 사용자 결정, `@greenhub/shared` `MAX_REDELIVERY_FEE_KRW`를 서버 검사와 기사·판매자 보류 창이 함께 쓴다). 넘으면 `400`이다. 새로 매기거나 고칠 때만 적용한다. 상한을 내리기 전에 저장된 보류(50,000원까지)는 그대로 읽고 그 금액으로 결제한다.
- `RECEIPT_REFUSED`(수령 거부) 보류는 고객 책임으로만 남길 수 있다. 고객 책임이 아니거나 재배송비가 없으면 `400`이다.
- `PRODUCT_DAMAGED`(상품 파손)는 `customerResponsible === false`, 재배송비 없음만 받고 새 배송 시각은 요구하지 않는다. 배송 중(`DELIVERING`)인 기사 요청만 받고 판매자·관리자·`PREPARING` 보류는 `400`이다(`assertDeliveryHoldOrigin`).
- 재배송하지 않는 보류(`@greenhub/shared` `NON_REDELIVERABLE_HOLD_REASONS`, 현재 `PRODUCT_DAMAGED`)에서는 `→ CANCELLED` 외 전이를 모든 역할에서 거절한다(판매자·관리자 `403`, 기사 `DRIVER_ORDER_STATE_CONFLICT`, `orders.helpers.ts` `deliveryTransitionViolation`). 취소는 기존 판매자 취소 경로로 본 결제와 결제된 재배송비를 전액 환불한다.
- 고객 책임 첫 배송 실패에 양수 재배송비가 필요하면 주문자 본인이 `REDELIVERY_FEE` charge를 생성·결제한다.
- 같은 hold에 charge를 중복 생성하지 않는다.
- **유료 재배송은 결제 완료 전 실제 배송을 다시 시작하면 안 된다.**
- 해소되지 않은 유료 재배송 보류(결제 전, 또는 결제 후 배송 재개 전)가 열린 `PREPARING` 주문(재배송 준비로 돌린 주문)의 `→ DELIVERY_HELD`는 `409`(기사 요청은 `DRIVER_ORDER_STATE_CONFLICT`)다. 같은 주문이 회차 보류 건수에 두 번 세어지고 재배송비 결제 연결이 끊기는 것을 막는다.
- 결제 요청 알림을 받은 동안 소비자가 실제 결제 endpoint/UI를 사용할 수 있어야 한다.
- 유료 재배송까지 실패하면 자동 환불을 추측하지 않고 `REDELIVERY_FAILED` 운영 이슈로 이관한다. 재배송비를 낸 주문이 다시 고객 책임으로 보류되면 그 보류를 저장하는 트랜잭션에서 기록과 `requiresOperationalReview`·`redeliveryFailureIssueId`·`redeliveryFailureHoldAt`을 함께 남기고 커밋 뒤 알린다(주문당 기록 하나, 사람이 닫은 기록은 새 보류에서만 다시 연다). 재배송비가 없는 보류(기상·판매자 책임)는 결제 없이 다시 배송하므로 남기지 않는다. 직접 증거: `redelivery-failed-again.spec.ts`.

결제 전 재배송비 바꾸기(2026-12-25, `RedeliveryFeeAdjustmentService`):

매장 주인 판매자와 관리자는 손님이 아직 결제하지 않은 재배송비를 세 가지로 바꿀 수 있다. 본문에는 보고 있던 보류의 `heldAt`을 싣고, 그사이 다른 보류로 바뀌었거나 이미 처리됐으면 `409`다.

| 요청 | 하는 일 |
|---|---|
| `PATCH …/redelivery-fee` `{ heldAt, amount }` | 1원~10,000원의 정수로 바꾼다. 주문에서 옛 청구를 떼고 다음 결제는 새 결제 ID를 쓴다. 같은 금액이면 아무것도 쓰지 않는다. 손님에게 저절로 알리지 않는다 |
| `POST …/redelivery-fee/waive` `{ heldAt }` | 받지 않는다. 보류를 `customerResponsible: false`, `redeliveryFee: null`로 바꾸고 옛 청구를 뗀다. 처음부터 고객 책임이 아닌 보류와 같아져 결제 없이 재배송하고 손님 화면의 결제 버튼이 사라진다. `PREPARING`이면 보류도 풀고(`resolvedAt`) 회차 보류 수를 1 줄인다. 수령 거부 보류도 이 요청으로는 고객 책임이 아니게 된다 |
| `POST …/redelivery-fee/request` `{ heldAt }` | `ORDER_REDELIVERY_PAYMENT_REQUESTED`를 다시 보낸다. 같은 보류에서 서울 날짜 하루 3번까지(`redeliveryFeeRequest`에 셈)이고 넘으면 `409`다. 판매자가 직접 누른 것이라 밤 21:00~07:00에도 보낸다. 발송을 맡기고 바로 답하므로 횟수는 요청할 때 센다. 알림톡과 문자가 모두 실패했거나 갔는지 모르면 `CUSTOMER_NOTICE_FAILED` 운영 기록이 열려 판매자 주문 상세의 "연락·환불·분쟁 기록"에 보인다. 발송 처리 자체가 예외로 끝나면 운영 텔레그램으로만 알린다 |

- 받는 때: 회차 주문이 `DELIVERY_HELD`나 `PREPARING`이고 지금 보류에 재배송비 결제가 필요하며 취소가 진행 중이 아닐 때다. 재배송비를 낸 재배송이 다시 고객 책임으로 보류된 주문은 손님이 또 결제할 수 없으므로 받지 않기만 되고, 이미 낸 재배송비는 그대로 둔다.
- 결제사에 만들어진 청구가 있으면 먼저 PortOne을 다시 읽는다. 결제됐으면 확정한 뒤 `409 REDELIVERY_FEE_ALREADY_PAID`로 거절하고, 승인·입금을 기다리는 중이거나 확인하지 못하면 `409`로 거절하고 바꾸지 않는다(판단 표는 `payments.md` §10). 이미 결제한 재배송비는 이 요청으로 바꾸지 않는다.
- 금액 변경과 받지 않기는 같은 트랜잭션에서 행동 기록 `store.redelivery_fee.changed`·`store.redelivery_fee.waived`(누가·언제·얼마에서 얼마로)를 남긴다.
- 판매자·관리자의 주문 상세 응답(가게 경로와 `GET /orders/:orderId` 모두)은 결제가 필요한 보류가 있으면 `redeliveryFeeActions`(`canChangeAmount`·`canWaive`·`canRequestPayment`·`requestsLeftToday`)를 싣는다. 표시용이고 요청 때 다시 판정한다. 판매자 앱은 이 칸이 없으면(예전 API) 버튼을 보이지 않는다. 손님·기사 응답은 바뀌지 않는다.
- 직접 증거: `redelivery-fee-adjustment.spec.ts`, `redelivery-fee-adjustment.controller.spec.ts`.

현재 알림 매핑:

- `PREPARING|DELIVERING → DELIVERY_HELD` → `ORDER_DELIVERY_HELD`. 손님이 지금 결제할 수 있는 재배송비가 있는 보류면 이어서 `ORDER_REDELIVERY_PAYMENT_REQUESTED`도 보낸다(2026-12-26 사용자 결정). 둘 다 밤에도 바로 보낸다. 재배송비가 없는 보류나 유료 재배송 뒤 다시 보류한 주문에는 결제 안내를 보내지 않는다
- `DELIVERY_HELD → PREPARING` → `ORDER_REDELIVERY_PAYMENT_REQUESTED`(손님이 그 재배송비를 지금 결제할 수 있을 때만. 이미 결제했거나 유료 재배송 뒤 다시 보류한 주문에는 보내지 않는다). 보류할 때 보낸 결제 안내와 멱등 키(`order-transition:{orderId}:DELIVERY_HELD:PREPARING:hold-n`)가 같고, 판매자가 이 보류에서 결제를 다시 요청한 적이 있어도 보내지 않으므로 한 보류에서 거듭 가지 않는다
- `DELIVERY_HELD → DELIVERING`, 유료 재배송의 `PREPARING → DELIVERING` → `ORDER_DELIVERING`(2026-12-26 사용자 결정). `ORDER_REDELIVERY_SCHEDULED`는 템플릿만 남아 있고 지금 보내지 않는다
- 상태 변경 없이 판매자가 다시 요청 → `ORDER_REDELIVERY_PAYMENT_REQUESTED`(위 표)

이 매핑은 현재 코드 사실이다. `RoundOrderLifecycleService`와 `OrdersLifecycleService`는 회차 주문의
각 `DELIVERING` 전환 직전에 공통 `assertPaidRedeliveryResume`를 호출한다. 현재 배송 보류와 charge의
`orderId`·`storeId`·`userId`·`heldAt`·금액·type 연결 및 `status === 'PAID'`를 확인하고, charge가
누락되었거나 `PENDING|FAILED|REFUNDED`이거나 연결이 다르면 상태 변경 전에 거부한다. `DELIVERY_HELD
→ PREPARING`에서는 유료 보류 표식을 해소하지 않아 소비자가 결제를 계속할 수 있고, 결제 완료 뒤
`PREPARING → DELIVERING` 또는 직접 `DELIVERY_HELD → DELIVERING`을 재개한다. 무료·운영 책임 보류는
불필요한 결제 gate 없이 기존 정책으로 처리한다.

이 문서는 위 source guard의 존재를 기록한 것이며, 동시성·전체 lifecycle의 최종 release 판정은
별도 최종 회귀에서 한다.

## 5. 주문 생성

`CreateOrderDto`는 legacy와 회차 주문을 함께 수용한다. DTO 통과만으로 주문 가능하지 않으며 상품·회차·배송지역·한도·가격·소유권·판매모드·멱등성을 service에서 검증한다.

손님이 온 곳(`acquisition.source`, 2026-12-25 사용자 결정 Q115):

- 값은 `carrot`·`instagram`·`kakao`·`direct`·`unknown`이고 `@greenhub/shared` `ORDER_ACQUISITION_SOURCES`가 정한다. 그 밖의 값은 400이다. `acquisition`은 선택 칸이라 없어도 주문을 받고, 이미 저장된 `carrot` 기록과 값이 없는 예전 주문은 그대로 읽는다.
- 판매자 공유 링크의 `utm_source`는 이 값을 그대로 쓴다. 소비자 앱(`apps/consumer/src/lib/acquisition.ts`)은 흔한 다른 표기(`daangn`·`당근`, `ig`, `kakaotalk`)도 같은 곳으로 읽어 탭 저장소에 두고, 다른 곳의 링크로 다시 들어오면 마지막 값으로 바꾼다.
- 배포 순서: 값을 더하면 API가 소비자 앱보다 먼저 나간다. 예전 API는 새 값의 주문을 400으로 거절한다. 되돌릴 때는 소비자 앱을 먼저 되돌린다.

문구 택(`roundItems[].tagTexts`, 2027-01-01 사용자 결정):

- 선택 칸 `[{ main, sub? }]`이다. 고른 선택지에 `asksTagText`가 있으면 개수가 `quantity`와 같아야 하고, 없는데 문구가 오면 400이다. 판정·글자 규칙·저장 모양은 `mvp-sales-round-direct-delivery.md` "문구 택"이 소유한다.
- 요청 모양은 DTO가 본다: 배열 999개, 한 줄 200자(`TAG_LINE_INPUT_MAX_LENGTH`)까지다. 정리하면 줄어드는 글이 있어 넉넉히 두고, 실제 글자 수(10자·20자)는 서비스가 고객이 읽을 말로 알려 준다.
- 주문 내용 해시에는 문구가 있을 때만 넣는다. 문구가 없거나 빈 배열인 요청의 해시는 이 칸이 생기기 전과 같다. 같은 결제 시도에 문구만 다르면 409다. 같은 결제를 다시 보내면 그사이 상품 옵션이 바뀌어도 처음 저장한 문구 그대로 기존 주문을 돌려준다.
- 배포 순서: 요청 검증이 모르는 칸을 400으로 거절하므로 API를 소비자·판매자 앱보다 먼저 배포한다. 세 앱이 모두 나간 뒤에 상품에 이 옵션을 등록한다. 칸이 없는 옛 소비자 앱으로 이 옵션을 고르면 400이고, 문구를 적으라는 말과 새로고침 안내가 나간다. 이 옵션을 등록한 뒤 API를 이 칸이 없는 버전으로 되돌리려면 먼저 상품에서 그 옵션을 뺀다. 옛 API는 문구 없는 유료 택 주문을 그대로 받는다.
- 직접 증거: `round-order-extras.spec.ts`·`round-order-extras.flow.spec.ts`(판정, 무변경 거절, 재요청, 해시), `apps/api/test/mvp-sales-round.e2e-spec.ts`(늦은 결제 뒤에도 문구가 남음).

회차 주문 결제 시도 ID(`clientOrderRequestId`) 재요청(2026-12-05, C-02):

- 주문 문서 ID는 가게·고객·결제 시도 ID로 정해진다. 같은 ID 재요청은 주문 내용 해시가 다르면 409로 거절한다(기존 계약).
- 내용이 같아도 기존 주문을 돌려주는 것은 주문이 `PENDING`이고 그 예약(`checkoutReservations/{reservationId}`)이 `HELD`·만료 전일 때뿐이다. 이미 결제한 주문은 아래 `CHECKOUT_ATTEMPT_PAID`, 그 밖(결제 실패·시간 초과로 취소, 예약 반환·만료, 미배송 종결)은 409와 `code: CHECKOUT_ATTEMPT_ENDED`로 거절하고 아무것도 쓰지 않는다(`round-order-create.service.ts` `assertCheckoutAttemptReusable`). 끝난 주문을 돌려줘 그 주문에 결제가 승인되고 자동 환불되는 일을 막는다.
- 이미 결제한 주문은 409 `code: CHECKOUT_ATTEMPT_PAID`(문구 "이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.", 그 주문의 `orderId`)로 거절하고 아무것도 쓰지 않는다(2026-12-24). `CHECKOUT_ATTEMPT_ENDED`를 받은 앱은 자동으로 새 주문을 만들므로, 결제한 줄 모르고 다시 누른 손님이 두 번 결제하지 않게 구분한다. 새 시도 ID로 같은 상품을 다시 주문하는 경우는 아래 `SAME_ITEM_ORDER_EXISTS`가 확인받는다.
  - 대상: 주문 상태가 `PENDING`·`CANCELLED`·`CLOSED_UNDELIVERED`가 아닌 주문(취소 진행 중 포함), 그리고 상태가 `PENDING`·`CANCELLED`여도 환불이 끝나지 않은 주문(`cancellation.status`가 `REFUNDING`·`REFUND_FAILED`, 또는 끝나지 않은 `finalizationRefund`).
  - `orderId`는 요청한 고객의 주문일 때만 싣는다. 내용이 다른 재요청은 위의 기존 409, 다른 고객의 이어서 결제는 403이라 결제 여부도 알리지 않는다.
- 같은 회차에 같은 상품의 다른 주문이 있는데 손님이 확인하지 않았으면 409 `code: SAME_ITEM_ORDER_EXISTS`(문구 "이미 결제한 상품이에요. 주문 내역에서 확인해 주세요.")로 거절하고 아무것도 쓰지 않는다(2026-12-24). 새로고침이나 다른 기기에서는 시도 ID가 바뀌고, 예전 탭은 그사이 다른 탭에서 결제한 것을 모르므로 위 두 코드로 막지 못한다. 손님이 확인하면 하나 더 살 수 있다.
  - 요청의 선택 칸 `acknowledgedOrders: [{ orderId, paymentState: 'paid' | 'pending' }]`(최대 100)은 손님이 이미 알고 있거나 결제되지 않은 것을 확인한 주문과 확인한 때의 결제 상태다. 칸이 있으면(빈 배열 포함) 확인하고, 칸이 없는 요청(옛 앱)은 조회도 거절도 하지 않는다. `null`과 모르는 값은 400이다. 주문 내용 해시에 넣지 않고 주문에 저장하지 않는다.
  - 같은 고객·가게·회차의 다른 주문에 같은 회차 상품·같은 옵션(순서 무관, 수량은 보지 않음)이 있고 손님이 확인하지 않았으면 거절한다. 겹친 주문을 모두 `orders: [{ orderId, paymentState, roundItemIds }]`로 주며 `roundItemIds`는 겹친 상품만이다.
  - 확인은 확인한 상태에서만 유효하다. 지금 `pending`인 주문은 목록에 있으면 넘어가고, 지금 `paid`인 주문은 `paid`로 확인한 것만 넘어간다. `pending`으로 확인한 주문이 그 뒤 결제됐으면 다시 409로 알린다.
  - `paymentState`는 결제됐고 살아 있는 주문이면 `paid`, 결제 대기면 예약이 만료됐어도 `pending`이다(늦게 결제가 확인될 수 있다). 취소됨·미배송 종결·취소나 환불이 시작된 주문은 뺀다.
  - 같은 시도 ID의 기존 주문이 있으면 내용 불일치 409와 `CHECKOUT_ATTEMPT_PAID`·`CHECKOUT_ATTEMPT_ENDED`가 먼저다. 이어 쓸 수 있는 주문이면 결제 정보를 돌려주기 전에 자기 자신을 뺀 주문에 같은 규칙을 적용한다(기존 주문의 `orderItems`로 비교). 주문 상세 이어서 결제(`payment-resume`)에는 적용하지 않는다.
  - 배포 순서: 요청 검증이 모르는 칸을 400으로 거절하므로 서버를 소비자 앱보다 먼저 배포한다. 서버를 이 칸이 없는 버전으로 되돌리려면 앱을 먼저 되돌린다.
  - 남는 틈(막지 않음): 손님이 결제창 두 개를 동시에 열어 둘 다 결제하는 경우, 주문 상세에서 예전 결제 대기 주문을 이어서 결제하는 경우, `pending`으로 확인한 직후 결제사가 승인했는데 서버가 확정하기 전에 다시 보낸 요청이 도착하는 경우. 마지막은 서버가 결제사에 다시 물어도 묻는 직후의 승인을 막지 못해 그대로 둔다.
- 소비자 앱은 결제창을 닫거나 취소해도 주문 내용이 같으면 같은 ID를 다시 보낸다(모바일 복귀를 위해 탭 `sessionStorage`에 둔다, `apps/consumer/src/lib/checkout-attempt.ts`). 그래서 시도마다 예약이 쌓여 같은 회차 활성 결제 예약 한도(3건)에 걸리지 않는다. `CHECKOUT_ATTEMPT_ENDED`를 받으면 새 ID로 한 번만 다시 주문한다. 2026-10-04 결정(재시도해도 이전 시도의 예약은 반환하지 않음)과 늦은 결제 재확보·자동 환불 흐름은 바꾸지 않는다.
- 주문 상세 이어서 결제(2026-12-05, 빠진 기능 2순위): `POST /stores/:storeId/orders/:orderId/payment-resume`은 주문자만(아니면 403, 다른 가게·없는 주문·회차가 아닌 주문은 404) 위와 같은 조건(주문 `PENDING`·예약 `HELD`·만료 전)일 때 주문 생성과 같은 응답(`orderId`·`orderNumber`·`reservationId`·`portonePaymentParams`)을 돌려준다. 이미 결제한 주문은 위와 같은 409 `CHECKOUT_ATTEMPT_PAID`, 그 밖은 409 `CHECKOUT_ATTEMPT_ENDED`다. 읽기만 한다(`RoundOrderCreateService.resumePayment`). 소비자 주문 상세는 결제창을 열기 직전에 이 경로를 부르고, PortOne `paymentId`는 주문 ID다.
- 직접 증거: `apps/api/src/orders/mvp-order-flow.spec.ts`(취소·예약 반환·만료 처리·만료 시각 경과 4경우 거절과 무변경, 살아 있는 예약은 기존 주문 반환, 이미 결제한 시도의 `CHECKOUT_ATTEMPT_PAID`와 끝난 시도 구분), `apps/api/src/orders/same-item-order-guard.spec.ts`(`SAME_ITEM_ORDER_EXISTS` 상태별 판정·옵션 비교·확인한 주문 제외·확인 뒤 결제된 주문·같은 시도 이어 쓰기·옛 앱 미적용·쓰기 없음·동시 시도), `apps/consumer/src/hooks/usePayment.test.mjs`(결제창 취소 뒤 같은 ID, 내용 변경 시 새 ID, 거절 뒤 새 ID로 1회 재주문, `CHECKOUT_ATTEMPT_PAID`에는 재주문하지 않음, 모바일 복귀 뒤 같은 ID·완료 뒤 삭제).

결제하지 않은 예약의 반복 만료 제한(2026-12-25 사용자 결정):

- 같은 고객이 같은 회차에서 결제 없이 만료된 예약이 3번(`UNPAID_EXPIRY_LIMIT`) 쌓이면 마지막 만료 시각부터 1시간(`UNPAID_EXPIRY_BLOCK_MS`) 동안 새 예약을 409와 "결제하지 않은 주문이 여러 번 만료돼 잠시 주문할 수 없어요. 1시간 뒤에 다시 시도하거나 전화로 문의해 주세요."로 거절한다. 아무것도 쓰지 않는다. 1시간이 지난 뒤 다시 만료되면 그 만료부터 다시 1시간이다.
- 세는 것은 시간 초과로 닫힌 예약(`EXPIRED`)과 그 주문(`cancelReason: timeout`)이다. 결제 실패(`payment_failed`), 닫힌 뒤 결제가 확인된 주문(다시 확정됐거나 `finalizationRefund`·`latePaymentRefundedAt` 기록 또는 환불하는 `cancellation` 기록이 있음), 다른 회차는 세지 않는다. 시간 초과로 닫힌 주문은 나중에 취소를 요청해도 시간 초과로 세고, 스스로 취소한 예약으로는 세지 않는다(결제 없이 끝난 취소는 `cancellation`이 `COMPLETED`이고 `cancelledBeforePaymentAt`이 있다). 3번이 찼을 때만 후보 주문의 결제 문서(`payments/{orderId}`)도 읽어, 있으면 세지 않는다. 결제 문서는 결제가 확인됐을 때만 생긴다. 만료 시각이 지났지만 아직 정리되지 않은 예약도 세지 않는다.
- 결제하지 않은 채 10분(`UNPAID_CANCEL_MIN_HELD_MS`) 넘게 잡았다가 손님이 스스로 취소한 예약은 따로 센다(2026-12-26 사용자 결정). 같은 고객이 같은 회차에서 6번(`UNPAID_CANCEL_LIMIT`) 쌓이면 마지막 취소부터 1시간(`UNPAID_CANCEL_BLOCK_MS`) 동안 그 회차의 새 예약을 409와 "결제하지 않은 주문을 여러 번 취소해 잠시 주문할 수 없어요. 1시간 뒤에 다시 시도하거나 전화로 문의해 주세요."로 거절한다. 10분 안에 한 취소(주소를 고쳐 다시 주문하는 경우 등), 결제한 뒤의 취소, 취소한 뒤 결제가 확인돼 환불된 주문, 결제 실패, 판매자·관리자·회차 취소는 세지 않는다. 취소할 때 예약에 남기는 `cancelledUnpaidByCustomer`와 예약 시각·풀린 시각으로 고르고, 6번이 쌓였을 때만 그 주문과 결제 문서를 읽어 결제 없이 끝난 취소인지(위와 같은 조건) 확인한다. 이 칸이 없는 예전 예약은 세지 않는다.
- 회차 마감과 활성 예약 3건 안내가 이 안내들보다 먼저다. 이미 잡은 살아 있는 예약의 결제는 막지 않는다. 소비자 앱은 문구를 그대로 보여 준다.
- 직접 증거: `apps/api/src/orders/unpaid-expiry-limit.spec.ts`.

회차 주문이 몰릴 때(2026-12-25, `RoundOrderCreateService.create`·`RoundWriteQueueService`):

- 주문을 받으면 트랜잭션 없이 같은 판정을 먼저 해 본다(`precheck`). 마감·한도·1인 상한처럼 받을 수 없는 주문은 여기서 같은 오류로 끝나고 회차 문서를 잠그지 않는다. 거절하기 전에 주문 문서를 한 번 더 읽어, 그사이 같은 결제 시도의 앞 요청이 만든 주문이 있으면 거절하지 않고 기존 주문 재요청으로 다룬다.
- 통과한 주문은 서버 안에서 사전 확인이 끝난 순서대로 한 줄로 선다. 몇백 ms 차이로 온 요청의 도착 순서까지 지키지는 않는다. 15초(`ROUND_WRITE_QUEUE_WAIT_LIMIT_MS`)를 기다려도 차례가 오지 않으면 아무것도 쓰지 않고 503과 "요청이 몰려 잠시 처리하지 못했어요. 잠시 후 다시 시도해 주세요."로 답한다(Firestore 일시 오류와 같은 본문, `retryable: true`). 한 건이 5초(`ROUND_WRITE_QUEUE_HOLD_LIMIT_MS`)를 넘기면 그 건은 계속 두고 다음 건을 시작한다. 이미 만든 주문을 돌려주는 재요청은 줄을 서지 않는다.
- 트랜잭션은 왕복 세 번이다: 이 주문만 쓰는 문서(주문·가게·사용자·예약·상품, 결제하지 않은 횟수가 한도만큼 쌓였으면 그 주문과 결제)를 한꺼번에, 여러 주문이 함께 고치는 문서(주문번호 카운터·회차·회차 상품·옵션 재고)와 내 주문·내 예약을 한꺼번에, 저장. 미리 본 값은 쓰지 않고 한도·1인 상한·같은 시도·같은 상품을 이 안에서 읽은 값으로 다시 판정한다.
- 줄은 서버 한 대 안에서만 통한다. 서버가 여러 대이거나 두 건이 겹쳐도 한도와 중복은 트랜잭션이 지킨다.
- 결제 확정, 결제 대기 주문 닫기(결제 실패·15분 정리), 회차 주문 취소도 같은 줄에 선다. 줄에는 `runTransaction`만 넣고 결제사 호출과 알림은 넣지 않는다. 줄 안에서 다시 줄을 서면 기다리지 않고 바로 오류로 끝난다.

  | 하는 일 | 서는 곳 | 15초를 넘기면 |
  |---|---|---|
  | 주문 만들기, 결제 대기 주문 닫기(`closePendingOrder`), 취소 시작(`claimCancellation`) | 온 순서 | 아무것도 쓰지 않고 503 |
  | 결제 확정(`finalizePaidOrder`) | 기다리는 위 일보다 앞(확정끼리는 온 순서) | 아무것도 쓰지 않고 503. 이어받는 곳은 payments.md §6 |
  | 시작한 취소의 마무리(`applyLocalCancellation`), 환불 뒤 결제 대기 주문의 마무리(`completeCancellationAfterRefund`) | 결제 확정과 같음 | 줄 밖에서 바로 한다. 돈이 이미 돌아가 여기서 멈추면 사람이 이어야 하기 때문이다 |

- 손님마다 줄에 함께 있을 수 있는 일은 세 건까지다(2026-12-26, `ROUND_WRITE_QUEUE_CUSTOMER_LIMIT`, 기다리는 것과 도는 것을 합침). 손님이 부르는 주문 만들기와 취소만 세고, 넘으면 기다리지 않고 아무것도 쓰지 않은 채 429와 "요청이 너무 많아요. 잠시 후 다시 시도해 주세요."로 답한다. 소비자 앱은 문구를 그대로 보여 주고 결제 시도 ID를 지키므로 다시 누르면 같은 시도로 이어진다. 시작한 취소의 마무리는 몫에 세지만 거절하지 않는다. 결제 확정, 결제 대기 주문 닫기, 회차 취소, 판매자·관리자의 취소는 세지 않는다.
- 이미 끝난 취소(`cancellation.status: COMPLETED`이고 환불되지 않은 본 결제가 없음)를 손님이 다시 부르면 줄을 서지 않고 같은 200을 준다. 그 취소로 알리기로 한 환불 안내는 발송 기록이 아예 없을 때만 다시 맡긴다(notifications.md §4).
- 15초를 기다리다 503으로 거절한 일이 있으면 운영자 텔레그램에 "주문 처리 밀림"을 서버마다 30분에 한 번 보낸다(보낸 시각을 서버 메모리에만 두므로 서버가 여러 대면 그 수만큼 올 수 있다). 아직 기다리는 요청 수와 주문 목록·운영 확인 링크만 싣는다.
- 줄을 서지 않는 것: 배송 보류 수(`heldOrderCount`)만 바꾸는 보류·재개·미배송 종결(주문을 받지 않는 배송 단계다), 회차 상태 변경·취소 진행 기록·수정(수량을 바꾸지 않고 판매자가 드물게 한다), 회차 문서를 쓰지 않는 환불 소유 기록과 재배송비.
- 직접 증거: `apps/api/src/payments/round-write-line.spec.ts`(주문·확정·취소·정리가 겹쳐도 다시 시도하지 않음, 확정이 먼저, 503을 이어받는 곳, 환불 뒤 마무리), `apps/api/src/orders/round-order-burst.spec.ts`(트랜잭션 왕복 세 번, 사전 확인이 끝난 순서대로 자리만큼 성공, 같은 시도가 겹칠 때 기존 주문 반환, 마감 뒤 요청은 트랜잭션 없음, 서버 두 대 한도, 한 손님이 60건을 한꺼번에 보낼 때 다른 손님의 주문, 429 뒤 같은 시도 다시 하기, 끝난 취소의 재호출), `round-write-queue.service.spec.ts`(순서·앞줄·실패·멈춘 건·기다림 상한·줄 안에서 다시 서기·손님마다의 몫·운영 알림).

회차 주문 뒤 배송지·연락처 변경(2026-12-05, 소비자 감사 빠진 기능 6순위):

- `PATCH /stores/:storeId/orders/:orderId/delivery-info`(200). 본문은 `deliveryAddress`(`address`·`addressDetail`·`zipCode`, 주문 생성 `DeliveryAddressDto`와 같은 길이 상한·필수)·`deliveryPhone`(주문 생성과 같은 형식, 서비스가 휴대폰 번호만 받아 `010-1234-5678` 꼴로 맞춤)·`requestNote`(선택, 200자, 보내지 않으면 그대로·빈 값이면 지움)다.
- 트랜잭션 안에서 주문과 회차를 다시 읽는다. 다른 가게·없는 주문·회차 주문이 아니면 404, 주문자가 아니면 403이다. 주문이 `ACCEPTED`(결제 완료, 판매자 준비 전)이고 취소가 진행 중이 아니며, 회차가 같은 가게·회차 취소 전·`orderCloseAt` 전이고 자동 상태 계산 결과가 `OPEN` 또는 한도 마감(`CLOSED`·`CAPACITY`)일 때만 바꾼다. 그 밖(판매자 준비 시작, 마감 시각 경과, 판매자 직접 마감 `MANUAL`, 회차 완료·취소)은 409 `code: DELIVERY_INFO_CHANGE_CLOSED`이고 아무것도 쓰지 않는다. 주소는 결제 예약과 같은 회차 배송 지역 확인(`assertRoundDeliveryCity`)을 거쳐 밖이면 400이다.
- 주문의 `deliveryAddress`·합친 `address`·`deliveryPhone`·`requestNote`와 `deliveryInfoChangedAt`·`updatedAt`을 바꾼다. 선물 주문은 `gift.recipientPhone`도 같은 번호로 바꾼다. 변경 기록은 마지막 변경 시각만 남기고 이전 주소·연락처 사본은 남기지 않는다. 같은 값을 다시 보내면 쓰지 않는다.
- 회차 한도는 주문마다 배송지 1건으로 세고 결제 예약은 결제 때 소비됐으므로, 주소를 바꿔도 한도·예약은 바뀌지 않는다. 판매자·기사 화면과 알림은 주문 문서를 그때 읽으므로 바뀐 값을 그대로 쓴다.
- 응답은 `{ orderId, deliveryAddress, deliveryPhone, requestNote }`(저장된 값)다. 소비자 주문 조회(`GET /orders/:orderId`, 주문자)는 지금 바꿀 수 있는지를 `canChangeDeliveryInfo`로 함께 준다(같은 판정, 회차를 읽지 못하면 false). 소비자 주문 상세는 이 값이 true일 때만 "배송지 변경"을 보인다(`RoundOrderDeliveryInfoService`, `apps/consumer/src/lib/order-delivery-info.ts`).
- 직접 증거: `apps/api/src/orders/round-order-delivery-info.spec.ts`(허용 변경, 403·404·주문 상태·회차 마감 6경우·회차 없음·지역 밖·휴대폰 아님 거절과 무변경, 같은 값 재요청 무변경, 본문 검증 400, 조회 `canChangeDeliveryInfo`).

배송 요청사항 90일 정리(2026-12-24 사용자 결정 Q71):

- 매일 03:00(KST) 정기 파기(`RetentionService.runScheduledPurge` → `clearExpiredRequestNotes`)가 끝난 지 90일이 지난 주문의 `requestNote`만 `null`로 바꾼다. `updatedAt`을 포함한 다른 칸은 바꾸지 않는다. 화면은 요청사항이 없는 주문과 똑같이 보인다.
- 끝난 시각: `DELIVERED`·`REVIEWED`는 `deliveredAt`, `CANCELLED`는 `cancellation.completedAt`(배송 후 환불이면 환불 완료 시각), `CLOSED_UNDELIVERED`는 `customerFaultClosure.closedAt`이다. 그 칸이 없는 주문(`PICKED_UP`, 결제 전 시간 초과 취소, 칸이 생기기 전 주문)은 `updatedAt`을 쓴다. 끝난 상태로 바꾸는 쓰기가 모두 `updatedAt`을 바꾸므로 끝난 시각보다 이르지 않다. 값이 있는데 시각으로 읽을 수 없으면 지우지 않고 센다.
- 지우지 않는 주문: 그 밖의 상태, 취소가 `COMPLETED`가 아닌 주문, 배송 후 환불이나 확정 환불(`finalizationRefund`)이 끝나지 않은 주문, 본 결제나 재배송비에 `refundClaim`이 남은 주문, 취소됐는데 환불되지 않은 결제·재배송비가 있는 주문, 연결된 보관 기록(`deliveryPhotoRecords`·`legalOrderRecords`·`legalDisputeRecords`)에 `disputeStatus=OPEN`이나 `legalHold=true`가 있는 주문.
- 요청사항이 남은 주문만 단일 필드 조건(`requestNote > ''`)으로 읽고, 대상 주문은 트랜잭션 안에서 위 조건을 모두 다시 읽어 확인한 뒤 지운다. 처리 위치를 저장하지 않으므로 하루 쉬거나 실패하거나 보류가 풀려도 다음 실행이 지운다. 하루 읽기 수는 요청사항이 남은 주문 수(대략 최근 90일 주문 가운데 요청사항을 적은 수)와 그날 확인할 주문마다 7~9건(주문·결제·재배송비·보관 기록 3종, 취소 주문은 미환불 확인 2건 추가. 빈 조회도 1건으로 센다)이다.
- 로그 `[RetentionScheduler]`의 `requestNotes`에 건수만 남긴다(`scannedCount`·`clearedCount`·`blockedCount`·`unreadableCount`·`failedCount`). 주문 식별자와 내용은 남기지 않는다.
- 직접 증거: `apps/api/src/retention/request-note-retention.spec.ts`, `apps/api/test/post-delivery-refund.e2e-spec.ts`(실제 배송 후 환불 뒤 89일·91일).

## 6. 주요 API

```text
GET   /orders
GET   /orders/:orderId
POST  /stores/:storeId/orders/validate-cart
POST  /stores/:storeId/orders
GET   /stores/:storeId/orders
POST  /stores/:storeId/orders/search
POST  /stores/:storeId/orders/phone-search
GET   /stores/:storeId/orders/summary
GET   /stores/:storeId/orders/package-labels?roundId=
GET   /stores/:storeId/orders/tag-texts?roundId=
GET   /stores/:storeId/orders/packing-list?roundId=
GET   /stores/:storeId/orders/:orderId
PATCH /stores/:storeId/orders/:orderId/status
PATCH /stores/:storeId/orders/:orderId/cancel
PATCH /stores/:storeId/orders/:orderId/delivery-hold
POST  /stores/:storeId/orders/:orderId/payment-resume
PATCH /stores/:storeId/orders/:orderId/delivery-info
POST  /stores/:storeId/orders/:orderId/redelivery-fee
PATCH /stores/:storeId/orders/:orderId/redelivery-fee
POST  /stores/:storeId/orders/:orderId/redelivery-fee/waive
POST  /stores/:storeId/orders/:orderId/redelivery-fee/request
PATCH /stores/:storeId/orders/:orderId/delivery-photo
PATCH /stores/:storeId/orders/:orderId/review
PATCH /stores/:storeId/orders/:orderId/pickup-confirm
PATCH /stores/:storeId/orders/:orderId/hub-confirm
```

매장 주문 목록은 주문이 쌓여도 한 번에 받는 양이 늘지 않게 범위를 좁혀 받는다(판매자·관리자).

- `?scope=active`: 진행 중 주문(처리 필요·대기·배송 중) 전부, 최신순 배열.
- `?roundId=`: 그 회차의 주문 전부, 배열.
- `?scope=archive&limit=&cursor=`: 끝난 주문(완료·취소)을 최신순 `limit`건씩(기본 50, 최대 100) `{ orders, hasMore, nextCursor }`로 준다. `cursor`는 앞 응답의 `nextCursor`이며 같은 매장 주문만 받는다.
- `scope`·`roundId`는 다른 조건(`status`·`saleType`·`userId`)이나 서로와 함께 쓸 수 없고, `limit`·`cursor`는 `scope=archive`에서만 받는다(400).
- 범위 없이 부르면 기존처럼 모든 기간의 주문 배열이다(이전 화면 호환).
- `POST /stores/:storeId/orders/search`(판매자·관리자, 200): 본문 `{ query }`(공백을 뺀 2자 이상, 50자 이하)로 전화번호나 배송 주소가 맞는 그 가게의 주문을 찾아 목록과 같은 칸의 배열로 준다. 전화번호와 주소는 서버에서만 견주고 응답·URL·접속 로그에 싣지 않는다.
  - 전화는 숫자·하이픈·공백·괄호·`+`·`.`만 있고 숫자가 4~20자리일 때, 판매자에게 보이는 연락처의 숫자와 견준다.
  - 주소는 기본 주소와 상세 주소를 이은 글자를 띄어쓰기와 대소문자를 무시하고 견준다. 숫자로 시작하면 다른 숫자의 중간부터는 맞지 않는다("302호"는 "1302호"를 찾지 않는다). 쉼표는 띄어쓰기로 본다. 동·호수는 "101동 302호"·"101-302"·"101 302" 가운데 어떻게 적어도 서로 찾고, 맨 앞의 시·도 이름은 "경기"처럼 줄여 써도 된다.
  - `phone-search`(본문 `{ phone }`)는 이미 배포된 판매자 앱이 쓰는 전화 전용 검색이다.
- `GET /stores/:storeId/orders/summary`: 끝난 주문 상태별 건수 `{ archivedStatusCounts: { DELIVERED, PICKED_UP, REVIEWED, CANCELLED } }`. 목록 없이 Firestore 집계(count)로 센다.
- `GET /stores/:storeId/orders/package-labels?roundId=`(판매자·관리자): 회차 포장 라벨 일괄 출력용 행 배열(`RoundPackageLabelRow`, 주문번호 순). 포장 라벨 문구(`packageLabel`)가 있고 `PENDING`·`CANCELLED`·`CLOSED_UNDELIVERED`·취소 진행 중이 아닌 주문만 담고, 칸은 주문 id·주문번호·주문자 이름·선물 받는 분 이름·라벨 문구·상품(이름·수량·고른 옵션 이름)뿐이다(주소·전화 없음). `roundId`가 없거나 `[A-Za-z0-9_-]{1,128}`이 아니면 400. 판매자 회차 상세(판매 중·마감)의 "포장 라벨 CSV 내려받기"가 쓴다.
- `GET /stores/:storeId/orders/tag-texts?roundId=`(판매자·관리자): 회차 문구 택 행 배열(`RoundTagTextRow`). 택은 화분마다 하나라 화분 하나가 한 행이고, 주문번호 → 주문 안의 상품 → 화분 순이다. 권한·`roundId` 검사·빼는 주문(결제 전·취소·미배송 종결·취소 진행 중)은 `package-labels`와 같다. 칸은 주문 id·주문번호·상품 이름·화분 번호(`potNumber`, 1부터)·그 주문의 화분 수(`potCount`)·큰 줄·작은 줄뿐이다(이름·주소·전화 없음). 화분 번호는 주문의 화분 전체를 상품 순서대로 센 것이고 택이 없는 화분도 하나를 차지한다. 포장 목록으로 찍는 받는 집 라벨의 번호(`2/3`)와 같아 택과 라벨을 맞춰 볼 수 있다. 판매자 회차 상세(판매 중·마감)의 "택 문구 CSV 내려받기"가 쓴다.
- `GET /stores/:storeId/orders/packing-list?roundId=`(판매자·관리자): 회차 포장 목록 행 배열(`RoundPackingRow`, 주문번호 오름차순, 없으면 id). 권한·`roundId` 검사·제외 상태(`PENDING`·`CANCELLED`·`CLOSED_UNDELIVERED`)는 `package-labels`와 같은 코드를 쓴다. 판매자 앱의 포장 목록과 "라벨 인쇄"가 쓴다.
  - 라벨 문구가 없는 주문과 이미 배송 중이거나 끝난 주문도 준다(화면이 `status`로 가른다). 취소·환불이 진행 중인 주문은 이미 포장했을 수 있어 빼지 않고 `cancelling: true`로 준다. 배송 후 환불도 같은 진행 상태를 쓰므로 환불이 끝나기 전의 도착한 주문도 `true`다.
  - 판매자가 이미 주문 상세에서 하나씩 보는 값(주문자 이름·선물 받는 분 이름·기본 주소·동·호수·라벨 문구·요청사항·상품·옵션)만 모은다. 새로 공개하는 값은 없다.
  - 문구 택을 고른 상품에는 `items[].tagTexts`(화분 순서)를 싣는다. 택이 없으면 칸이 없다(2027-01-01).
  - 전화번호는 싣지 않는다. 포장에는 쓰지 않는데 한 번에 회차 전체 손님의 연락처가 나가기 때문이다. 필요하면 그 주문의 상세(`GET /stores/:storeId/orders/:orderId`)에서 읽는다. 사용자 id·결제 식별자도 싣지 않는다.
  - `addressLabel`은 `deliveryAddress.addressDetail`(비면 `address`, 둘 다 없으면 null)이다. 선물도 실제 배송지는 주문의 `deliveryAddress`이고 `gift`에는 주소가 없다.
  - `address`는 `deliveryAddress.address`(비면 null)다(2026-12-27). 응답 순서는 주문번호순 그대로이고, 판매자 앱의 "주소순"이 이 칸과 `addressLabel`로 기사 앱의 배송 순서와 같게 늘어놓는다.
  - `createdAt`은 ISO 문자열이고 읽을 수 없는 값이면 null이다.
- 모두 기존 `(storeId, status, createdAt DESC)`·`(storeId, status)` 색인과 단일 필드 색인으로 읽는다.

## 7. 권한 검증 상태

### API 조회 권한 — `VERIFIED`

- consumer: 자기 주문만
- seller: 실제 store owner만 해당 store
- driver: 배정된 활성 주문과 배정 전 `PREPARING` direct/hub discovery 주문을 API projection으로 조회. 배정 전 주문은 아래 "배정 전 driver projection"의 필드만 받는다
- admin: 운영 범위

### 주문 read 경계 — seller current / driver SEC-02 소비

- seller 목록·상세는 JWT와 역할을 확인하는 API를 사용하고, 서버에서 store owner를 확인한 뒤
  list/detail projection만 반환한다. consumer·driver·다른 store의 seller는 거부한다.
- seller frontend의 주문 raw Firestore `onSnapshot` 경로는 현재 사용하지 않는다. `userId`,
  `driverId`, reservation·payment 내부 필드, marketing metadata 등은 seller projection에 넣지
  않는다.
- 손님이 온 곳은 seller 상세에만 `acquisitionSource` 값 하나로 싣는다(2026-12-25). 유입 기록(`acquisition`)의
  캠페인·도착 주소·시각은 싣지 않고, 기록이 없거나 정해지지 않은 값이면 칸을 만들지 않는다. 목록과 손님·기사
  응답은 바뀌지 않는다.
- 손님 응답(`GET /orders`, 손님의 `GET /orders/:orderId`)도 보여 줄 칸 목록만 싣는다(2026-12-25). 목록은
  `apps/api/src/orders/consumer-order-read-model.ts`가 소유하고, 주문 문서에 새 칸이 생겨도 저절로 실리지 않는다.
  손님 앱이 새 칸을 읽으려면 먼저 이 목록에 더하고 API를 앱보다 먼저 배포한다. 취소 기록은 `cancellation.status`만,
  배송 후 환불 기록은 `reasonCode`·`amount`·`requestedAt`·`completedAt`만 싣는다. 내부 메모와 처리자는 싣지 않는다.
  시간이 지나 닫힌 뒤 늦게 확인된 결제를 환불한 주문(`cancelReason: timeout`, `latePaymentRefundedAt` 있음)은 손님
  응답의 `cancelReason`만 "결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요"로 바꿔 싣는다. 저장된
  값과 판매자·관리자 응답은 `timeout` 그대로다. 직접 증거: `consumer-order-read-model.spec.ts`.
- seller 상세는 배송이 끝난 시각 `deliveredAt`과 도착 사진의 15분 signed URL `deliveryPhotoUrl`을 싣는다(2026-12-27).
  사진 칸은 손님·관리자 상세와 같은 조건(`DELIVERED`·`REVIEWED`, 첫 연결 사진)으로만 만들고, 읽기 권한은 저장소
  서비스가 가게 주인인지 다시 확인한다. 사진은 있는데 주소를 만들지 못하면 상세 조회를 실패시키지 않고
  `deliveryPhotoUrl: null`로 준다(판매자 앱은 "사진 다시 불러오기"를 보인다). 사진이 없으면 칸이 없다.
  배송 완료 뒤 사진 보관 기간(`DELIVERY_PHOTO_RETENTION_DAYS`, 90일)이 지났으면 사진 칸과 함께
  `deliveryPhotoRetentionEnded: true`를 싣는다. 판매자 앱은 사진을 읽지 못했을 때 이 칸이 있으면 다시 불러오기 대신
  보관 기간이 지났다고 알린다. 목록에는 두 칸
  모두 없고 사진 ID는 어디에도 싣지 않는다. 직접 증거: `orders-query.service.spec.ts`.
- 택 문구(`orderItems[].tagTexts`)에는 사람 이름이 들어갈 수 있다(2027-01-01). 손님 본인의 상세·목록, 판매자·관리자의
  주문 상세, 포장 목록, 문구 택 목록에만 싣고, 매장 주문 목록·관리자 목록·기사 응답·알림톡·운영 텔레그램에는 싣지
  않는다. 저장된 모양이 다르면 칸을 만들지 않는다(`readTagTexts`). 직접 증거: `tag-text-exposure.spec.ts`.
- 취소·환불이 끝나지 않은 주문은 seller 목록·상세에 `cancellationProgress`(`in_progress` 처리 중 / `stopped` 멈춤)
  하나로 싣는다(2026-12-25). 멈춤은 어드민 "처리할 일"과 같은 `isStoppedCancellation`으로 판정한다. 내부 상태 이름·
  오류 문구·요청자는 싣지 않고, 취소가 없거나 끝났으면 칸을 만들지 않는다. 판매자 앱은 이 칸이 있으면 주문 상태
  대신 "취소 처리 중"·"취소가 멈췄어요"를 보이고 준비 시작·택배 발송·보류·재배송 준비와 준비 물량에서 뺀다.
  멈춘 취소만 취소를 다시 누를 수 있다.
- driver는 기존 CLOSED `SEC-02` API 경계와 배송 업무 projection을 사용한다. 이 문서는 driver
  authorization을 재설계하지 않는다.
- Firestore Rules는 #402부터 `orders` 원문 직접 읽기·쓰기를 판매자·관리자·기사를 포함한 모든
  클라이언트에 거부하며(`tests/firestore/firestore-rules.test.mjs`), 주문 조회는 API 응답 투영만
  사용한다. 법률 문구가 원문 전체 접근을 정당화하지 않는다.

### 배정 전 driver projection — `IMPLEMENTED` (2026-12-02 사용자 결정)

2026-11-28 보안 점검(AUTHZ-6)의 추천 Q6를 사용자가 승인했다: "배정 전에는 동 단위 주소만 보이게 바꾼다."
`GET /driver/orders`·`GET /driver/orders/:orderId`에서 요청 기사에게 배정되지 않은 주문(`assignedToMe: false`,
곧 미배정 `PREPARING` discovery 주문)은 다음 필드만 받는다. 배정 판정은 연락처·요청사항과 같은
`order.driverId === 요청 기사`이고, 필드는 `apps/api/src/orders/driver-order-read-model.ts`
(`projectCustomerLocation`)만 정한다.

| 필드 | 배정 전 | 본인 배정 |
|---|---|---|
| `buyerName` | 싣지 않음 | 그대로 |
| `address` | 동 단위 지역(아래). 만들 수 없으면 싣지 않음 | 전체 주소(기본 주소 + 상세 주소) |
| `deliveryAddress` | 싣지 않음 | `{ address }`(기본 주소) |
| `lat`·`lng` | 소수 둘째 자리로 반올림(약 1.1km × 0.9km 칸), 값이 없으면 싣지 않음 | 그대로 |
| `requestNote`·`buyerPhone`·`sellerPhone` | 싣지 않음(기존) | 단계별 기존 규칙 |
| 상품·수량·수거 장소·배송일·`storeId`·재배송비 결제 상태 | 그대로 | 그대로 |

- 동 단위 지역: 주문에는 구조화된 행정구역(시도·시군구·법정동) 칸이 없고, 배송지는 다음 우편번호 서비스의 기본 주소
  (도로명 주소에는 동이 없다)나 직접 입력한 문자열 하나다. 그래서 기본 주소(`deliveryAddress.address`, 없으면 이전
  주문의 `address`) 앞에서부터 시도 → 시군구(최대 2개) → 읍·면·동 또는 법정동 "N가"(최대 1개) 낱말만 받고, 처음
  나오는 행정구역이 아닌 낱말(도로명·번지·건물·리)에서 멈춘다. 숫자가 든 낱말("101동")은 받지 않고, 시도·시군구로
  시작하지 않으면 지역을 싣지 않는다. 그래서 도로명 주소는 "경기 이천시"처럼 시군구까지, 지번 주소는
  "경기 이천시 증포동"처럼 동까지 보인다. 상세 주소(`addressDetail`)는 읽지 않는다.
- 본인 배정 주문, 관리자·판매자 projection, driver의 `GET /orders/:orderId`(본인 배정 주문만 허용)는 바뀌지 않는다.
- 기사 앱은 배정 전 주문의 받는 분 자리에 "상세 주소·받는 분은 배정 후 공개"를 쓴다(`apps/driver/src/lib/address-parts.ts`).
- 회귀: `apps/api/src/driver/driver.service.spec.ts` "DriverService 배정 전 주문의 손님 정보".

### 상태 변경 authorization — `IMPLEMENTED / PROVEN`

seller ownership, driver assignment, consumer ownership guard가 구현돼 있고, 타-store seller·비담당 driver·first-claim 외 미배정 driver action과 거부 side-effect 0가 `apps/api/src/orders/order-mutation-authorization.spec.ts`의 직접 회귀로 고정됐다. admin privileged mutation authorization과 settlement 지급 상태 전이는 `docs/specs/api/admin.md`가 별도로 소유한다.

추적: `ORDER-MUTATION-AUTHORIZATION-COVERAGE` — 직접 회귀 완료.

## 8. 회차 주문 취소

회차 취소는 단순 `CANCELLED` write가 아니다.

- cancellation claim/retry state
- 본 결제 환불
- paid 재배송비/추가 charge 환불. 어느 취소 상태에서 다시 시작하든 완료 transaction이 `PAID`로 남은 본 결제·재배송비가 없음을 확인한 뒤에만 `COMPLETED`로 바꾸고, 남아 있으면 환불부터 이어 간다. 환불이 실패했거나 다른 시도가 처리 중이면 완료하지 않는다. 이미 `CANCELLED`인 주문에는 환불 실패 표시를 남기지 않는다. 남은 재배송비와, 취소가 끝났거나 표시가 없는 주문의 본 결제는 10분 작업이 이어받는다(payments.md §8). 취소가 끝나지 않은 `CANCELLED` 주문의 본 결제는 10분 작업이 환불하지 않으므로, 환불하기 전에 `REFUNDING`으로 바꿔 멈추면 멈춘 취소 알림이 찾게 한다(원래 사유 유지). 정산 취소 실패만 `LOCAL_FAILED`로 남긴다(`round-cancellation-redelivery-charge.spec.ts`, `round-cancellation-late-payment.spec.ts`)
- 취소 시작과 마무리는 회차 쓰기 줄에 선다(§5). 취소 시작이 503이면 아직 환불하지 않았으므로 다시 누르면 된다
- 같은 주문의 요청이 겹칠 때(회차 취소·관리자 환불·손님 취소): 취소 표시는 요청이 본 결과가 아니라 기록하는 transaction에서 다시 읽은 남은 환불로 정한다. 환불이 모두 끝났으면 늦은 실패가 `REFUND_FAILED`로 되돌리지 않고, 완료 transaction은 진행 중인 취소면 어느 표시에서든 남은 환불이 없을 때 완료한다. 진 요청은 409를 받는다. 실제로 남은 환불의 실패는 `REFUND_FAILED`, 환불 뒤 마무리 실패는 `LOCAL_FAILED`로 남아 다시 누를 수 있다(`round-cancellation-overlap.spec.ts`)
- 손님 안내는 취소를 끝낼 때의 결제 문서로 정한다. 본 결제가 환불됐으면 주문마다 한 번 보내고, 결제하지 않은 주문이면 보내지 않는다(notifications.md §4, `cancel-refund-notice.spec.ts`)
- reservation·round/item capacity 반환
- held counter 정합화
- 주문 취소
- settlement 취소

admin force-refund 우회는 `ADMIN-FORCE-REFUND-CONSISTENCY`를 따른다.

### 8D. 배송 후 환불 — `IMPLEMENTED`

배송 완료로 표시된 회차 주문(`schemaVersion 2` + `roundId`, 상태 `DELIVERED`·`PICKED_UP`·`REVIEWED`)의 전액 환불. 결정 배경: `docs/specs/post-delivery-refund-plan.md`.

```text
GET  /stores/:storeId/orders/:orderId/post-delivery-refund   # 판매자 환불 가능 여부·마감·금액
POST /stores/:storeId/orders/:orderId/post-delivery-refund   # 판매자 환불 { reasonCode, memo }
POST /admin/orders/:orderId/post-delivery-refund             # 관리자 환불(admin.md §5)
```

- 판매자(매장 소유자, 겸직 관리자 포함): 정산 `settledAt`부터 7일 미만이고 정산이 `paid`가 아닐 때만. 정산이 없거나 판단할 수 없으면 거부(fail closed). 관리자 경로는 기간·정산 조건이 없다.
- 본문: `reasonCode`(`QUALITY_DAMAGED`·`BROKEN`·`WRONG_DELIVERY`·`OTHER`, shared SSOT)와 한 줄 `memo`(1~200자, 제어문자 금지) 필수.
- 순서: ① 한 transaction에서 상태·기간·정산·결제(`PAID`)를 확인하고 `postDeliveryRefund` 시작 기록과 `cancellation: REFUNDING`을 쓴다 → ② 본 결제 환불(`verifyProviderFirst`, payments.md §9, 결제가 아직 `PAID`일 때만)과 paid 재배송비 환불(매 시도마다 따로 확인. 끝난 뒤에도 `PAID`로 남은 재배송비가 있으면(다른 시도가 처리 중이거나 결과 불확실) 409·`REFUND_FAILED`로 멈추고 ③ 이후로 가지 않는다) → ③ 같은 transaction에서 `PAID`로 남은 본 결제·재배송비가 없음을 다시 확인하고(남아 있으면 409·`LOCAL_FAILED`, 같은 요청으로 이어 감) 주문 `CANCELLED`·`cancellation: COMPLETED`·`postDeliveryRefund.completedAt` → ④ `cancelSettlement`(지급 완료면 `paid` 유지 + 회수 필요·관리자만 닫는 운영 기록, settlements.md §7. 응답에 `recoveryRequired`·`recoveryAmount`를 싣는다) → ⑤ `ORDER_CANCELLED` 알림(사유 코드별 서버 고정 문구, 판매자 메모는 보내지 않음, 주문당 멱등 키).
- 배송이 끝난 주문이라 reservation·round/item capacity·held counter는 되돌리지 않는다.
- `postDeliveryRefund`는 `cancellation`과 별도 칸이다(`cancellation`은 재시도 기록 때 통째로 다시 쓰인다). 시작 기록이 있으면 같은 요청 재시도가 기간·정산 조건을 다시 묻지 않고 처음 사유·처리자로 이어서 끝낸다. 환불 실패는 `REFUND_FAILED`, 로컬 확정 실패는 `LOCAL_FAILED`로 남는다. 판매자 `GET` 판정은 시작 기록이 있어도 끝나지 않았으면 `ALREADY_REFUNDED`로 보지 않는다: `REFUND_FAILED`·`LOCAL_FAILED`면 `RETRY_AVAILABLE`(`eligible: true`, 판매자 화면 "배송 후 환불 다시 시도"), `REFUNDING`이면 `CANCELLATION_IN_PROGRESS`, 완료(`completedAt` 또는 `CANCELLED`)면 `ALREADY_REFUNDED`(2026-10-24 수정).
- 이미 다른 경로로 취소된 주문, 다른 취소가 진행 중인 주문, 옛 일반 주문은 거부한다.
- 직접 증거: `apps/api/src/orders/post-delivery-refund.service.spec.ts`(3일차 성공·8일차·지급 완료·정산 없음·배송 전 거부, 중복 요청 환불 1회, 실패 뒤 재시도, 본 결제만 환불된 뒤 재배송비 재시도, 재배송비 미완료 시 완료·알림 없음, 판정 `RETRY_AVAILABLE`·`CANCELLATION_IN_PROGRESS`, 관리자 10일차), `apps/api/src/admin/admin-post-delivery-refund.service.spec.ts`.

### 8E. 고객 사유 종결(환불 없음) — `IMPLEMENTED`, 배포 전 법무 검토 필요

2026-11-13 사용자 결정. 회차 직배송 주문이 고객 책임 보류에서 손님의 수령 거부·재배송비 미결제로 끝날 때 판매자가 환불 없이 종결한다(신선 화훼 청약철회 제한은 구매 때 고지). 상품은 판매자가 처리한다.

```text
GET  /stores/:storeId/orders/:orderId/customer-fault-closure   # 종결 가능 여부 { eligible, reason, closureReasonCode, eligibleAt, paymentDeadlineDate, redeliveryFee, settlementMissing? }
POST /stores/:storeId/orders/:orderId/customer-fault-closure   # 종결 { memo }
```

- 역할: `seller`(스토어 `ownerId` 일치) 또는 `admin`. 다른 스토어 판매자는 403, 다른 스토어의 주문은 404.
- 본문: `memo`(1~200자, 제어문자 금지, 필수) — 판매자가 손님과 연락한 기록. 손님에게 보내거나 손님 주문 응답(`GET /orders/:id`, `GET /orders`)에 싣지 않는다(손님 응답의 `customerFaultClosure`는 `reasonCode`·`heldAt`·`redeliveryFee`·`closedAt`만).
- POST는 transaction 전에 현재 보류에 연결된 재배송비가 `PENDING`이거나 `FAILED`면(나이와 관계없이) PortOne에 직접 조회한다(`OrderChargePaymentService.checkPendingChargeBeforeClosure`, 손님 결제 확인과 같은 청구별 10초 하한). `PAID`면 웹훅과 같은 `finalizePaid`로 확정하고 409("재배송비가 결제된 주문은 종결할 수 없습니다"), 조회 실패·시간 초과·가상계좌 대기 등 확정할 수 없으면 409("재배송비 결제 상태를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요."), 결제 없음(404)·`READY`·`FAILED`·`CANCELLED`면 계속한다(청구를 `FAILED`로 닫지 않는다). GET은 PortOne을 부르지 않는다.
- 한 transaction에서 판정(`decideCustomerFaultClosure`, GET과 같은 규칙): 회차 주문(`schemaVersion 2` + `roundId`) → 직배송 → 취소 진행 중 아님 → `DELIVERY_HELD`(미해소 보류) 또는 `PREPARING` + 미해소 유료 재배송 → 보류 사유가 `WEATHER`·`PRODUCT_DAMAGED`가 아님 → `customerResponsible === true`와 양수 재배송비·유효한 `heldAt` → 현재 보류의 재배송비 청구(`orderCharges/{redeliveryChargeId}`): `PAID` 거절, 연결 손상·청구 없음·`MISMATCHED`·`REFUNDED`·알 수 없는 값 거절(운영 확인) → 결제 기한(`RECEIPT_REFUSED`는 바로, 그 밖에는 `eligibleAt` = 보류일 서울 날짜 + 4일 00:00 KST, 결제는 보류일 + 3일 끝까지 가능) → `PENDING`·`FAILED`(실패해도 다시 결제할 수 있어 같게 본다)는 손님이 마지막으로 결제하려 한 때(생성과 `paymentRequestedAt` 가운데 늦은 쪽)부터 24시간 미만이면 거절("재배송비 결제가 진행 중"), 24시간 이상·청구 없음은 허용. 구조 조건 실패는 403, 상태·시간·결제 조건 실패는 409. 같은 transaction에서 회차가 `CANCELLED`이거나 회차 취소가 시작됐으면(`cancellation.status` `CANCELLING`·`LOCAL_FAILED`) 409("회차 취소가 진행 중이라 종결할 수 없어요.") — 회차 취소가 그 주문을 환불한다.
- 쓰기: `status: CLOSED_UNDELIVERED`, `deliveryHold.resolvedAt`, `customerFaultClosure { reasonCode: RECEIPT_REFUSED|REDELIVERY_FEE_UNPAID, heldAt, redeliveryFee, actorRole, actorId, memo, closedAt }`, `adjustHeldOrderCountInTransaction(-1)` 정확히 한 번. 환불·reservation·round/item capacity 반환 없음.
- 커밋 뒤 `settlements.createSettlement(order, 'CLOSED_UNDELIVERED')`(이미 있으면 그대로). 지급 보류 대상이 아니다(취소·취소 진행이 아니므로). 같은 요청 재시도(이미 `CLOSED_UNDELIVERED`)는 집계·주문을 건드리지 않고 정산만 맞춘다(`alreadyClosed: true`). 정산 생성이 실패하면 GET이 `reason: ALREADY_CLOSED`와 함께 `settlementMissing: true`(정산 문서 없음)를 주고, 판매자 주문 상세가 "정산 다시 맞추기" 버튼으로 같은 POST를 다시 보낸다.
- 종결 뒤 PortOne이 확정한 재배송비 결제는 `order-charge-payment`의 "필요 없어진 결제"(`unneeded_charge_refund`)로 기록하고 자동 환불한다. 새 재배송비 결제 생성은 보류가 해소돼 409.
- 손님 알림톡은 보내지 않는다. `ORDER_CANCELLED`는 환불을 안내해 맞지 않고, 새 템플릿은 외부(카카오·ALIGO) 승인이 필요하다. 손님은 주문 상세 화면에서 안내를 본다.
- 회차 완료는 이 상태를 끝난 주문으로 보고, 회차 취소는 이 주문을 건너뛴다(`isRoundOrderCancellationPending`). 판매자 끝난 주문 목록·건수(`scope=archive`, `summary.archivedStatusCounts.CLOSED_UNDELIVERED`)에 포함된다. 기사 목록·오늘 완료 수에는 들어가지 않는다.
- 직접 증거: `apps/api/src/orders/customer-fault-closure.service.spec.ts`(판정표·경계 23:59/00:00 KST·집계 1회·재시도 정산만·환불 의존 없음·종결 전 PortOne 확인·회차 취소 경합·정산 없음 표시·정산 `completedStatus`·늦은 결제 자동 환불·지급 보류 아님·회차 완료/취소·손님 응답 메모 제외), `apps/api/src/orders/customer-fault-closure-status-guard.spec.ts`(일반 PATCH 차단).

### 8A. Legacy consumer cancel (RECRUITING group) — `IMPLEMENTATION COMPLETE`

- 대상: legacy `RECRUITING` group 주문의 `PATCH .../cancel` (`OrdersLifecycleService.cancelOrder`).
- `schemaVersion: 2 + roundId`는 기존 `RoundOrderLifecycleService.cancelByConsumer`로 위임하고 본 계약을 타지 않는다.
- provider refund 전에 `orders/{orderId}.cancellation = { status: REFUNDING, refundClaim: { token, expiresAt } }` durable ownership을 transaction으로 획득한다. fresh `RECRUITING`이 아니면 refund side effect `0`으로 `403`이다.
- 활성 `REFUNDING` claim과 충돌하는 동시 취소는 `409`이며 refund/quantity/settlement/notification을 실행하지 않는다.
- refund 실패는 `REFUND_FAILED`로 남고 거짓 `CANCELLED`를 만들지 않으며 retry 가능하다.
- refund 성공 뒤 local 실패는 `LOCAL_FAILED`로 남고 retry는 PortOne 의미적 중복 없이 `CANCELLED`로 수렴한다 (`PaymentRefundService` claim이 PortOne `1회`를 보장).
- local cancellation(`CANCELLED` + `COMPLETED` + `groupProductConfig.currentQuantity` decrement)은 token 검증 transaction에서 정확히 한 번만 수행한다.
- `settlement.cancelSettlement`는 owner만 호출하며 idempotent하고, `GROUP_CANCELLED_SELF`는 owner만 `consumer-cancel:{orderId}` stable dedupe key로 `1회` 전송한다.
- sequential duplicate(`CANCELLED+COMPLETED` 뒤 재요청)는 `403`을 유지하고 refund/quantity/notification을 반복하지 않는다.
- group scheduler(`confirmGroupBuy`/`cancelGroupBuyLack`)는 active cancellation ownership을 transaction fresh 재확인으로 존중하고 broadcast에서 제외한다.
- 증거: `apps/api/src/orders/orders-lifecycle.service.ts`, `apps/api/src/notifications/notifications.service.ts`, `apps/api/src/orders/legacy-consumer-cancel-convergence.spec.ts`(`8 tests`).

### 8A-2. Legacy seller cancel — 환불 전 claim

- 대상: legacy 주문(`schemaVersion: 2 + roundId` 아님)의 `PATCH .../status`(`status = CANCELLED`) 중 환불 대상 상태(`ACCEPTED|RECRUITING|CONFIRMED|PREPARING|DELIVERY_HELD`).
- provider refund 전에 fresh status가 진입 상태와 같은지 확인하고 `cancellation = { status: REFUNDING, refundClaim: { token, expiresAt } }`를 transaction으로 획득한다. 상태가 바뀌었거나 다른 활성 claim이 있으면 `409`이고 refund side effect는 `0`이다.
- claim이 `REFUNDING|LOCAL_PENDING|LOCAL_FAILED|REFUND_FAILED`인 동안 legacy 상태 전이(기사 배송 시작 등)는 `409`로 거절한다. 환불이 끝난 주문이 배송·정산으로 진행되지 않는다.
- refund 실패는 `REFUND_FAILED`, refund 뒤 local 실패는 `LOCAL_FAILED`로 남고 판매자 재요청은 claim을 다시 잡아 수렴한다. local 취소는 token 검증 transaction에서 `CANCELLED` + `cancellation.status = COMPLETED`로 닫는다.
- 증거: `apps/api/src/orders/legacy-seller-cancel-claim.spec.ts`, `apps/api/src/orders/group-confirmed-quantity-restoration.spec.ts`.

### 8B. Specialized pickup/review commands — `IMPLEMENTATION COMPLETE`

- 대상: `OrdersLifecycleService.reviewOrder`(`DELIVERED|PICKED_UP → REVIEWED`),
  `confirmPickup`(`HUB_ARRIVED → PICKED_UP`, consumer ownership + `pickupCode`),
  `hubConfirmPickup`(`HUB_ARRIVED → PICKED_UP`, seller store ownership + `pickupCode`).
- stale read는 fast `404`/`403` + entry-status capture에만 사용하고, mutation 권한은
  transaction 내부의 fresh snapshot으로 다시 검증한다
  (`storeId`, consumer `userId`/seller store `ownerId`, fresh status, fresh `pickupCode`).
- fresh expected-status compare-and-set로 stale overwrite를 차단한다.
  `confirmPickup`과 `hubConfirmPickup`은 같은 `HUB_ARRIVED → PICKED_UP` CAS를 공유하므로
  동시 경쟁에서도 `PICKED_UP` 전이는 정확히 한 번만 발생한다.
- sequential duplicate(entry도 이미 target)는 settlement를 idempotent하게 수렴시킨 뒤
  기존 `400 BadRequest` 계약을 유지한다. race loser(entry eligible + fresh 이동)는
  order write 없이 `409 Conflict`로 종료하며 settlement를 호출하지 않는다(generic §12 loser convention).
- transition commit 뒤 `createSettlement`가 실패하면 주문은 target에 남고 에러가 전파되며,
  후속 retry(sequential duplicate 경로)가 settlement를 보완한다.
- settlement는 기존 `SettlementsService.createSettlement`의 `settlements/{orderId}`
  transactional idempotency를 재사용한다. 이미 존재하면 최초 snapshot을 보존하므로
  `REVIEWED` retry가 `DELIVERED`/`PICKED_UP` 단계 snapshot을 다시 쓰지 않는다.
- 증거: `apps/api/src/orders/orders-lifecycle.service.ts`,
  `apps/api/src/orders/specialized-command-race-convergence.spec.ts`(`18 tests`).

### 8C. Generic consumer REVIEWED convergence — `IMPLEMENTATION COMPLETE`

- 대상: generic `PATCH /stores/:storeId/orders/:orderId/status`의 consumer `REVIEWED`
  (`DELIVERED|PICKED_UP → REVIEWED` + `REVIEWED` sequential retry)가 specialized
  `PATCH .../review`(`reviewOrder`)와 동일한 semantic transition/settlement invariant를 공유한다.
- single semantic owner: `OrdersLifecycleService.executeConsumerReviewedConvergence`가
  fresh transaction(`storeId` + consumer `userId` + fresh status 재검증) + `REVIEWED` winner
  mutation + `settlements/{orderId}` idempotent convergence를 소유하고, generic과
  specialized는 wrapper의 외부 오류 계약만 유지한다.
- sequential duplicate는 settlement를 먼저 수렴시킨 뒤 기존 계약을 보존한다:
  generic은 `403 Forbidden`, specialized는 `400 BadRequest`.
- concurrent duplicate/cross-path race(generic `updateStatus(REVIEWED)` vs `reviewOrder()`)는
  winner `1 x 200` + loser `409 Conflict`로 수렴하고 order 중복 mutation 없이
  settlement를 exactly-once/idempotent하게 수렴한다. loser는 settlement를 호출하지 않는다.
- transition commit 뒤 `createSettlement` 실패 시 주문은 `REVIEWED`에 남고 에러가 전파되며,
  후속 동일 경로 retry(sequential duplicate 경로)가 settlement를 보완한다.
- 이미 존재하는 settlement는 최초 snapshot을 보존하므로 `REVIEWED` 재시도가
  `DELIVERED`/`PICKED_UP` 단계 snapshot을 덮지 않는다.
- 증거: `apps/api/src/orders/orders-lifecycle.service.ts`,
  `apps/api/src/orders/generic-consumer-reviewed-convergence.spec.ts`(`9 tests`).

## 9. 배송 사진

회차 직배송 사진은 담당 기사가 서버 API로 비공개 Storage에 업로드하며 사진 연결 없이 직접배송 `DELIVERED` 완료를 허용하지 않는다. read URL은 주문 권한 검증 뒤 단기 signed URL로 발급한다.

업로드(`POST /stores/:storeId/orders/:orderId/delivery-photos`)는 multipart 본문(사진 최대 5MB)을 받기 전에 두 가드를 거친다.
- 역할 가드: `driver`만 통과한다.
- `DeliveryPhotoUploaderGuard`(`DeliveryPhotosService.assertCanUpload`): 다음 요청을 서비스와 같은 오류로 먼저 거절한다.
  - 형식이 틀린 ID: 400
  - 없는 주문·다른 매장 주문: 404
  - 담당 기사가 아닌 요청: 403 `담당 기사만 배송 사진을 처리할 수 있습니다.`
- 멱등 키는 본문에 있어 아직 모른다. 그래서 상태·보류·완료 뒤 재시도 판정과 최종 판정은 서비스가 다시 한다(2026-12-06, 후기 사진 #907과 같은 구조).
- 직접 증거: `delivery-photos.controller.spec.ts`의 본문 일부만 보낸 HTTP 시험, `delivery-photos.service.spec.ts`의 `assertCanUpload` 블록.

거점(legacy) 주문 사진은 기사 앱이 Firebase SDK로 `deliveryPhotos/<orderId>_<epochMs>.jpg`에 올리고 `getDownloadURL()` 결과(만료 없는 다운로드 토큰 URL)를 `deliveryPhotoUrl`로 저장한다. 조회 응답은 저장된 `deliveryPhotoUrl`을 어떤 경로(목록·상세)에도 그대로 싣지 않는다. 손님·판매자·관리자 상세에서 `DELIVERED`·`REVIEWED`이고 저장된 주소가 그 주문의 거점 사진 경로일 때만 그 경로의 15분 signed URL을 싣는다(2026-12-06, 야간 감사 RULES-2). 이미 내보낸 토큰 URL을 무효화하려면 객체의 다운로드 토큰 메타데이터를 지우는 운영 작업이 따로 필요하다.

## 10. 결제 연결

본 결제 finalization·timeout·늦은 결제·환불 정본은 `docs/specs/api/payments.md`다.

재배송비 charge 결제·환불 하위 계약과 paid-before-resume source guard를 기록한다. 동시성·전체
상태머신의 최종 release 판정은 별도 회귀에서 수행한다.

## 11. 검증 진입점

- `packages/shared/src/order.types.ts`
- `apps/api/src/orders/orders.helpers.ts`
- `apps/api/src/orders/orders.controller.ts`
- `apps/api/src/orders/orders-query.service.ts`
- `apps/api/src/orders/*lifecycle*`
- `apps/api/src/orders/order-charges.service.ts`
- `apps/api/src/payments/order-charge-payment.service.ts`
- `apps/consumer/src/app/mypage/orders/[id]/**`
- `apps/driver/src/app/board/[orderId]/**`
- 관련 unit/spec/E2E
- `firestore.rules`와 Rules tests
- 회차 변경 시 제품 spec·운영 runbook

권한·금전 불변식은 UI 동작만으로 `VERIFIED` 처리하지 않는다.

## 12. Status / Hold Duplicate Submission & Convergence Contract

> 결정 계약 게시: `DRIVER-COMMAND-IDEMPOTENCY-SERVER-CONTRACT-DECISION-01`
> 이 절은 idempotency 재설계나 server implementation이 아니라, 이미 COMPLETE된 위 결정 계약을
> 후속 `DRIVER-COMMAND-IDEMPOTENCY-SERVER-CONTRACT-IMPLEMENTATION-01`이 추측 없이 소비할 수 있도록
> remote-addressable canonical evidence로 게시한 것이다.
> `IMPLEMENTATION_STATUS = COMPLETE`이며 legacy plain branch의 transaction 재검증이
> `apps/api/src/orders/orders-lifecycle.service.ts`와
> `apps/api/src/orders/orders-duplicate-contract.spec.ts`(5 tests)로 검증된다.

### 12.1 SETTLED DECISION — 현재 계약에서 바꾸지 않는다

- `STATUS` / `DELIVERY_HOLD` command에는 현 단계에서 explicit idempotency key를 도입하지 않는다.
- 금지: `UpdateStatusDto` idempotencyKey 추가, `HoldDeliveryDto` idempotencyKey 추가,
  `Idempotency-Key` / `X-Idempotency` header 추가, command replay collection 추가,
  request log/idempotency collection 추가, replay response persistence 추가,
  TTL/retention infrastructure 추가.
- 현재 status/hold에는 durable command identity가 없다.
  `command identity = NONE`, `persistence authority = NONE`, `TTL / retention = NONE`.
- sequential duplicate(첫 command가 이미 commit된 뒤 같은 target status를 다시 보내는 경우)의
  canonical response는 `403 Forbidden`이다.
  `200 replay`는 도입하지 않으며(`DO NOT INTRODUCE`), no-op `200`도 도입하지 않는다.
  FSM self-loop가 없으므로 side effect 실행 전 거부되는 현재 의미를 유지한다.
  `403` 자체만으로 “내 이전 요청이 성공했다”고 판단하지 않는다.
- concurrent duplicate(동일 old state에서 같은 command가 동시 실행되는 경우)의
  canonical 수렴은 `winner = 200`, `loser = 409 Conflict`이다.
- FSM상 허용되지 않는 command는 `403`, transaction 중 다른 writer가 먼저 상태를 변경한
  race loser는 `409`이다. `403`/`409` 응답 체계를 변경하지 않는다.
- `ACK` 성공 또는 `ACK` 불확실 이후 authoritative reread가 실패해도
  자동 동일-command 재전송을 하지 않는다. canonical convergence는
  `NO_RESEND + AUTHORITATIVE_GET`이며, client는 동일 command를 재전송하는 대신
  authoritative GET으로 현재 상태를 확인한다.
  `GET` 성공 시 현재 authoritative state를 사용하고,
  `GET` 실패 시 상태 확인 경고 + 위험 command 제한 + 수동 재확인을 따른다.
- 판매자 앱(2026-12-25)은 상태 변경·보류·배송 후 환불·고객 사유 종결에서 연결 끊김·시간 초과(40초)·`5xx`를
  "결과 모름"으로 다룬다(`apps/seller/src/hooks/useOrderStatusUpdate.outcome.ts`, 어드민과 같은 구분). 같은 명령을
  다시 보내지 않고 주문을 다시 읽어 실제 상태를 보이며, 다시 읽지도 못하면 다시 확인할 때까지 명령 버튼을 막는다.
  처리 중에는 확인 창이 닫히지 않고, 실패 이유는 창을 닫아도 화면에 남는다.
- `delivery-hold`는 별도의 replay/idempotency 시스템을 만들지 않는다.
  held 상태에서 동일 hold 또는 다른 reason hold 재요청은 sequential `403`,
  동시 race loser는 `409`이다.
  새 hold는 이전 hold 해소 이후에만 생성 가능하며,
  새 `heldAt`이 새로운 hold/payment linkage epoch 역할을 한다.
- `POST redelivery-fee`의 기존 durable key/charge contract는 유지한다.
  Status/Hold command에 이를 복제하지 않는다.
- round-direct delivery-photo의 durable idempotency는 별도 기존 계약이며
  이번 status/hold 계약과 섞지 않는다.
  legacy-hub photo orphan cleanup 및 keyed server-upload 전환은
  이번 계약과 후속 S1 구현 범위 밖이다.

### 12.2 CURRENT IMPLEMENTATION — 현재 코드 사실

- 진입점: `PATCH /stores/:storeId/orders/:orderId/status` →
  `OrdersService.updateStatus` → `OrdersLifecycleService` / `RoundOrderLifecycleService`.
- thin alias는 독립 idempotency authority가 아니라 동일 lifecycle write contract를 소비한다.
  `PATCH .../delivery-hold`는 `status = DELIVERY_HELD`를 강제하여 동일 `updateStatus` chain으로 위임하고,
  legacy `PATCH .../delivery-photo` alias는 `status = DELIVERED + photoUrl`로
  동일 `updateStatus` chain을 소비한다.
  단 delivery-photo storage/upload 고유 idempotency 문제까지 status contract로 흡수하지 않는다.
- `UpdateStatusDto`와 `HoldDeliveryDto`에는 idempotency key field가 없으며,
  status/hold 경로에 `Idempotency-Key` header 처리도 없다. 현재 사실과 결정이 일치한다.
- 이미 transaction으로 보호되는 경로를 재작성 대상에서 제외한다.
  `schemaVersion: 2 + roundId` 경로는 `expectedStatus` transaction 보호가 존재하고,
  driver legacy status mutation 경로는 driver transaction + driver scope transaction 재확인이 존재하며,
  일부 seller `DELIVERING` / `CANCELLED` / held-delta transaction 경로에도 transaction 보호가 존재한다.
  남은 legacy plain branch도 `firestore.runTransaction` 안에서 order를 다시 읽고
  `storeId`와 `latest persisted status === entry expectedStatus`를 재확인한 뒤에만 write한다.
  불일치 시 `409 Conflict`, 일치 시 fresh snapshot 기반 update를 기록한다.
  소유자: `OrdersLifecycleService.updateStatus`의 최종 plain branch
  (`apps/api/src/orders/orders-lifecycle.service.ts`).
- 모든 status write가 transaction 내부에서
  `current persisted order.status == entry expectedStatus`를 다시 확인하도록 수렴시키는 것이
  서버 계약의 target invariant다.
  `EVERY_STATUS_WRITE_REVALIDATES_EXPECTED_STATUS_INSIDE_TRANSACTION`.

### 12.3 RESOLVED — S1 (`IMPLEMENTATION COMPLETE`)

- `S1`: legacy non-transactional plain status write의 `expectedStatus` transaction 공백은 해소됐다.
- 대표적인 영향 surface: seller legacy `ACCEPTED → PREPARING`,
  legacy parcel `PREPARING → DELIVERED`, `roundId` 없는 legacy `DELIVERY_HELD` 진입,
  동일 `OrdersLifecycleService.updateStatus`를 타는 기타 plain branch,
  seller parcel `PREPARING`에서의 `DELIVERED` vs `DELIVERY_HELD` 상충 경쟁.
- 해소 내용: plain branch가 `doc.update` 직접 write를 하지 않고
  `runTransaction` + fresh-read + `expectedStatus` 재검증으로 수렴한다.
  race loser는 status persistence 이전에 `409`로 종료하므로
  timestamp last-write-wins, transition notification 중복, legacy hold concurrent overwrite,
  `heldAt` 변경에 따른 redelivery charge linkage 불일치가 발생하지 않는다.
  transaction 성공 이후에만 settlement/notification 후속효과가 실행된다.
- 증거: `apps/api/src/orders/orders-lifecycle.service.ts`의 `updateStatus` 최종 plain branch,
  `apps/api/src/orders/orders-duplicate-contract.spec.ts`(5 tests:
  legacy success, sequential retry `403`, same-state race `409`,
  parcel success/race, roundId-less hold, conflicting-transition `409` + side-effect `0`).
- `IMPLEMENTATION_STATUS = COMPLETE`이다.

### 12.4 DEFERRED — 이번 계약에서 결정하지 않는다

- idempotency key scope 결정은 `DEFERRED`다. 현재 계약에는 key가 없으므로
  `scope = NO KEY IN CURRENT CONTRACT`이다.
- 향후 별도 explicit-key 설계가 필요해질 경우,
  `order+command(target status)`보다 request-ID 기반 `order+key` 계열이 적합하다는 설계 메모만 남긴다.
  이것을 현재 구현 요구사항으로 승격하지 않는다.

### 12.5 NON-GOALS — 후속 S1 구현에서도 하지 않는다

- `200` replay 도입
- explicit key 도입
- request log store 추가
- TTL system 추가
- FSM redesign
- redelivery payment redesign
- notification mapping/template redesign
- settlement redesign
- photo upload redesign
- client UI remediation
- product policy change

### 12.6 후속 구현 handoff

- 후속 implementation owner: `apps/api/src/orders/orders-lifecycle.service.ts`.
  후속 구현은 보호 경로를 재작성하는 것이 아니라 legacy plain branch를 동일 invariant로 수렴시키는 최소 변경이어야 하며,
  `schemaVersion: 2` round 경로를 교체하거나 재작성하지 않는다.
- 후속 proof:
  sequential same-status는 `403` + side effect `0`,
  concurrent legacy duplicate는 `1 x 200` + `1 x 409` + notification `1회` +
  counter drift `0` + single effective timestamp/write,
  legacy hold concurrent는 `1 x 200` + `1 x 409` + single `heldAt` +
  single notification + charge linkage epoch overwrite 없음.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2027-01-01 | §5·§6·§7 문구 택: 주문 품목 `tagTexts`, 회차 문구 택 목록 `GET /stores/:storeId/orders/tag-texts?roundId=`, 포장 목록·주문 상세의 `tagTexts` 추가(목록·기사·알림에는 싣지 않음) — 사용자 결정 |
| 2026-12-27 | §6 판매자 주문 검색이 동·호수를 적는 방법, 쉼표, 줄여 쓴 시·도 이름의 차이를 맞춰 찾음 |
| 2026-12-27 | §6 회차 포장 목록에 기본 주소 `address` 추가 |
| 2026-12-27 | §6 판매자 주문 검색 `POST /stores/:storeId/orders/search`(전화번호·배송 주소) 추가 |
| 2026-12-27 | §7 판매자 상세에 사진 보관 기간이 지났다는 `deliveryPhotoRetentionEnded` 추가 |
| 2026-12-27 | §7 판매자 상세에 배송 완료 시각 `deliveredAt`과 도착 사진 `deliveryPhotoUrl` 추가 |
| 2026-12-26 | §5 결제하지 않은 주문을 셀 때 결제 문서도 확인함 |
| 2026-12-26 | §5 "주문 처리 밀림" 알림의 30분은 서버마다 따로임을 적음 |
| 2026-12-26 | §5 취소한 뒤 결제가 확인돼 환불된 주문은 스스로 취소한 횟수에 넣지 않음 |
| 2026-12-26 | §5 시간 초과로 닫힌 주문은 나중에 취소를 요청해도 시간 초과로 셈 |
| 2026-12-26 | §3 손님 주문 상세에 환불이 끝난 금액 `refundedAmount` 추가(취소된 주문만) |
| 2026-12-26 | §6 `validate-cart`가 1인 상한도 확인함(규칙은 mvp-sales-round-direct-delivery.md) |
| 2026-12-26 | §5 결제하지 않은 채 10분 넘게 잡았다가 스스로 취소한 예약이 6번 쌓인 고객은 1시간 동안 그 회차의 새 예약을 막음 — 사용자 결정 |
| 2026-12-26 | §8 회차 주문 취소 안내를 취소가 끝난 뒤의 결제로 정하고 주문마다 하나만 보냄 |
| 2026-12-26 | §5 회차 쓰기 줄에 한 손님의 주문·취소를 세 건까지만 세움(넘으면 429). 끝난 취소의 재호출은 줄을 서지 않음. 503이 나가면 운영자에게 알림 |
| 2026-12-25 | §7 손님 응답에서 늦게 확인된 결제를 환불한 시간 초과 주문의 취소 사유를 환불했다는 문장으로 바꿔 실음(저장값·판매자 응답 그대로) |
| 2026-12-25 | §5 결제 확정·결제 대기 주문 닫기·회차 주문 취소도 주문 만들기와 같은 줄에 세움. 결제 확정이 먼저이고, 환불 뒤 마무리는 오래 기다려도 끝냄 |
| 2026-12-25 | §4·§6 결제 전 재배송비를 판매자·관리자가 고치거나, 받지 않거나, 다시 요청하는 요청 셋과 판매자 상세 `redeliveryFeeActions` 추가 |
| 2026-12-25 | §4 재배송비 상한을 50,000원에서 10,000원으로 내림(새로 매기거나 고칠 때만) |
| 2026-12-25 | §12.1 판매자 앱이 결과를 모르는 명령 뒤에 주문을 다시 읽어 보이고, 처리 중에는 확인 창을 닫지 않음 |
| 2026-12-25 | §7 판매자 목록·상세에 취소 진행 상태 `cancellationProgress`(처리 중·멈춤) 추가. 판매자 앱은 그 주문에 준비 시작·포장을 권하지 않음 |
| 2026-12-25 | §3 손님 주문 상세에 직접 취소 가능 여부 `canCancel` 추가(취소 요청과 같은 조건) |
| 2026-12-25 | §7 손님 주문 응답을 보여 줄 칸 목록으로 바꿈(`consumer-order-read-model.ts`), 배송 후 환불 기록은 사유·금액·시각만 |
| 2026-12-25 | §5 회차 주문 만들기를 서버 안에서 한 줄로 세우고 트랜잭션 왕복을 세 번으로 줄임. 받을 수 없는 주문은 줄을 서기 전에 거절. 결제 없이 만료된 예약이 3번 쌓인 고객은 1시간 동안 새 예약을 막음 |
| 2026-12-25 | §5 `acquisition.source`에 `instagram`·`kakao` 추가(API 먼저 배포), §7 판매자 상세에 온 곳 값 하나 `acquisitionSource` 추가 — 사용자 결정 Q115 |
| 2026-12-24 | §5 회차 주문 생성에 선택 칸 `acknowledgedOrders`(주문 ID와 확인한 때의 결제 상태)와 409 `SAME_ITEM_ORDER_EXISTS` 추가 — 시도 ID가 바뀐 재주문, 확인한 뒤 결제된 주문, 예전 시도를 이어 쓰는 재요청에서 같은 상품을 두 번 결제하는 일을 막음(칸이 없는 옛 앱에는 미적용, 서버 먼저 배포) |
| 2026-12-24 | 회차 주문 결제 시도 재요청과 이어서 결제에서 이미 결제한 주문을 409 `CHECKOUT_ATTEMPT_PAID`(`orderId` 포함)로 구분 — 앱이 자동으로 새 주문을 만들어 두 번 결제되는 일을 막음 |
| 2026-12-24 | §5 배송 요청사항 90일 정리 추가(끝난 주문의 `requestNote`만, 취소·환불 진행 중과 분쟁·보존 보류 제외 — 사용자 결정 Q71) |
| 2026-12-24 | §6 회차 포장 목록 `GET /stores/:storeId/orders/packing-list?roundId=` 추가(주문별 상품·옵션·라벨 문구·요청사항·동·호수, 취소 진행 중 표시, 전화번호 없음 — 사용자 결정 Q56) |
| 2026-12-06 | §9 배송 사진 업로드가 multipart 본문을 받기 전에 담당 기사·주문을 확인한다(`DeliveryPhotoUploaderGuard`, #907 후속). 담당 기사가 아닌 요청·없는 주문의 사진 바이트를 메모리에 받지 않는다 |
| 2026-12-06 | 거점(legacy) 사진: 저장된 다운로드 토큰 URL을 응답에서 빼고 상세에서만 경로의 15분 signed URL을 싣는다(§9, 야간 감사 RULES-2) |
| 2026-12-05 | §5·§6 주문 뒤 배송지·연락처 변경 `PATCH /stores/:storeId/orders/:orderId/delivery-info`와 주문 조회 `canChangeDeliveryInfo` 추가(결제 완료·준비 전·회차 마감 전만, 그 밖 409 `DELIVERY_INFO_CHANGE_CLOSED`) |
| 2026-12-05 | §6 회차 포장 라벨 목록 `GET /stores/:storeId/orders/package-labels?roundId=` 추가(판매자 회차 상세 CSV 내려받기, 라벨 문구가 있는 유효 주문만, 주소·전화 없음) |
| 2026-12-02 | §7 배정 전 driver projection 추가: 미배정 주문은 받는 분 이름·기본·상세 주소를 빼고 동 단위 지역과 반올림 좌표만 싣는다(사용자 결정, 보안 점검 AUTHZ-6·Q6) |
| 2026-11-13 | §8E 종결 전 `PENDING` 재배송비 PortOne 확인(확인 못 하면 409), 회차 취소 시작 뒤 종결 409, GET `settlementMissing`과 판매자 "정산 다시 맞추기" |
| 2026-11-13 | 고객 사유 종결(환불 없음) `CLOSED_UNDELIVERED` 상태와 `customer-fault-closure` endpoint 추가(§2·§8E) — 배포 전 법무 검토 필요 |
| 2026-10-24 | 배송 후 환불·회차 취소: 재배송비 환불을 본 결제와 따로 확인하고 `PAID`로 남은 재배송비가 있으면 완료하지 않음, 판매자 판정 `RETRY_AVAILABLE` 추가(§8D) |
| 2026-10-24 | 코드 대조: Driver 전이의 배송 방법 제약(`deliveryTransitionViolation`, #549) 추가 |
| 2026-10-21 | 배송 후 환불(Section 8D): 판매자 7일·관리자 무기한 전액 환불 endpoint, `postDeliveryRefund` 기록, 수량 미반환, 고정 사유 알림 |
| 2026-10-09 | legacy 판매자 취소의 환불 전 `REFUNDING` claim과 claim 중 legacy 상태 전이 거절(Section 8A-2), 주문 `buyerName` 한 줄 정리·20자 상한, 요청사항 제어문자 제거 반영 |
| 2026-09-11 | Generic consumer `REVIEWED`와 specialized `reviewOrder`를 single semantic owner(`executeConsumerReviewedConvergence`)로 수렴 + settlement failure/retry convergence 회귀 9건 추가 |
| 2026-09-11 | `ORDER-SPECIALIZED-COMMAND-RACE-CONVERGENCE-01`: review/confirmPickup/hubConfirmPickup fresh expected-status transaction + cross-command CAS + settlement convergence 수렴(`specialized-command-race-convergence.spec.ts` 18 tests PASS) 후 Section 8B를 `IMPLEMENTATION COMPLETE`로 수렴 |
| 2026-09-10 | `DRIVER-COMMAND-IDEMPOTENCY-SERVER-CONTRACT-DECISION-01` 결정 계약 게시: Status/Hold duplicate submission & convergence contract 추가, S1은 `IMPLEMENTATION PENDING`으로 명시 |
| 2026-09-10 | `DRIVER-COMMAND-IDEMPOTENCY-SERVER-CONTRACT-IMPLEMENTATION-01`: legacy plain branch transaction 재검증 수렴 확인 + conflicting-transition 회귀 1건 추가(`orders-duplicate-contract.spec.ts` 5 tests PASS) 후 Section 12를 `IMPLEMENTATION COMPLETE`로 수렴 |
| 2026-08-30 | 현재 회차 lifecycle의 paid-before-resume guard와 `DELIVERY_HELD → PREPARING` 결제 요청 경계를 반영하고 seller API projection 경계를 정합화 |
| 2026-08-24 | 유료 재배송비 결제 전 배송 재개 금지와 direct Firestore read authorization·최소화 finding 최초 반영 |
| 2026-08-23 | 현행 endpoint/FSM/회차·legacy 공존 계약으로 정합화 |
