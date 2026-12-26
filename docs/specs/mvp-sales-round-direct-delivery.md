<!-- Language: ko -->

# MVP 주간 판매 회차·직배송 구현 명세

## 목적

디어오키드 MVP는 기존 택배·거점픽업·공동구매 로직을 유지하면서 `round_direct` 판매 모드에서만 주간 판매 회차와 이천시 직접배송 주문 경로를 사용한다. 이 문서는 `docs/plans/PLAN_mvp_sales_round_direct_delivery.md`, `docs/discussions/DISCUSS_mvp_sales_focus.md`, `docs/CRITICAL_LOGIC.md` #CL-166의 API·화면·보관 계약을 구현 기준으로 고정한다.

## 범위

- `Store.salesMode`가 없거나 `legacy`이면 기존 주문 생성·조회·결제·배송 의미를 유지한다.
- `Store.salesMode === 'round_direct'`인 디어오키드 소비자 화면에서만 회차 상품, 단일 장바구니, 단일 결제, 화요일 직접배송 흐름을 노출한다.
- 기존 주문 데이터는 새 구조로 일괄 변환하지 않고 조회 계층에서 주문 상품 1개로 정규화한다.
- 당근 비즈니스는 유입 채널로만 사용하며 주문·결제·배송 상태의 정본은 그린러브에 둔다.

## 도메인 데이터 계약

### `saleRounds`

- 한 주의 판매·경매·배송 운영 단위다.
- 상태는 `DRAFT → SCHEDULED → OPEN → CLOSED → COMPLETED` 순서이며 대표자 취소는 `CANCELLED`로 기록한다.
- 필수 필드는 `storeId`, `status`, `name`, 주문 시작·마감 시각, 경매일, 배송 시작·종료 시각, 활성 배송 지역, 배송지 한도, 상품 수량 한도, 주문·예약 집계다.
- 주문 마감 시각 또는 배송지·상품 한도 중 먼저 도달한 조건에 따라 `CLOSED`로 전환한다.
- 상태 전환은 `DRAFT → SCHEDULED → OPEN → CLOSED → COMPLETED` 순서만 허용하며 역전이나 단계 건너뛰기를 거부한다.
- 수동 `SCHEDULED → OPEN`과 주문 예약은 `orderOpenAt <= now < orderCloseAt`인 authoritative
  schedule window를 함께 확인한다. 저장된 `OPEN` 상태만으로 시작 전 주문을 허용하지 않는다.
- `DRAFT|SCHEDULED` 회차 편집은 실제 write transaction에서 fresh status를 재확인하고, live
  reservation·ordered item을 삭제하거나 가격·상품·한도 snapshot을 혼합하지 않는다.
- `DELIVERY_HELD` 또는 그 밖의 미완료 주문이 남아 있으면 `COMPLETED` 전환을 거부한다. 끝난 주문은 `DELIVERED|REVIEWED|CANCELLED|CLOSED_UNDELIVERED`(고객 사유 종결)이며, 회차 취소는 `CLOSED_UNDELIVERED` 주문을 환불하지 않고 건너뛴다.
- 판매자는 자신이 소유한 스토어 회차만 변경할 수 있고 관리자는 이 소유권 검사에서 예외다.
- 판매자 회차 목록·상세 조회도 스토어 `ownerId`를 서버에서 확인하며, 역할만으로 다른 스토어 회차를 읽을 수 없다.
- 결제 주문이 있는 회차 취소는 결제별 환불을 성공시킨 뒤 `CANCELLED`로 확정하며 중복 취소는 환불을 다시 적용하지 않는다.
- 회차 취소의 `CANCELLING` 작업은 owner·lease·expiry와 stale worker fencing을 가져야 하며,
  process interruption 뒤 안전하게 인수·재개하거나 deterministic recovery로 닫혀야 한다.
- 용량 때문에 자동 마감된 회차는 주문 마감 전 한도가 반환되면 `OPEN`으로 복귀한다. 일정 종료·수동 마감 회차는 자동 재개하지 않는다.
- Firestore `Timestamp`는 API에서 ISO8601 문자열로 반환하고 회차 목록은 정규화된 시각 기준 최신순으로 정렬한다.
- 회차 생성·수정의 일정 시각(`orderOpenAt`·`orderCloseAt`·`auctionAt`·`deliveryStartAt`·`deliveryEndAt`)은 시차(`Z` 또는 `±hh:mm`)가 있는 ISO8601만 받는다. 시차 없는 시각은 서버 시간대로 해석돼 일정이 어긋나므로 `400`이다.

위 회차 atomicity·recovery 항목은 current contract이며, #66에서 fresh edit gate,
pre-open reservation gate, cancellation recovery/fencing의 구현과 직접 proof가
`IMPLEMENTATION_PROVEN`으로 accepted되었다. PR #70 publication 후 현재 live `main`은
`fe5e680fa58c8b3af5e508d07115bb8ab9df272a`이다. 이 상태는 exact-release Preview/browser/runtime
proof나 production deployment·activation·first live round를 의미하지 않으며, 해당 gate는
`docs/BACKLOG.md`에서 별도로 판정한다.

### `saleRoundItems`

