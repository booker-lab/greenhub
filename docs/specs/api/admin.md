<!-- Language: ko -->

# Admin API / Domain Spec

> **최종 정합화**: 2026-08-24
> **상태**: Current
> **API 정본**: `apps/api/src/admin/**`
> **인증 계약**: `docs/specs/api/auth.md`
> **주문 계약**: `docs/specs/api/orders.md`
> **결제 계약**: `docs/specs/api/payments.md`
> **정산 계약**: `docs/specs/api/settlements.md`
> **canonical URL**: `docs/URLS.md`

## 1. 범위와 권한

`admin`은 Greenhub 운영자 전용 관리 API다.

`AdminController` 전체에 다음 보호가 적용된다.

```text
JwtAuthGuard
RolesGuard
@Roles('admin')
```

seller 앱의 admin UI도 세션 role을 추가로 확인하지만 API 권한의 정본은 서버 guard다.

admin role을 어떤 운영 절차로 부여하는지는 계정 보안 정책이다. 과거 문서의 “Firestore 콘솔에서 직접 role을 바꾸는 것이 유일한 정식 방법”을 현행 운영 지침으로 사용하지 않는다. 실제 관리자 권한 부여는 별도 승인된 관리 절차로 수행한다.

### 검증 상태 — privileged mutation boundary

위 class-level guard 구현이 존재한다. `apps/api/src/admin/admin-privileged-mutation.spec.ts`가 실제 `AdminController` + `JwtAuthGuard` + `RolesGuard` + `JwtStrategy`를 Nest HTTP 경계로 구동해 다음을 직접 고정한다.

- 11개 privileged mutation(`refund`, `pay`, `approveDriver`, `suspendDriver`, `setCommission`, `setSalesMode`, `archiveStore`, `restoreStore`, `suspendUser`, `generateInvite`, `upsertBanner`)에 대한 unauthenticated 401
- consumer/seller/driver 요청의 403
- invalid role에서 service 호출·payment/settlement/round lifecycle·Firestore write side-effect 0
- admin 정상 요청이 controller service boundary까지 도달

따라서 고위험 admin mutation authorization은 **`IMPLEMENTATION_PROVEN`**이다. 이 proof는 class-level guard를 우회하지 않고 실제 guard/service 조합을 통과한 HTTP 경계를 고정하므로, admin API role boundary를 read smoke/UI redirect로 판단하지 않는다.

추적: `docs/BACKLOG.md`의 `ADMIN-PRIVILEGED-MUTATION-COVERAGE`; 직접 증거: `apps/api/src/admin/admin-privileged-mutation.spec.ts`. `ADMIN-FORCE-REFUND-CONSISTENCY`의 lifecycle 일관성은 이 authorization proof와 별개로 `apps/api/src/admin/admin.service.spec.ts`·`apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts`가 직접 회귀한다.

## 2. 접근 URL

UI 진입점:

```text
{seller_domain}/admin
```

Production canonical seller domain:

```text
https://seller.greenlove.co.kr
```

따라서 production admin 기준 URL은:

```text
https://seller.greenlove.co.kr/admin
```

과거 `greenhub-seller.vercel.app` 같은 deployment alias를 canonical production URL로 사용하지 않는다.

로컬 seller 포트는 실행 방식에 따라 달라질 수 있으므로 `docs/URLS.md`를 확인한다.

## 2A. 처리할 일

```text
GET /admin/work-queue
```

어드민 첫 화면이 한 번에 읽는 관리자 전용 읽기 조회다(2026-12-24 결정 Q60). 쓰기와 외부 요청이 없다. 응답 타입은 `packages/shared/src/admin-work-queue.types.ts` `AdminWorkQueue`가 정본이고, 코드는 `apps/api/src/admin/admin-work-queue.service.ts`다.

| 묶음 | 들어가는 것 | 순서 |
|---|---|---|
| `stalledCancellations` | 멈춘 취소·배송 후 환불·재배송비 환불(아래 기준) | 오래 멈춘 순 |
| `stalledRounds` | 회차 취소가 `LOCAL_FAILED`이거나, `CANCELLING`인데 소유 기한(5분, 진행 중이면 연장)이 지난 회차. 원인 주문 `failedOrderId`·`failedOrderNumber` 포함 | 오래 멈춘 순 |
| `openIssues` | 모든 가게의 열린 운영 확인 기록. 판매자 목록과 같은 안전한 필드(`OperationsService.toSafeResponse`)에서 고른다 | 긴급 → 주의 → 참고, 같으면 최근 갱신 순 |
| `payouts` | `payable`은 `GET /admin/settlements/summary`의 지급 대기와 같은 값(지급 보류 포함), `held`는 그중 결제사 취소·분쟁이나 취소·환불 진행 중으로 막힌 금액(둘 다 summary와 같은 함수, 정산 목록의 `payoutState: held`와 같은 판정). 지금 이체할 돈은 `payable - held`(가리지 못하는 두 경우는 `settlements.md` §6) | - |
| `heldOrders` | `DELIVERY_HELD` 주문과, 재배송비 결제를 기다리며 `PREPARING`으로 돌아온 주문의 보류 시각·사유 코드·다음 배송 예정과 `redeliveryFeeState`(재배송비 결제 대기 `WAITING`, 결제돼 재배송만 남음 `PAID`, 그 밖에는 null) | 오래 보류한 순 |
| `pendingDrivers` | 승인 대기 기사 건수(기사 목록 `pending`과 같은 판정) | - |

목록 묶음은 `count`와 최대 20줄(`items`), 더 있으면 `more: true`다. 한 번에 읽는 상한(묶음 조회마다 500건, 정산은 합계와 같은 20,000건)에 닿으면 `capped: true`이고 실제 건수는 `count`보다 많을 수 있다. 묶음 하나를 읽지 못하면 그 묶음만 `{ status: 'unavailable' }`이고 나머지는 준다. 0건(`status: 'ok'`, `count: 0`)과 다르게 보여야 한다.