- 회차에 포함된 상품 항목이며 상품 원본을 복제하지 않는다.
- 필수 필드는 `roundId`, `productId`, 상품명·대표 이미지 스냅샷, 회차 가격, 회차별 판매 한도, 노출 순서, 예약·주문 수량이다.
- 상품 원본 또는 다음 회차 가격이 바뀌어도 과거 주문 스냅샷과 환불 기준 금액은 바뀌지 않는다.
- 선택 필드 `roundNote`(이번 회차 한마디, 80자)는 앞뒤 공백을 걷고 글이 남을 때만 저장하고 공개 회차 상세·목록 품목에 담는다. 회차 복사는 한마디를 옮기지 않는다(상품 등록·상세페이지 개편 T1, `docs/specs/frontend/product-registration-restructure-plan.md`).
- 공개 회차 상세는 결제 대기 예약(15분)과 주문 수량의 합이 회차별 판매 한도에 닿은 `ACTIVE` 상품을 `SOLD_OUT`으로 계산해 보여 주며 저장하지 않는다. 예약이 풀리면 다음 조회에서 다시 `ACTIVE`가 되고, 예약·주문 수량 자체는 공개하지 않는다. 주문·예약 검증은 이 표시와 별개로 서버가 다시 판정한다.
- 공개 회차 목록 `GET /stores/:storeId/sale-rounds/public?include=items&past=N`은 판매 예정·판매 중 회차 전부와 최신 마감·완료 회차 N개(기본 3, 최대 10)를 상품까지 한 번에 준다. 공개 회차 경로(목록 두 가지와 상세의 직전 회차 판정)는 저장 상태 `SCHEDULED`·`OPEN` 회차를 모두 읽고, `CLOSED`·`COMPLETED` 회차는 `schedule.orderOpenAt`이 늦은 순으로 30개(`PUBLIC_PAST_ROUND_READ_LIMIT`)까지만 읽는다(색인 `saleRounds(storeId, status, schedule.orderOpenAt desc)`, 2026-11-28 야간 감사 AUTHZ-3·PERF). 옵션 없는 목록도 지난 회차는 최신 30개까지만 담는다. 상세의 직전 회차 판정은 그 회차보다 주문 시작이 이른 지난 회차만 읽으므로 오래된 회차에서도 직전 회차를 찾는다. 이 정렬·비교가 문자열 기준이라 회차 일정 시각은 저장 때 UTC ISO(`...Z`)로 맞춘다(`toUtcSchedule`). 회차별 내용은 공개 회차 상세와 같다. 옵션 없는 목록(상품 없는 요약 전부)과 상세 경로는 그대로 둔다. 소비자 앱은 지난 회차를 최신 2개만 보여 주고, 그 밖의 회차로 들어온 상품 링크는 상세 경로로 그 회차만 읽는다.

### `checkoutReservations`