멈춘 취소의 기준:

- `cancellation.status`가 `REFUND_FAILED`·`LOCAL_FAILED`면 바로 넣는다.
- 아래까지 모두 10분 작업의 멈춘 취소 알림과 같은 판정이다(`isStoppedCancellation()`, `payments.md` §8 `멈춘 취소 알림`). `REFUNDING`은 `refundClaim.expiresAt` + 10분, 없으면 `cancellation.updatedAt` + 30분.
- `LOCAL_PENDING`은 환불 뒤 같은 요청 안에서 끝나는 단계라 소유 기한이 없다. `cancellation.updatedAt` + 30분으로 본다.
- 배송 후 환불은 같은 `cancellation.status`에 기록되므로 함께 찾고 `kind: 'post_delivery_refund'`로 구분한다.
- 재배송비 환불은 주문이 아니라 `orderCharges.refundClaim`에 남는다. 10분 작업이 사람에게 넘겼거나(`expiresAt` 비움) 기한 뒤 10분이 지나도 `PAID`면 `kind: 'redelivery_charge_refund'`로 넣는다. 주문 취소도 멈춘 주문이면 줄은 하나다(주문 취소를 다시 누르면 재배송비도 환불한다).
- 취소가 끝난 주문의 본 결제 환불(`payments.refundClaim`)과 확정 환불(`orders.finalizationRefund`)이 멈춘 것은 `AUTO_REFUND_FAILED`·`FINALIZATION_REFUND_FAILED` 운영 기록으로 `openIssues`에 보인다.

고객 이름·전화·주소·요청사항·메모와 자유 입력 사유(취소 사유, 보류 사유 문구, 운영 기록 본문)는 어느 묶음에도 싣지 않는다.

읽기 비용: 할 일이 하나도 없으면 문서 7건 + 로그인 확인 1건이다. 있으면 진행 중인 취소, 환불 표시가 있는 재배송비, 취소 중인 회차, 열린 운영 기록, 지급 대기 정산, 보류 주문과 그 재배송비, 기사 전체의 문서 수에 줄에 나온 가게·원인 주문 수를 더한 만큼이다. 지급 대기가 있으면 지급 보류를 가리려고 진행 중인 취소 주문을 한 번 더 읽는다(없어도 1건). 멈춘 취소 묶음의 결과를 나눠 쓰지 않는 것은 한 묶음의 실패와 상한(500건)이 다른 묶음으로 번지지 않게 하기 위해서다. 새 복합 색인은 필요 없다(기존 `settlements (status, settledAt DESC)`, `users (role, createdAt DESC)`와 자동 단일 필드 색인만 쓴다).

직접 증거: `apps/api/src/admin/admin-work-queue.service.spec.ts`, HTTP 권한 경계 `admin-work-queue.controller.spec.ts`.

## 3. Store 관리

### 목록

```text
GET /admin/stores
```

- `createdAt DESC`
- `{ stores, total }`

### Store 수수료율

```text
PATCH /admin/stores/:storeId/commission
```

body `{ rate }`(0~1, `SetCommissionDto`). 저장한 요율은 그 가게의 다음 정산부터 쓰이고(미설정이면 `PLATFORM_FEE_RATE`, 기본 5%), 이미 만든 정산은 바뀌지 않는다(`docs/specs/api/settlements.md` §4). 화면은 % 단위로 받아(5 → 0.05) 저장한다.

### Store 판매 방식

```text
PATCH /admin/stores/:storeId/sales-mode
```

body `{ salesMode: 'legacy' | 'round_direct', reason?: string }`(`SetSalesModeDto`, 사유 최대 200자). 응답 `{ storeId, salesMode, changed }`. 공개 회차 API와 회차 주문 생성은 `stores/{id}.salesMode === 'round_direct'`인 가게에서만 동작하므로, 이 값이 손님에게 회차가 보이는지를 정한다.

- 저장값이 없거나 `round_direct`가 아니면 `legacy`로 읽는다(`@greenhub/shared` `normalizeSalesMode`, `DEFAULT_SALES_MODE = 'legacy'`)
- 같은 값이면 쓰지 않고 200(`changed: false`), 행동 기록도 남기지 않는다
- `round_direct` → `legacy`는 그 가게에 끝나지 않은 회차(`SCHEDULED`·`OPEN`·`CLOSED`)가 있으면 409와 한국어 사유로 거절한다(진행 중 회차가 손님에게서 사라지지 않게). `DRAFT`·`COMPLETED`·`CANCELLED`는 막지 않는다
- 가게 읽기·회차 확인·변경은 한 트랜잭션이다. 없는 가게는 404
- 치운(archived) 가게도 수수료율처럼 바꿀 수 있다(손님에게는 숨어 있고, 복구하면 바꾼 방식으로 보인다)
- 바뀌면 행동 기록 `admin.store.sales_mode_changed`(`before`/`after`의 `salesMode`, `reason`)를 남긴다
- 판매자 프로필 수정(`PATCH /stores/:storeId`, `UpdateStoreDto`)은 `salesMode`를 받지 않는다(전역 whitelist 400). 판매 방식은 이 관리자 API로만 바꾼다
- 판매자 온보딩(`POST /stores`)으로 새로 만든 가게는 `salesMode: 'round_direct'`로 생성된다(2026-11-07 결정, `apps/api/src/stores/stores.service.ts` `NEW_STORE_SALES_MODE`). 공용 기본값 `DEFAULT_SALES_MODE`는 판매 방식이 비어 있는 기존 가게를 위해 `legacy`로 둔다

관리자 판매자 목록(`GET /admin/stores`)은 `salesMode`를 함께 내려 주고, 화면은 가게별 판매 방식(회차 판매 / 예전 방식)과 ⋮ 메뉴의 전환 확인창을 보여 준다.

### Store archive / restore

```text
PATCH /admin/stores/:storeId/archive
PATCH /admin/stores/:storeId/restore
```

현재 archive는 물리 삭제가 아니다.

- 주문 또는 settlement가 하나라도 존재하면 본문 `confirmStoreIdPrefix`(가게 ID 앞 8자리, 앞뒤 공백·대소문자 무시)가 맞아야 archive한다. 없거나 틀리면 412. 화면은 412를 받으면 입력창으로 ID를 받아 다시 보낸다(2026-10-30 결정: 주문이 있는 테스트 가게 정리). 이때 행동 기록 `after`에 `hadRecords: true`를 남긴다
- 이미 치운 판매자면 409
- 허용되면 `status: archived`, `archivedAt`, 치우기 전 상태 `archivedFromStatus` 기록
- restore는 치운 판매자만 받고(아니면 409) `archivedFromStatus`(없으면 `active`)로 되돌린 뒤 `archivedAt`·`archivedFromStatus` 제거
- 치운 판매자는 손님 공개 화면(가게·상품·회차)에서 숨고 새 주문이 막힌다. 판매자 로그인은 허용한다(2026-10-21 결정, `apps/api/src/stores/store-availability.ts`)

기록이 있는 판매자를 강제로 삭제하는 도구로 사용하지 않는다.

## 4. Consumer 사용자 관리

### 목록

```text
GET /admin/users
```