- 고객이 결제를 시작할 때 배송지 1곳과 주문 상품 수량 합계를 15분간 임시 확보한다.
- 장바구니 단계에는 적용하지 않고 결제 시도에만 적용한다.
- 상태는 `HELD`, `CONSUMED`, `RELEASED`, `EXPIRED`를 사용한다.
- 결제 실패, 고객 취소, 만료 시 확보량을 즉시 반환한다.
- 결제 성공은 `HELD → CONSUMED`로 예약·주문 카운터를 한 번만 이동한다. 실패·시간 초과는 `HELD` 카운터를, 결제 후 취소는 `CONSUMED` 카운터를 각각 한 번만 반환한다.
- 같은 `roundItemId`를 한 요청에 두 번 제출하면 합산하지 않고 잘못된 요청으로 거부한다.
- 같은 고객이 같은 회차에서 동시에 가질 수 있는 만료 전 `HELD` 예약은 3건이다(`MAX_ACTIVE_CHECKOUT_HOLDS_PER_USER_ROUND`, 4번째는 409).
- 같은 고객이 같은 회차에서 결제 없이 만료된 예약이 3번 쌓이면 마지막 만료부터 1시간 동안 새 예약을 409로 거절한다(2026-12-25 사용자 결정, 세부는 `docs/specs/api/orders.md` §5).
- 1인 상한(#546): 같은 고객·회차·품목의 만료 전 `HELD`와 `CONSUMED` 예약 수량 합이 상한을 넘으면 409로 거부한다. 상한은 회차 품목 `maxQuantityPerCustomer`(1 이상 정수), 없으면 품목 판매 한도의 절반 올림(최소 1)이다(`apps/api/src/orders/order-capacity.service.ts` `resolvePerCustomerItemLimit`). 결제 재시도 때 이전 `HELD` 예약도 합산되므로 만료(15분) 전에는 재시도가 이 409를 받을 수 있다.
- 15분 이후 늦은 결제가 확인되면 서버가 회차 상태와 한도, 이미 결제한 수량과 합친 1인 상한, 그 주문 뒤에 같은 상품을 다시 사서 결제했는지를 재검증하고, 수용 불가 시 포트원 취소 API로 전액 환불한다.

### `orders`

- 신규 회차 주문은 `schemaVersion: 2`, `roundId`, 주문 상품 스냅샷 배열, 유입 스냅샷, 배송 연락용 전화번호를 가진다.
- 상품 옵션(화분 등, 2026-10-23 운영 켜짐 `POT-OPTION-SHEET-PROD-ENABLE`): 상품에 `options`가 있으면 요청 품목은 묶음마다 하나씩 골라야 한다(고르지 않았거나 일부만 골랐으면 400, 2026-10-24 결정으로 화분 옵션 필수). 결제 예약과 장바구니 확인(`POST /stores/:storeId/orders/validate-cart`)이 같은 판정을 쓴다. 고른 선택지의 `priceDelta`를 회차 단가에 더해 주문 상품 스냅샷 `selectedOptions`(묶음·선택지·금액. `text`는 2026-10-30 전 주문의 상품별 문구에만 있다)와 `unitPrice`·`subtotalAmount`에 남긴다. 옵션이 없는 상품은 옵션 없이 회차 단가로 받는다(`apps/api/src/orders/_lib/round-order-extras.ts` `resolveSelectedOptions`, `round-order-create.service.ts`·`orders-create.service.ts` `validateCart`). 소비자 앱의 바로 담기(홈·찜·장바구니 추천·다시 주문)는 담기 전에 공개 상품 조회로 옵션 여부를 확인해 옵션 상품은 상품 화면의 옵션 시트로 보낸다(`apps/consumer/src/lib/round-quick-add-options.ts`). 재고 품목(`optionStocks`)에 연결된 선택지는 스냅샷에 `stockId`를 남기고, 결제 예약이 회차 한도·1인 상한 확인 뒤 옵션 재고도 같은 `HELD`/`CONSUMED` 전이로 잡고 돌려준다. 부족하면 409, 늦은 결제에서 부족하면 회차 한도 마감과 같이 환불한다(#636, `order-capacity.service.ts`, BACKLOG `POT-OPTION-STOCK`).
- 포장 라벨(2026-10-30 결정, BACKLOG `POT-TOPPER-PACKAGE-LABEL`): 회차 주문은 화분 포장 겉면에 붙일 라벨 문구를 주문마다 하나 받는다(무료, 한 줄 20자 `PACKAGE_LABEL_MAX_LENGTH`). 선물(`gift`)이면 보내는 분 이름이 라벨 문구이고 요청에 `packageLabel`을 따로 보내면 400이다. 선물이 아니면 요청의 `packageLabel`을 한 줄로 정리해 쓰고, 비면 라벨 없음이다. 20자를 넘으면 잘라 내지 않고 400이다(보내는 분 이름도 같다). 값이 있으면 주문서 `packageLabel`에 남기고 판매자 주문 상세에 보인다(`resolvePackageLabel`, `seller-order-read-model.ts`). 축하 문구는 자유 입력이 아니라 미리 출력한 토퍼 옵션 선택지로 고른다. 상품 선택지의 `needsText`와 품목별 `optionText`는 2026-10-30에 없앴다. 옛 앱이 보낸 `optionText`는 받기만 하고 쓰지 않는다.
- 주문 전체는 하나의 배송 상태로 관리하며 `DELIVERY_HELD`는 `PREPARING` 또는 `DELIVERING`에서 진입한다.
- 배송 보류에는 발생 시각, 사유, 고객 책임 여부, 재배송비, 다음 안내 예정일, 연락 이력을 기록한다.
- 스토어 소유자 또는 담당 기사만 배송 보류를 만들 수 있다. 보류 진입과 `PREPARING`·`DELIVERING`·`CANCELLED` 해소는 주문 변경과 같은 트랜잭션에서 `heldOrderCount`를 증감한다.
- 고객은 주문 마감 전까지 MY에서 직접 취소할 수 있고, 취소 완료 시 회차 한도를 복구한다. 결제가 확인된 주문의 직접 취소도 `ORDER_CANCELLED` 거래성 알림을 보낸다.
- 주문 마감 후 고객 직접 취소는 막고 대표자가 매입 여부와 상품 상태를 확인해 처리한다. 소비자 주문 상세는 주문 조회의 `canCancel`이 참일 때만 취소 버튼을 보이고, 마감된 결제 완료 주문에는 버튼 대신 직접 취소할 수 없다는 안내와 전화 문의를 보인다. `canCancel`이 없으면(예전 API·회차 읽기 실패) `canChangeDeliveryInfo`와 공개 회차의 주문 마감 시각으로 정하고, 둘 다 알 수 없으면 버튼을 두고 서버가 판정한다.
- 고객 사유 종결(환불 없음, 2026-11-13 사용자 결정, **배포 전 법무 검토 필요**): 회차 직배송 주문이 고객 책임 보류(기상·상품 파손 제외)로 `DELIVERY_HELD` 또는 재배송비 결제 대기 `PREPARING`일 때, 손님이 수령을 거부했으면(`RECEIPT_REFUSED`) 바로, 그 밖에는 재배송비 결제 기한(보류일 서울 날짜 + 3일 끝)이 지난 보류일 + 4일 00:00(서울)부터 판매자(스토어 소유자)·관리자가 수동으로 `CLOSED_UNDELIVERED`로 종결할 수 있다(`POST /stores/:storeId/orders/:orderId/customer-fault-closure`, 손님과 연락한 메모 필수). 취소가 진행 중이거나 현재 보류의 재배송비가 `PAID`이거나 결제 시작 24시간 이내 `PENDING`이면 거절하고, 결제 연결 손상·`MISMATCHED`·`REFUNDED`는 운영 확인 대상으로 거절한다. 한 트랜잭션에서 주문 상태·보류 해소·`customerFaultClosure` 기록·`heldOrderCount -1`(정확히 한 번)을 쓰고, 환불과 회차 수량·재고 반환은 하지 않는다. 커밋 뒤 배송 완료처럼 정산을 만든다(`completedStatus=CLOSED_UNDELIVERED`, 멱등). 재요청은 정산만 맞추고, `CLOSED_UNDELIVERED`에서 나가는 전이는 없으며 일반 상태 변경으로는 이 상태에 갈 수 없다. 종결 뒤 늦은 재배송비 결제는 "필요 없어진 결제"로 자동 환불된다. 손님 알림톡은 보내지 않고(`ORDER_CANCELLED`는 환불 안내라 맞지 않음, 새 템플릿은 외부 승인 필요) 주문 상세 화면에서 안내한다. 판매자 연락 메모·처리자는 손님 응답에 싣지 않는다(`apps/api/src/orders/customer-fault-closure.service.ts`, 기한 계산 `packages/shared/src/customer-fault-closure.ts`). 약관 개정안 초안은 운영 런북 §6.4(법무 검토 전, 미게시)에 있다.
- 소비자는 본인 주문, 판매자는 소유 스토어 주문, 기사는 자신에게 배정된 주문과 아직 아무도 맡지 않은 수거 대기 주문을 조회한다. 맡지 않은 주문은 받는 분 이름·상세 주소 없이 동 단위 지역만 본다(2026-12-02 사용자 결정, `docs/specs/api/orders.md` §7). 관리자는 운영 권한으로 조회할 수 있다.
- 취소는 외부 환불 claim과 로컬 `LOCAL_PENDING|LOCAL_FAILED` 상태를 분리한다. 외부 환불 성공 뒤 로컬 정리가 실패해도 재시도에서 환불을 중복 호출하지 않는다.

### `orderCharges`

- 고객 사유 첫 배송 실패 후 1회 유료 재배송비 결제를 관리한다.
- 재배송비 결제는 주문 본 결제와 분리하고, 같은 사유에 대해 중복 청구되지 않도록 멱등 키를 사용한다.
- 재배송비 생성은 주문자 본인만 허용하며 멱등 식별자는 스토어·주문·주문자·요청 키 범위로 고정한다.
- 유료 재배송까지 실패하면 자동 환불 판단을 하지 않고 `operationIssues`로 이관한다.

### `operationIssues`

- 결제 재조회 실패, 자동 환불 실패, 알림톡·문자 최종 실패, 유료 재배송 실패 같은 수동 조치 대상을 관리한다.
- 같은 원인의 예외는 멱등 키로 하나의 열린 항목에 합친다.
- 해결된 같은 원인이 재발하면 최신 안전 스냅샷을 병합하고 항목을 다시 연다.
- 예외 유형별 허용 action만 실행하며, 동시 조치는 claim을 획득한 한 요청만 외부 동작을 수행한다.
- 조치 실행 전 최신 결제·주문 상태를 다시 검증하고, 담당자·시각·결과·실패 사유를 감사 기록으로 남긴다.
- 목록 응답은 안전한 필드만 싣는다. 기록 제목 `title`(코드가 정한 고정 문구)과, 가게 목록의 열린 기록에는 주문번호 `orderNumber`도 싣는다(2026-12-25). `CUSTOMER_NOTICE_FAILED`는 경우(모두 실패·보냈는지 모름·전달되지 않음)마다 할 일이 달라 고정 본문 `message`도 싣고, 판매자 앱은 이 제목·본문을 고정 설명보다 먼저 쓰며 문자 재발송 앞에 알리고 전송 내역을 먼저 보라고 알린다. 판매자 앱은 모르는 종류의 기록도 버리지 않고 "확인이 필요한 기록"으로 제목·주문번호와 함께 보이며, 조치·닫기 버튼은 아는 종류에만 둔다. 형식이 깨진 열린 기록은 "운영 기록 n건을 읽지 못했어요"로 센다(`apps/seller/src/app/orders/[id]/operation-issues.ts`).
- 자동으로 닫히지 않는 기록은 사람이 메모와 함께 닫는다(#510). `POST /stores/:storeId/operation-issues/:issueId/resolve`에 `{ memo }`를 보내며, 메모는 공백만이 아닌 1~200자 한 줄(줄바꿈·제어문자 불가)이다. 판매자는 자기 가게 기록만, 관리자는 모든 가게 기록을 닫는다. `PROVIDER_REVERSAL_DETECTED`(정산 보류를 푸는 기록)와 `AUTO_REFUND_FAILED`·`FINALIZATION_REFUND_FAILED`·`ORDER_CANCELLATION_STALLED`(고객 환불 미확정 기록)는 관리자만 닫고 판매자는 403이다. 닫으면 `status: RESOLVED`(`DISMISSED`는 쓰지 않는다)와 `resolution { method: MANUAL, actorId, actorRole, memo, resolvedAt }`을 기록하고 `resolutionHistory`에 덧붙인다. 이미 닫힌 기록은 그대로 돌려주고, 환불 재시도·문자 재발송 claim이 유효하면 409로 거부한다. 같은 원인이 다시 생겨 기록이 열리면 `resolution`은 비우고 `resolutionHistory`는 남긴다(`apps/api/src/operations/operations.service.ts` `resolveIssueForStore`, `operations-manual-resolve.spec.ts`).
- lease 만료 뒤 새 claimant가 생길 수 있는 action은 외부 환불·문자 호출 직전과 성공·실패
  기록에서 fresh owner token을 확인해, stale worker가 외부 side effect·claim clear·최신
  claim·status·audit를 수행하거나 덮지 못하게 한다.
- 이 fresh-token fencing은 `apps/api/src/operations/operations-action-claim-lease-expiry.spec.ts`가
  lease 만료 takeover(RETRY_REFUND·RESEND_SMS), stale success, stale failure를 직접 고정한다.
  `apps/api/src/operations/operations-action-claim-occ-retry.spec.ts`가 aborted owner와 정상 동시
  claim을 함께 고정한다.

## API 계약

### 공개 소비자 API

- 현재·지난 회차 조회는 `OPEN`, `SCHEDULED`, `CLOSED`, `COMPLETED` 중 소비자 노출 가능한 회차와 회차 상품을 반환한다.
- 상품 상세는 `round` 파라미터가 있으면 해당 회차 상품과 구매 가능 상태를 함께 반환한다.
- 장바구니 검증 API는 회차 상태, 가격, 판매 가능 수량, 이천시 배송 가능 여부를 서버 기준으로 재검증한다.
- 주문 생성 API는 같은 회차의 주문 상품 배열, 배송 주소, 배송 연락용 전화번호, 유입 값을 받는다. 손님이 온 곳(`acquisition.source`)은
  `carrot`·`instagram`·`kakao`·`direct`·`unknown`이고 그 밖의 값은 400이다(`docs/specs/api/orders.md` §5). Pilot은
  `MARKETING_NOT_USED_IN_PILOT`이므로 마케팅 동의 field를 이 계약의 사용 범위로 정의하지 않는다.
- 배송 연락용 전화번호는 휴대폰 번호(`01[016789]`로 시작하는 10~11자리, `+82` 허용)만 받고 `010-1234-5678` 꼴로 맞춰 저장한다. 집 전화·자릿수가 맞지 않는 번호는 예약 전에 `400`으로 거절한다(2026-10-10 결정, `apps/api/src/orders/_lib/korean-mobile-phone.ts`). 소비자 회차 결제 화면도 같은 규칙으로 결제 버튼을 막고, 칸을 벗어나면 같은 안내 문구를 보여 준다(`apps/consumer/src/lib/korean-mobile-phone.ts`). 서버 검사가 최종 기준이다.
- `round_direct` 스토어는 회차 필드 누락 시 legacy 주문 생성으로 우회하지 않는다. 배송 주소는 문자열 포함 여부가 아니라 주소 선두의 이천시 행정구역 경계로 판정한다.
- 고객 취소 API는 주문 마감 전 주문만 허용하고 결제 환불과 한도 반환을 함께 수행한다.
- 주문 상품 응답 금액 필드는 `subtotalAmount`가 정본이다. 기존 `lineAmount` 저장 데이터는 조회 시 `subtotalAmount`로 변환하고 `lineAmount`는 응답에서 제거한다.

### 셀러 API

- 셀러는 회차 목록 조회, 회차 생성·수정, 이전 회차 복사, 상태 전환, 공유 링크 조회를 수행한다.
- 셀러 회차 목록은 공개 목록과 같은 자동 상태 계산(주문 시작·마감 시각, 한도)을 반영해 보여 주고 저장하지 않는다.
- 회차 편집은 주문 기간, 경매일, 배송 시간, 활성 배송 지역, 배송지 한도, 상품 수량 한도, 포함 상품과 회차 가격을 한 요청 단위로 검증한다.
- 회차 수정 요청(`PATCH /stores/:storeId/sale-rounds/:roundId`)은 선택 칸 `expectedUpdatedAt`(편집 화면이 읽은 회차의 `updatedAt`)을 받는다. 지금 저장된 값과 다르면 아무것도 바꾸지 않고 409로 알리고, 칸이 없으면 비교하지 않는다. 판매자 회차 상세는 이 칸을 늘 보내므로 API를 먼저 배포한다.
- 회차 완료 전환은 배송 보류 주문이 없는지 확인한다.
- `확인 필요` API는 결제 재조회, 환불 재시도, 문자 재발송, 고객 전화 연결 기록, 수동 해결 처리를 제공한다.

### 드라이버 API

- 직접배송 대상 주문만 보드에 노출한다.
- 배정 전(맡을 수 있는) 주문에는 받는 분 이름·기본 주소·상세 주소를 싣지 않고 동 단위 지역과 소수 둘째 자리로 반올림한 좌표만 싣는다. 배정된 기사에게는 전체 주소와 이름이 보인다(2026-12-02 사용자 결정, 필드는 `docs/specs/api/orders.md` §7).
- 기사 앱의 "여러 주문 한 번에 배송 시작"은 내 수거와 미배정(`assignedToMe: false`) 회차 직배송 `PREPARING` 주문을 고를 수 있고, 배송일이 오늘(서울 날짜)인 주문만 미리 고른다. 배정 여부를 모르는 주문, 결제 확인 전 주문, 처리 중인 사진이 있는 주문은 고를 수 없다. 서버에는 한 건씩 시작할 때와 같은 요청을 주문마다 차례로 보낸다(2026-12-24 사용자 결정 Q54·Q55, `apps/driver/src/app/board/_lib/batch-pickup.ts`).
- 배송 완료 전 사진 업로드를 요구하며 클라이언트가 Firebase Storage에 직접 쓰지 않는다.
- 기사 앱은 "사진을 등록하고 배송 완료"를 누르면 사진을 먼저 휴대폰 대기열(IndexedDB)에 저장하고, 보내기·재시도·로그인 만료 처리는 대기열 실행기 하나가 맡는다(`apps/driver/src/app/board/[orderId]/photo/pending-photo-runner.ts`).
  - 앱이 꺼지거나 로그인이 만료돼도 사진이 남고, 같은 기사로 다시 열면 이어서 올린다. 저장한 지 12시간이 지나거나 로그아웃하면 지운다. 주소·받는 분·토큰은 저장하지 않는다.
  - 주문 하나에 사진 하나만 둔다. 저장은 비었을 때만 하고, 대기열을 바꾸거나 지우는 것은 주문과 멱등 키가 모두 같은 사진에만 한다. 먼저 보낸 요청의 늦은 결과나 다른 탭이 새 사진을 지우거나 덮지 않는다.
  - 주문이 보류·수거 대기로 돌아가면 기다리던 사진을 지우되, 지우기 직전에 주문을 서버에서 다시 읽어 확인한다. 화면에 있던 목록·상세는 근거로 쓰지 않고, 확인하지 못하면 사진을 남긴다.
  - 사진에는 찍은 때와 그때 알던 보류 표시를 함께 저장한다. 찍을 때 보류 이력을 몰랐으면(신호 없이 연 주문·앨범의 예전 사진) 보내기 전에 서버에서 읽어, 보류 전에 찍은 사진이면 보내지 않고 다시 찍게 한다. 보류 이력을 읽지 못하면 보내지 않고 기다린다. 찍은 때를 모르는 이전 항목은 보류 이력이 없을 때만 보낸다.
  - 한 사진은 멱등 키 하나와 같은 바이트로만 보낸다. 완료는 서버가 `DELIVERED`를 확인해 준 응답으로만 판정하므로 두 번 누르거나 다시 보내도 완료는 한 번이다.
  - 결과를 기다리지 않고 다른 화면으로 갈 수 있다. 완료와 실패는 보고 있는 화면을 바꾸지 않고 알림으로 알리고, 그 주문의 촬영 화면에 머물러 있을 때만 배송 중 목록으로 옮긴다.
  - 대기열을 읽지 못한 것은 빈 것으로 보지 않는다. 목록·지도·상세는 마지막으로 알던 상태를 두고 다시 읽는다.
  - 휴대폰 저장소를 쓸 수 없으면 사진을 앱 메모리에만 두고 앱을 닫지 말라고 알린다.
- 기사 앱은 배송 목록 → 주문 상세 → 촬영 화면을 서버 이동 없이 앱 안에서 연다(목록 주소에 `#order=…&photo=1` 해시만 더하고, 뒤로 가기로 하나씩 닫힌다). 신호가 없어도 브라우저 오류 화면으로 바뀌지 않는다(`apps/driver/src/app/board/_lib/in-place-navigation.tsx`).
  - 내가 배송 중인 회차 주문은 상세 조회 전에 목록에서 받아 둔 정보로 먼저 연다. 이 정보는 휴대폰에 저장하지 않고, 조회가 끝날 때까지 상태 변경을 막는다.
  - 최신 조회가 신호 때문에 실패해도 촬영은 할 수 있다. 서버가 사진을 받을 때 상태와 보류를 다시 확인한다.
  - 배송 목록·주문 상세·지도·촬영 화면은 다른 앱에 다녀오면 다시 읽는다. 배송 중이 아닌 주문(보류 등)의 촬영 화면은 찍기 전에 까닭을 보이고 주문 화면으로 보낸다.
  - 촬영 화면은 앱 안 카메라, 카메라 앱(플래시), 앨범에서 고르기를 따로 둔다. 셋 다 JPEG만 받는다.
- 배송 보류는 사유, 고객 책임 여부, 다음 연락·배송 예정일과 함께 기록한다.

### 결제·알림 API

- 포트원 웹훅은 주문 확정, 한도 소비, 알림 발송을 각각 멱등 처리한다.
- 웹훅은 raw body, 서명, timestamp, webhook id, Secret이 모두 있을 때만 상수 시간 서명 비교를 수행하며 누락·오래된 요청은 닫힌 방식으로 거부한다.
- 결제 타임아웃은 포트원 상태를 서버에서 재조회한 뒤 주문 확정, 예약 반환, 한도 재확보 또는 자동 환불 중 하나로 닫는다.
- 알림톡은 최대 3회 재시도하고 실패 시 같은 내용을 문자로 대체한다.
- 알림 기록의 채널과 시도 횟수는 실제 성공한 채널 결과를 사용하며, 거래 알림은 사용자 프로필보다 주문의 배송 연락처를 우선한다.
- 운영 문자 재발송은 알림톡 성공으로 기록하지 않고 별도 SMS 1회 결과로 감사 기록한다.
- 문자 대체도 실패한 경우에만 주문 상태를 유지한 채 `operationIssues`에 `고객 안내 실패`를 만든다.

## 소비자 화면 계약

- 홈은 현재 회차, 주문 마감, `화요일 오전 9시까지 문 앞 배송`, 지난 회차 순으로 구성한다.
- 회차를 보이는 화면은 새로고침 없이 상태를 따라간다(`apps/consumer/src/hooks/useSaleRounds.ts`). 예정인지는 서버 상태로만 정하고 기기 시각으로 바꾸지 않는다. 화면이 보이는 동안만 다시 읽는다: 주문 시작·마감 1초 뒤, 예정 회차는 시작 5분 전부터 30초마다, 시각이 지났는데 서버가 아직 이전 상태면 2·4·8·15초로 늘린 뒤 바뀔 때까지 15초마다, 자리가 모두 찬 회차(`closeReason: CAPACITY`, 마감 시각 전)나 품절 상품이 있는 회차는 1분마다. 모두 0~3초를 흩뿌린다. 화면에 돌아왔을 때 읽은 지 30초가 지났으면 바로 읽는다. 저절로 읽다 실패하면 보이던 내용을 두고 다음 때에 다시 읽는다.
- 회차의 때는 `roundPhase`(`apps/consumer/src/lib/round-schedule-label.ts`) 하나가 정하고 홈·상품·상품 탭·검색·장바구니·결제의 안내가 이 판정을 쓴다: 판매 예정 / 판매 중 / 자리가 모두 참 / 주문 마감 / 배송 끝.
  - 자리가 모두 참은 `CLOSED`이고 `closeReason`이 `CAPACITY`이며 주문 마감 시각 전인 때다. "마감"이라고 하지 않고 "지금은 자리가 모두 찼어요"와 "결제하지 않은 자리가 나오면 다시 열려요. 이 화면이 저절로 바뀌어요."를 보이며 구매 버튼은 "자리가 찼어요"로 끈다. 장바구니와 결제는 담은 상품이 남아 있다고 말하고 "다시 확인"을 둔다. 자리가 나면 새로고침 없이 상품을 다시 확인해 결제할 수 있게 한다.
  - 장바구니의 상품 확인이 마감이나 수량 부족으로 거절됐는데 가진 회차 정보는 판매 중이면 회차를 한 번 새로 읽는다. 회차가 끝나지 않은 동안 그렇게 빠진 상품에는 "다시 확인"을 둔다.
  - 결제 화면에서 자리·수량 부족, 1인 상한, 바뀐 상품 정보로 막히면 안내 아래에 장바구니나 상품 화면으로 가는 버튼을 둔다. 장바구니를 연 채 로그인이 끝나면 결제 버튼 자리에 "다시 로그인"을 둔다(마감된 회차 제외).
  - 주문 생성이 회차 때문에 거절되면 결제 화면은 회차를 새로 읽어 자리 참과 마감을 나눠 안내하고, 다시 열려 있으면 결제를 막지 않는다.
  - 상품 화면과 옵션 시트는 수량 옆에 1인 상한을 "한 분당 N개까지"로 적고 그 위로 올리지 못하게 한다. 상한은 서버의 주문 규칙과 같게 읽는다(`apps/consumer/src/lib/round-item-limit.ts`). 이미 산 수량은 합치지 않으며 최종 판단은 서버가 한다.
  - 장바구니는 같은 회차 상품을 한 가지 옵션으로만 담는다. 다른 옵션으로 다시 담으면 담아 둔 옵션이 바뀌고 수량이 더해지므로 담기 전에 확인받는다.
  - 상품 주소의 회차를 읽지 못한 것과 없는 회차를 나눈다. 읽지 못했으면 "다시 시도"를 두고, 없는 상품이라고 하지 않는다.
  - 배송이 끝난 회차에는 "~까지 문 앞 배송"처럼 앞으로 올 일로 읽히는 말을 쓰지 않는다.
  - 다음 회차 알림 신청(`restock-alert`)은 마감·품절 상품에만 둔다. 판매 예정 상품에는 홈과 같은 "주문이 열리면" 안내(`open-alert`)를 둔다.
- 상품 목록은 현재·지난 회차의 호접란만 노출한다.
- 하단 내비게이션은 홈, 상품, 장바구니, MY 네 항목만 둔다.
- 공동구매 직접 진입은 `round_direct`에서 홈으로 돌린다.
- 상품 상세와 결제 직전 화면에는 `경기도 이천시 직접배송`, 마감 시각, 회차 가격, 기상 연기 원칙, 고객 책임 재배송비(10,000원), 청약철회 제한 조건을 명확히 표시한다. 결제 화면은 환불 기한과 미성년자 취소도 함께 알린다.
- Pilot 계약은 결제 화면의 마케팅 수신 동의 UI를 사용하지 않는 것으로 정규화한다(`MARKETING_NOT_USED_IN_PILOT`).
  배송 연락용 전화번호와 마케팅 설정은 별도 의미로 취급한다.
- 주문 목록과 상세는 다중 상품 대표명, 배송 보류, 재배송비 결제, 배송 완료 사진, 마감 전 취소 상태를 표시한다.

## 셀러·드라이버 화면 계약

- 셀러 하단 메뉴에는 주문, 회차, 상품, 준비, 설정을 둔다.
- 회차 목록은 작성 중, 판매 예정, 판매 중, 주문 마감, 배송 완료 상태와 주문·판매 수량을 보여준다. 회차 취소가 멈춘 회차는 카드의 문제 상자 제목이 "회차 취소가 끝나지 않았어요"이고 회차 상세로 보낸다.
- 회차 상세와 준비 물량은 화면이 보이는 동안 1분마다, 화면에 돌아오면 바로 조용히 다시 읽는다. 회차 상세는 저장하지 않은 입력이나 열린 확인창이 있으면 다시 읽지 않는다. 읽지 못하면 이전 값을 그대로 둔다. 구매 목록에는 수량을 읽은 때를 "1월 25일 07:02 기준"처럼 적는다.
- 회차 편집 화면은 이전 회차 복사와 공유 링크 복사를 제공한다. 링크를 올릴 곳(당근·인스타그램·카카오톡 채널, 처음은 당근)을 고르면 그 수단의 대표·상품 링크가 나온다. 수단마다 `utm_source`만 다르고, 저장되는 `carrotLandingUrl`은 그대로다(2026-12-25 사용자 결정 Q115).
- 셀러 주문 상세는 손님이 온 곳을 "온 곳" 한 줄로 보인다. 값이 없거나 모르면 "알 수 없음"이다.
- 셀러 주문 화면은 배송 보류와 확인 필요 건수를 업무 우선순위로 보여준다.
- 드라이버 보드는 직접배송 주문만 다루며, 완료 사진 촬영과 보류 사유 기록을 필수 흐름으로 둔다.

## 보관·보안 계약

- 주문 당시 주소·전화번호는 주문 접근 권한으로 보호하고, 법정 보관 metadata에는 원문 주소·전화번호를 복제하지 않는다. 계약·결제·공급 상태의 목적별 허용 metadata는 `legalOrderRecords`에 5년 보관한다.
- 환불, 분쟁, 고객응대 기록은 `legalDisputeRecords`에 3년 보관한다.
- Pilot 정책은 `MARKETING_NOT_USED_IN_PILOT`이다. 이 명세는 Pilot에서 선택 마케팅 동의의 수집·철회·보관·광고 대상
  선정을 계약하지 않는다. 향후 marketing 활성화는 별도의 product·legal·provider·release authority와 현재 증거로
  다시 판정한다.
- 배송 완료 사진은 비공개 `deliveryPhotos/{orderId}/{photoId}.jpg` 경로에 서버 업로드하고 기본 90일 후 삭제한다.
- 분쟁 중인 기록과 사진은 해결 시까지 보관 연장할 수 있다.
- 법정 보관 컬렉션과 배송 사진 원본은 소비자앱·드라이버앱·일반 셀러 권한에서 직접 접근할 수 없다.
- 각 보관 기록은 파기 예정 시각을 가지며 정기 작업이 만료 기록과 연결 Storage 파일을 영구 삭제한다.
- 정기 파기는 Firestore 쓰기 한도보다 작은 450건 배치로 500건 초과 대상도 반복 처리하며, Storage 삭제가 최종 실패하면 안전한 운영 예외만 남기고 보관 문서는 유지한다.
- `RETENTION_DELETE_FAILED`는 store-scoped route에서 확인할 수 있어야 한다. 배송 사진 보관 기록은
  비-PII `storeId`를 `orderId`·`photoId`와 함께 저장하므로 최종 삭제 실패 issue가 실제 storeId를
  포함해 store-scoped `operationIssues` 목록에 노출된다. admin/technical용 cross-store global
  queue는 아직 계약하지 않으며 `RETENTION-DELETE-ISSUE-ROUTING`에서 별도 추적한다.

## 검증 기준

- `legacy` 스토어의 기존 주문 생성·조회·상태 변경은 회귀하지 않아야 한다.
- `round_direct` 주문은 한 회차의 여러 상품을 한 주문과 한 결제로 묶어야 한다.
- 이천시 밖 주소, 마감 회차, 한도 초과, 가격·수량 변경은 결제 전에 차단하거나 고객 재확인을 요구해야 한다.
- 늦은 결제, 중복 웹훅, 자동 환불 실패, 알림 최종 실패, 배송 보류, 사진 권한은 테스트로 고정해야 한다.
- 모든 구현 Task는 PLAN의 Dependency 순서와 단일 Target 원칙을 따른다.