`role == consumer`만 조회하고, 탈퇴한 소비자(개인정보를 지운 문서)는 뺀다. 응답은 허용 필드 `id`·`email`·`name`·`phone`·`suspended`·`createdAt`만 담는다(`admin.service.ts` `ADMIN_USER_LIST_FIELDS`, #578·#594).

### 정지/복구 flag

```text
PATCH /admin/users/:userId/status
```

```ts
{ suspended: boolean }
```

이 endpoint는 Firestore `suspended` 값을 갱신한다. 소비자 계정만 받고(아니면 400) 요청한 관리자 자신은 정지할 수 없다(400, #578).

정지하면 `sessionsRevokedAt`을 기록하고 refresh 기록과 Firebase 세션을 폐기한다. 기존 세션의 차단 시점(API 데이터 요청 즉시, 앱 세션 최대 60초)은 `docs/specs/api/auth.md` §6을 따른다.

정본: `docs/specs/api/auth.md`의 `AUTH-DRIVER-APPROVAL-AND-SESSION-REVOCATION`.

## 5. 주문 관리

### 목록

```text
GET /admin/orders?storeId=<storeId>&status=<OrderStatus>
```

- 선택적 store/status filter
- `createdAt DESC`
- `limit` 기본 50·상한 100, `cursor`로 이어 받기(`hasMore`·`nextCursor`, `apps/api/src/admin/admin-lists.ts`)

### 검색

```text
POST /admin/orders/search   { query }
```

관리자 전용 읽기 조회다. 이름과 전화번호가 URL과 접속 로그에 남지 않게 본문으로 받는다(판매자 `phone-search`와 같은 이유). 검색어는 로그에 남기지 않고, 400 응답도 적은 값을 되돌려 주지 않는다. `query`는 50자 이하이고 공백이 아닌 글자가 두 개 이상이어야 한다. 코드는 `apps/api/src/admin/admin-order-search.service.ts`, 응답 타입은 shared `AdminOrderSearchResult`다.

| 검색어 | 찾는 방법 |
|---|---|
| 온전한 주문번호(14자리, 하이픈 생략 가능) | 같음 조회 1번. 최근 주문을 훑지 않는다(`searchedCount: 0`) |
| 숫자 | 주문번호 끝자리. 4자리 이상이면 전화번호에서도 찾는다(판매자 조회의 `normalizeSellerPhoneSearch`·`sellerVisiblePhone` 규칙) |
| 온전한 휴대폰 번호(`+82` 허용) | 위에 더해 기간과 상관없이 같은 번호의 주문 |
| 글자 | 주문자 이름의 일부. 저장된 이름과 똑같으면 기간과 상관없이 찾는다 |

- Firestore에는 부분 검색이 없어 일부만 맞는 주문은 최근 500건(`ADMIN_ORDER_SEARCH_SCAN_LIMIT`) 안에서만 찾는다. 검색 한 번의 읽기는 501건 + 정확히 맞는 조회(최대 51건씩, 전화는 두 번) + 결과에 나온 가게 수다. 새 색인은 필요 없다.
- `searchedCount`는 훑은 주문 수, `oldestSearchedAt`은 그중 가장 오래된 주문 시각, `truncated`는 더 오래된 주문이 남았는지다. 결과가 비었을 때 `truncated: false`면 "없음", `true`면 "더 오래된 주문은 찾지 않음"이다.
- 결과 줄은 주문 목록과 같은 `toAdminOrderRow`다. 최신순 최대 50줄이고 더 맞으면 `moreMatches: true`다. 전화번호는 싣지 않는다.
- 직접 증거: `apps/api/src/admin/admin-order-search.service.spec.ts`, `admin-work-queue.controller.spec.ts`.

### 관리자 환불

```text
POST /admin/orders/:orderId/refund
```

`AdminService.forceRefund()`는 현재 두 경로로 분기한다.

- `schemaVersion === 2 && roundId`인 회차 주문은 `RoundOrderLifecycleService.cancelForRound({ storeId, orderId, expectedStatus, reason })`로 위임한 뒤 `SettlementsService.cancelSettlement(orderId)`를 호출한다.
- 그 외 legacy 주문은 아래 `forceLegacyRefund` claim/orchestration 경로를 사용한다.

legacy 경로 `forceLegacyRefund()`의 현재 실제 흐름:

1. `claimLegacyRefund()`가 주문을 transaction에서 fresh read하고, 환불 허용 상태(`isLegacyRefundableStatus` + cancellation retry/missing 상태)만 `cancellation.status: REFUNDING` + 만료 claim으로 선점한다.
2. 이미 `CANCELLED + cancellation COMPLETED`면 `done`으로 수렴하고 `SettlementsService.cancelSettlement(orderId)`를 호출한다.
3. 유효한 진행 중 claim이 있으면 `in_progress`로 conflict 처리하고 provider를 호출하지 않는다.
4. claim을 획득한 경우에만 `PaymentsService.processRefundByOrderId()`로 본 결제를 환불한다.
5. `applyLegacyLocalCancellation()`이 claim token 검증 후 주문을 `CANCELLED`/`cancellation COMPLETED`로 확정하고 legacy capacity·group quantity를 반환한다. 이후 `SettlementsService.cancelSettlement(orderId)`를 호출한다.
6. provider 실패는 `REFUND_FAILED`, local 실패는 `LOCAL_FAILED`로 기록해 재시도를 보존하고 외부 환불을 반복하지 않는다.

`claimLegacyRefund()`의 post-transaction decision은 committed attempt의 return value만 사용한다. aborted attempt의 `done`/`in_progress` 결정을 retried claim으로 누출하지 않는다.

본 결제 provider 환불 자체의 claim/idempotency는 `PaymentRefundService`가 보호한다. `AdminService.forceRefund()`와 `RoundOrderLifecycleService.cancelForRound()`의 단일 orchestration 경계, reservation/counter 반환, paid 재배송비 환불, `paid` settlement 회계 처리는 아래 `ADMIN-FORCE-REFUND-CONSISTENCY` 검증 상태가 다룬다.

### Retry purity와 회차 취소 proof

legacy claim의 committed-return retry purity는 `apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts`가 직접 회귀한다. 회차 정상 취소 경로(`RoundOrderLifecycleService.cancelForRound` / `claimCancellation` / `applyLocalCancellation`)의 OCC retry purity는 `apps/api/src/orders/round-cancellation-occ-retry.spec.ts`가 aborted attempt가 committed retry를 오염시키지 않고 provider 환불이 정확히 한 번 수행되는 것을 직접 고정한다.

이 proof는 회차/legacy 취소 transaction의 retry-purity 계약을 고정한다. `ADMIN-FORCE-REFUND-CONSISTENCY`의 전체 후속효과 수렴은 `apps/api/src/admin/admin.service.spec.ts`와 `apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts`가 별도로 직접 회귀한다.

### 검증 상태 — `ADMIN-FORCE-REFUND-CONSISTENCY` `IMPLEMENTATION_PROVEN`

admin 환불의 주문·결제·정산·회차 capacity 후속효과 수렴은 `apps/api/src/admin/admin.service.spec.ts`와 `apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts`가 실제 `AdminService`를 구동해 직접 회귀한다.

직접 proof가 고정하는 계약:

- 회차 주문(`schemaVersion === 2 && roundId`)은 `RoundOrderLifecycleService.cancelForRound({ storeId, orderId, expectedStatus, reason })`로 위임하므로 정상 회차 취소의 본 결제 환불·reservation/counter 반환·round item quantity 반환·held counter 감소·주문 `CANCELLED` 확정 불변식을 재사용한다.
- `forceRefund()`는 회차 경로와 legacy 경로 모두에서 `SettlementsService.cancelSettlement(orderId)`를 호출해 pending/confirmed settlement를 `cancelled`로 수렴시킨다. `paid` settlement는 역전하지 않고 보존하며, 회수 필요를 기록하고 응답에 `recoveryRequired`·`recoveryAmount`를 싣는다(화면은 "판매자에게 ○○원 돌려받아야 합니다" 알림).
- legacy 경로 `forceLegacyRefund()`는 claim/orchestration과 OCC retry purity를 유지하고, `done`/`in_progress`, provider 실패(`REFUND_FAILED`), local 실패(`LOCAL_FAILED`) 재시도 경계를 보존한다.
- conflict·provider 실패·local 실패 경로에서는 settlement 취소가 수행되지 않고, provider 환불 성공 전에는 local cancellation과 settlement 취소가 진행되지 않는다.
- legacy 환불은 `CANCELLED` 외 허용 상태(`PENDING`·`DELIVERING`·`HUB_ARRIVED`·`PICKED_UP`·`DELIVERED`·`REVIEWED` 등)를 거부하고 모든 부수효과를 차단한다.

`ADMIN-FORCE-REFUND-CONSISTENCY: PROVEN (forceRefund delegates to cancelForRound and cancelSettlement)`

`paid` settlement의 회계 조정/운영 이슈 처리, provider 성공 후 local 실패 재시도 상태 보존, admin 환불과 정상 취소 동시 요청의 멱등 수렴은 각각 `cancelSettlement()`·`forceLegacyRefund()`·`cancelForRound()` proof와 `apps/api/src/settlements/settlements-lifecycle.spec.ts`가 소유한다.

추적: `docs/BACKLOG.md`의 `ADMIN-FORCE-REFUND-CONSISTENCY`; 직접 증거: `apps/api/src/admin/admin.service.spec.ts`, `apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts`.

### 배송 후 환불

```text
POST /admin/orders/:orderId/post-delivery-refund   { reasonCode, memo }
```

- 배송 완료로 표시된 회차 주문을 기간·정산 조건 없이 전액 환불한다. 흐름과 거부 조건은 `orders.md` §8D가 정본이다.
- 정산이 이미 `paid`면 정산은 그대로 두고 회수 필요(`recoveryRequired`·`recoveryAmount`)와 관리자만 닫는 운영 기록이 남는다(`settlements.md` §7). 응답에도 `recoveryRequired`·`recoveryAmount`가 실려 화면이 강제 환불처럼 "환불 완료 · 판매자 회수 필요"를 알린다.
- 성공한 환불만 `admin.order.post_delivery_refunded` 행동 기록을 남긴다(사유 칸 = 메모).
- 기존 `AdminService`와 분리된 `AdminPostDeliveryRefundService`·`AdminPostDeliveryRefundController`가 소유한다. 직접 증거: `apps/api/src/admin/admin-post-delivery-refund.service.spec.ts`.

## 6. 정산 관리

### 목록

```text
GET /admin/settlements?storeId=<storeId>&from=<YYYY-MM-DD>&to=<YYYY-MM-DD>&status=<status>&limit=<n>&cursor=<id>
GET /admin/settlements/summary?storeId=<storeId>&from=<YYYY-MM-DD>&to=<YYYY-MM-DD>&status=<status>
```

`from`·`to`는 `YYYY-MM-DD` 형식만 받고 그 밖은 400이다(`AdminSettlementFilterDto`, #578).

- `settledAt DESC`, `limit` 기본 100·상한 500, `cursor`로 이어 받기(`hasMore`·`nextCursor`)
- 행에 가게 이름·주문번호·회수 필드·보류 사유·이체 가능 상태와 첫날(`payoutState`·`payableDate`, Q77)·지급 대상 행의 정산 계좌를 붙인다. 합계는 summary가 조건 전체로 계산하고, 지급 대기(`payable`) 중 지급 보류를 `held`로 따로 준다(`docs/specs/api/settlements.md` §6·§9)
- `status`(선택)는 shared `SETTLEMENT_STATUSES`(`pending`·`confirmed`·`paid`·`cancelled`)만 허용하고, 다른 값은 400. 지정하지 않으면 모든 상태를 돌려준다. 사용하는 복합 인덱스: `status+settledAt DESC`, `storeId+status+settledAt DESC`(`firestore.indexes.json`, 계약 `firestore-indexes.spec.ts`). 직접 증거: `apps/api/src/admin/admin-settlements-status-filter.spec.ts`
- `{ settlements, total, hasMore, nextCursor }`

### 지급 처리

```text
PATCH /admin/settlements/:settlementId/pay
```

현재 구현:

- `confirmed`만 `paid`로 전환
- 이미 `paid`면 거부
- `confirmed` 외 상태 거부
- transaction 안에서 status 재확인
- `paidAt`, `paidBy`(처리한 어드민 ID), `updatedAt` 기록
- 같은 transaction에 `adminAuditLogs` 기록(`admin.settlement.paid`)을 함께 쓴다. 기록 없는 지급은 생기지 않는다.
- 주문이 취소됐거나 취소·환불이 진행 중이면, 또는 주문 문서가 없으면 409로 거부한다(#603, `docs/specs/api/settlements.md`). 결제사 취소·분쟁 확인이 열린 주문도 409다.

### 회수 완료

전용 endpoint는 없다. 지급 뒤 환불로 정산에 `recoveryRequired`가 붙으면 함께 열리는 운영 기록 `SETTLEMENT_RECOVERY_REQUIRED`(관리자만 닫기, `settlements.md` §7)를, 관리자가 판매자에게서 계좌로 돌려받은 뒤 메모와 함께 닫는다. 정산 `status: paid`와 회수 필요 표시는 그대로 남는다. 다음 정산에서 자동으로 빼지 않는다.

### 검증 상태 — `IMPLEMENTATION_PROVEN`

금전 상태 전이 구현은 `apps/api/src/admin/admin-privileged-mutation.spec.ts`의 `AdminService.markAsPaid 상태 계약` suite가 실제 `AdminService`를 구동해 직접 회귀한다.

직접 proof가 고정하는 계약:

- settlement 없음 거부
- `pending|cancelled|paid` 거부
- `confirmed → paid` 정상 성공과 `paidAt`·`updatedAt` 기록
- transaction에서 fresh status 재확인
- 동시 요청에서 한 번만 수렴
- invalid state/invalid role side effect 0
- 실제 controller guard + service 조합에서 admin만 도달

이 공백은 `ADMIN-PRIVILEGED-MUTATION-COVERAGE`가 소유한다. 상세 정산 상태 계약은 `docs/specs/api/settlements.md`가 정본이다.

## 7. Driver 관리

### 목록

```text
GET /admin/drivers?status=pending|approved|suspended&limit=<n>&cursor=<id>
```

현재 구현은 Firestore에서 `role == driver`를 `createdAt DESC`로 한 쪽(`limit` 기본 100·상한 200) 읽은 뒤, status는 그 쪽 안에서 service 메모리로 거른다. 걸러진 결과가 비어도 다음 쪽이 있으면 `hasMore`·`nextCursor`를 돌려준다. seller 관리자 화면은 지금 status를 보내지 않고 받은 쪽 안에서 탭을 거른다.

status 판정:

- `pending`: `!driverApproved && !suspended`
- `approved`: `driverApproved && !suspended`
- `suspended`: `suspended`

### 승인

```text
PATCH /admin/drivers/:userId/approve
```

- 사용자 존재 확인
- `role === driver` 확인
- 승인 대기(목록 `pending`과 같은 `!driverApproved && !suspended`)만 승인한다. 정지된 기사·이미 승인된 기사는 409(정지된 기사는 먼저 정지를 풀어야 한다)
- `driverApproved: true`

이 endpoint가 관리자 승인 경로라는 계약은 유지되며, 2026-08-24 감사에서 확인한 다음 우회는 현재 구현에서 닫혔다.

- 신규 Kakao `targetRole: driver`는 `driverApproved: false`로 생성되고 자동 승인되지 않는다.
- 기존 승인 필드 누락 driver는 로그인 side effect로 자동 승인되지 않는다.
- 공개 `POST /auth/register`의 `role: driver`는 `driverApproved: false`를 저장하고 client 주입을 거부하며, false/누락 승인 driver의 `POST /auth/login`은 token side effect 전에 거부된다.

따라서 driver 승인 게이트는 `IMPLEMENTED / PROVEN`이다. 직접 근거: `apps/api/src/auth/auth.service.spec.ts`, `apps/api/src/auth/strategies/jwt.strategy.spec.ts`. runtime/browser session lifecycle proof는 별도 `PENDING`이며 정본은 `docs/specs/api/auth.md`다.

### 정지/복구

```text
PATCH /admin/drivers/:userId/suspend
```

```ts
{ suspended: boolean }
```

정지(`suspended: true`) 응답은 `activeDeliveryCount`(그 기사의 `driverId`로 배정된 `DELIVERING` 주문 수, 조회 실패면 `null`)를 함께 싣는다. 정지는 막지 않으며, 관리자 기사 탭은 건수가 있으면 "판매자가 배송 보류로 바꿔야 한다"는 안내창을 띄운다. 해제 응답에는 이 필드가 없다.

Driver 신규 로그인은 `suspended`를 확인하지만 기존 access/refresh/Firebase claims의 revocation 시점은 현재 명확한 계약으로 고정돼 있지 않다. 정지 write만으로 기존 driver의 주문/API/Firestore 접근이 즉시 종료됐다고 가정하지 않는다.

Preview E2E credentials는 별도 allowlist/secret gate를 사용하므로 admin 승인·정지와 E2E gate를 혼동하지 않는다.

## 8. Seller 초대

### 생성

```text
POST /admin/invite
{ recipientEmail: string }   // 필수, 이메일 형식·254자 이하(#518)
```

현재 구현(`apps/api/src/admin/admin.service.ts` `generateInvite`):

- UUID에서 하이픈 제거 후 앞 16자를 대문자로 사용
- `invites/{token}` 저장: `createdBy`(admin user ID), `usedAt`·`usedBy` 초기 null, `createdAt`
- `recipientEmail`: 필수. 빠지거나 빈 값·공백뿐이면 400이고, trim·소문자로 정규화해 저장한다(#518). #518 이전에 발급된 받는 사람 없는 초대(`recipientEmail: null`)는 가입 때 받는 사람 확인을 건너뛴다
- 만료: 생성 시점 + 72시간(`INVITE_TTL_MS`, #512)

응답:

```ts
{
  token: string
  expiresAt: string
  recipientEmail: string
}
```

초대 token 원문은 권한 있는 온보딩 흐름에서만 취급하며 문서·이슈에 실제 token을 남기지 않는다.

### 목록

```text
GET /admin/invite
```

- `createdAt DESC`
- 최대 50건. 응답은 `{ invites, hasMore, limit: 50 }`이고, 50건보다 많으면 `hasMore: true`라 초대 탭이 "최근 50건만 보여요"를 안내한다(관리자 숨긴 후기 `GET /admin/reviews/hidden`도 같은 모양 `{ reviews, hasMore, limit: 200 }`)

### 취소

```text
POST /admin/invite/:token/revoke
```

- 토큰이 영숫자 1~64자가 아니면 404(가입과 같은 형식 규칙, `apps/api/src/auth/invite-conflict.ts`), 문서가 없어도 404
- 트랜잭션에서 취소 → 사용 → 만료 순으로 확인해 409 `reason`(`already_revoked`·`already_used`·`expired`)으로 거부한다
- 성공하면 문서를 지우지 않고 `revokedAt`·`revokedBy`를 남긴다. 응답 `{ token, revokedAt }`

### 가입 때의 초대 판정

`POST /auth/register`(role `seller`)는 `inviteToken`이 필수다. 판정은 `docs/specs/api/auth.md`를 따른다.

운영에서 새 판매자는 관리자가 보낸 초대 링크(`{판매자 앱}/invite/{token}`)를 열어 카카오로 로그인해 가입한다(2026-10-21 결정). `POST /auth/kakao-login`(`targetRole: seller`, 첫 로그인)이 `inviteToken`을 받아 이메일 가입과 같은 판정을 하고 사용자 생성과 함께 초대를 소모한다. 상세는 `docs/specs/api/auth.md` §7 카카오 판매자 초대 가입을 따른다. 운영 런타임은 이메일 가입을 받지 않으므로(2026-10-18 결정) 이메일 가입 경로로는 초대를 쓸 수 없다.

관리자 초대 탭(`apps/seller/src/app/admin/invite`)은 토큰 대신 지금 판매자 앱 주소 기준 초대 링크를 복사하고(클립보드가 막히면 직접 복사 창), 발급·만료·사용 시각을 KST 날짜+시각으로, 사용한 초대는 가입한 계정 id를 함께 보여 준다.

## 9. Banner 관리

Admin:

```text
GET /admin/banner
PUT /admin/banner
```

Consumer public read:

```text
GET /banner
```

현재 고정 문서:

```text
banners/main_hero
```

주요 필드:

```ts
{
  imageUrl?: string
  tagText?: string
  headline?: string
  subText?: string
  cta1?: { label: string; href: string }
  cta2?: { label: string; href: string }
  isActive: boolean
  updatedAt: Timestamp
}
```

admin upsert는 client가 되돌려 보낸 `updatedAt/createdAt`을 제거하고 서버 `updatedAt`을 기록한다. 배너 화면은 저장하지 않은 내용이 있으면 떠나기 전에 묻고, 로그인 토큰 갱신만으로 다시 읽어 고치던 글을 덮지 않는다.

입력 제약(#578, `apps/api/src/admin/dto/admin.dto.ts`): `imageUrl`은 빈 문자열 또는 https 주소, CTA `href`는 빈 문자열·`/`로 시작하는 사이트 안 경로(`//`·역슬래시 금지)·https 주소만 받는다. 길이 상한은 URL 2048, `tagText` 50, `headline` 100, `subText` 300, CTA `label` 30자다. 위반은 400이다.

Storage write/read 권한은 현재 `storage.rules`를 정본으로 확인한다. 과거 문서의 “인증 사용자 누구나 banner 경로 write” 설명을 현재 보안 계약으로 자동 적용하지 않는다.

### 후기·입점 문의 관리

`apps/api/src/engagement/engagement.controller.ts`(JWT + `admin`, 서버 쪽 기능 토글 없음):

```text
GET    /admin/partner-inquiries
PUT    /admin/partner-inquiries/:inquiryId/contacted
DELETE /admin/partner-inquiries/:inquiryId
GET    /admin/reviews/hidden
POST   /admin/reviews/:reviewId/unhide
```

숨긴 후기 목록은 최대 50건 `{ reviews, hasMore, limit }`이고, 숨김 해제는 사유(`reason`)를 받는다.

## 10. 어드민 행동 기록

어드민이 운영 데이터를 바꾸면 `adminAuditLogs/{id}`에 1건을 남긴다. 보안 사건 기록(`auditLogs`)과 섞지 않는다. 쓰기는 `AuditService.logAdmin`이 소유한다.

| action | 대상 | before → after | 사유 |
|---|---|---|---|
| `admin.store.commission_changed` | store | `commissionRate` | - |
| `admin.store.archived` / `admin.store.restored` | store | `status` | - |
| `admin.user.suspended` / `admin.user.unsuspended` | user | `suspended` | `SuspendUserDto.reason`(선택, 200자) |
| `admin.driver.approved` | driver | `driverApproved` | - |
| `admin.driver.suspended` / `admin.driver.unsuspended` | driver | `suspended` | `SuspendUserDto.reason` |
| `admin.order.force_refunded` | order | `status` → `CANCELLED` | `ForceRefundDto.reason`(200자) |
| `admin.order.post_delivery_refunded` | order | `status` → `CANCELLED`, `reasonCode`(지급 완료 정산이면 `recoveryRequired`·`recoveryAmount`) | 환불 메모(200자) |
| `admin.settlement.paid` | settlement | `status` | - |
| `admin.banner.updated` | banner `main_hero` | 바꾼 칸만 | - |
| `store.payout_account.updated` | store | `bankName`·`accountNumberLast4`(예금주·전체 번호 없음) | - |
| `store.redelivery_fee.changed` / `store.redelivery_fee.waived` | order | `redeliveryFee`(받지 않으면 0)·`heldAt` | - |

문서 필드: `id`, `action`, `actorId`, `targetType`, `targetId`, `before`, `after`, `reason`, `createdAt`.

- 고객 이름·전화·주소는 넣지 않는다. 대상은 ID로만 가리킨다.
- 정산 지급, 정산 계좌 저장, 재배송비 변경(뒤의 둘은 판매자도 남긴다)만 같은 transaction에 기록한다. 나머지는 작업이 성공한 뒤 기록하고, 기록이 실패하면 error 로그만 남긴다(이미 끝난 작업을 되돌리지 않는다).
- 실패한 작업(없는 대상, 환불 실패 등)은 기록하지 않는다.
- 초대 발급·취소(`createdBy`·`revokedBy`), 후기 복구(`moderationLog`), legal hold(`legalHoldUpdatedBy`)는 각 문서에 이미 처리자를 남기므로 이 기록 대상이 아니다.
- 조회: `GET /admin/audit-logs`는 `createdAt` 내림차순 최근 100건을 돌려준다. 단일 필드 정렬이라 복합 인덱스가 필요 없다. seller 앱 `/admin/audit`("기록" 탭)이 읽기 전용으로 보여 준다.
- 보관 기간은 아직 정하지 않았다(파기 cron 대상 아님).
- 직접 증거: `apps/api/src/admin/admin-audit.spec.ts`, `apps/api/src/common/audit/audit.service.spec.ts`, `admin-privileged-mutation.spec.ts`의 지급 transaction 기록 검사

## 11. 현재 알려진 구조적 제한

- admin 주문 목록: 커서 이어받기(기본 50·상한 100), 정렬은 최신순 고정
- admin 정산 목록: 커서 이어받기(기본 100·상한 500), 합계는 summary(최대 20,000건 스캔)
- driver 목록: 커서 이어받기(기본 100·상한 200), status는 읽은 쪽 안에서 메모리 필터
- consumer 목록: 건수 상한·이어받기 없이 전량 read(최신순)
- admin privileged mutation의 서버 authorization + side-effect 0은 `apps/api/src/admin/admin-privileged-mutation.spec.ts`로 `IMPLEMENTATION_PROVEN`
- admin settlement 지급 전이는 `apps/api/src/admin/admin-privileged-mutation.spec.ts`로 `IMPLEMENTATION_PROVEN`
- admin 강제 환불은 `apps/api/src/admin/admin.service.spec.ts`·`apps/api/src/admin/admin-legacy-refund-occ-retry.spec.ts` 직접 proof로 `ADMIN-FORCE-REFUND-CONSISTENCY`가 `IMPLEMENTATION_PROVEN`
- store 수수료 설정은 settlement 생성에 반영된다(가게 요율 우선, 없으면 `PLATFORM_FEE_RATE`, 2026-10-21)
- driver 관리자 승인 게이트는 `AUTH-DRIVER-APPROVAL-AND-SESSION-REVOCATION` 해결 전 `VERIFIED`가 아님
- 사용자/driver `suspended` flag의 기존 세션 enforcement는 같은 auth P0 해결 전 `VERIFIED`가 아님
- 어드민 행동 기록은 10절 표의 작업만 다룬다. 판매자 겸용 엔드포인트(상품·회차·주문 상태 변경)에서 admin이 한 행동과 품종 등록·수정은 기록하지 않는다.

이 제한을 해소할 필요가 생기면 `docs/BACKLOG.md`에 현재 작업으로 승격한 뒤 별도 설계를 수행한다.

## 12. 검증 원칙

admin 변경 시 최소 확인:

- `apps/api/src/admin/admin.controller.ts`
- `apps/api/src/admin/admin.service.ts`
- `apps/api/src/admin/dto/admin.dto.ts`
- `apps/api/src/common/guards/roles.guard.ts`
- `apps/seller/src/app/admin/**`
- `apps/seller/src/hooks/useAdmin.ts`
- auth/orders/payments/settlements 관련 spec
- `RoundOrderLifecycleService`와 `OrderCapacityService`
- paid redelivery charge refund path
- 관련 unit/API E2E/Playwright

admin role boundary는 UI redirect만으로 `VERIFIED` 처리하지 않는다. 실제 HTTP 경계에서 unauthenticated 401, consumer/seller/driver 403, admin 허용과 거부 side-effect 0을 직접 고정한다.

환불처럼 금전·주문·capacity·정산을 함께 변경하는 작업은 provider 환불 성공만으로 완료 판정하지 않는다. 모든 local side effect와 실패 재시도·race를 직접 검증한다.

settlement 지급처럼 금전 상태를 변경하는 admin mutation은 정상·잘못된 상태·동시 요청을 직접 회귀한다.

승인·정지처럼 권한 수명주기에 영향을 주는 변경은 admin endpoint의 Firestore write 성공만 검사하지 않고 auth register/login/refresh/custom-token 및 실제 접근 차단까지 검증한다.

실제 환불·계정 권한 변경·운영 데이터 변경은 문서 정합성 검토 범위에서 실행하지 않는다.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-24 | "처리할 일" 조회(§2A `GET /admin/work-queue`)와 주문 검색(§5 `POST /admin/orders/search`) 추가 |
| 2026-10-24 | 코드 대조: 소비자 목록 허용 필드·탈퇴 제외, 정지 대상 제한·자기 정지 400(#578·#594), 정산 지급의 주문 보류 409(#603), 정산 날짜 `YYYY-MM-DD`·배너 URL 제약(#578), 후기·입점 문의 관리 경로(#555·#590) 반영 |
| 2026-10-23 | 주문·기사 목록 커서 이어받기, 치운 판매자 숨김·주문 차단과 복구 상태(#593)를 §3·§5·§7·§11에 반영 |
| 2026-10-21 | 관리자 배송 후 환불(§5) endpoint와 행동 기록 `admin.order.post_delivery_refunded` 추가. 지급 뒤 환불의 회수 완료는 운영 기록(`SETTLEMENT_RECOVERY_REQUIRED`) 닫기로 처리 |
| 2026-10-21 | 운영 판매자 가입을 초대 링크 → 카카오 로그인으로 결정(`kakao-login` `inviteToken`), 초대 탭 링크 복사·발급/사용 시각·사용 계정 표시 |
| 2026-10-21 | 어드민 행동 기록(`adminAuditLogs`, `GET /admin/audit-logs`, seller "기록" 탭), 정산 지급 `paidBy`, 정지 사유(`SuspendUserDto.reason`) 추가 |
| 2026-10-18 | 운영 런타임의 이메일 가입 전면 거부로 운영에서는 초대 토큰 가입이 불가함을 명시(발급·목록·취소는 그대로) |
| 2026-09-26 | admin force refund가 `RoundOrderLifecycleService.cancelForRound` + `SettlementsService.cancelSettlement`로 수렴하고 `admin.service.spec.ts`·`admin-legacy-refund-occ-retry.spec.ts`로 직접 증명되어 `ADMIN-FORCE-REFUND-CONSISTENCY` P0 불일치 서술을 proven 계약으로 대체 |
| 2026-09-26 | privileged mutation HTTP authorization과 `markAsPaid` 지급 전이를 `admin-privileged-mutation.spec.ts` 직접 proof로 `IMPLEMENTATION_PROVEN`에 동기화하고, 회차 취소 OCC retry purity를 `round-cancellation-occ-retry.spec.ts`에 연결 |
| 2026-08-24 | admin privileged mutation 서버 authorization과 settlement 지급 상태 전이의 직접 회귀 부재를 `ADMIN-PRIVILEGED-MUTATION-COVERAGE` P0로 분리 |
| 2026-08-24 | 공개 email driver register/login 우회를 driver 승인 P0에 연결 |
| 2026-08-24 | admin force refund가 정상 회차 취소의 재배송비·reservation/counter·settlement 후속효과를 우회하는 구조를 P0 IMPLEMENTATION FINDING으로 정합화 |
| 2026-08-24 | driver 승인 자동 우회와 suspension 기존 세션 revocation을 auth P0와 연결하고 admin write 자체를 권한 enforcement 완료로 보지 않도록 정합화 |
| 2026-08-23 | canonical URL, archive/restore, 현재 정산·드라이버·초대 계약, 위험한 수동 권한 부여 지침을 현행화 |
| 2026-04-23 | banner 관리 추가 |
| 2026-04-03 | driver 관리 추가 |
| 2026-04-01 | 초기 admin 구현 문서화 |
