<!-- Language: ko -->

# Products API / Domain Spec

> **최종 정합화**: 2026-08-23
> **상태**: Current
> **공통 타입 정본**: `packages/shared/src/product.types.ts`
> **API 정본**: `apps/api/src/products/**`
> **회차 상품 계약**: `docs/specs/mvp-sales-round-direct-delivery.md`

## 1. 범위

`products` 도메인은 legacy 상품 카탈로그, legacy 공동구매 설정, 배송비 설정, 날짜별 legacy 배송 한도를 관리한다.

회차 직배송에서는 원본 `products`를 그대로 주문 계약으로 사용하지 않고 `saleRoundItems`의 회차 가격·수량·상품 snapshot을 추가로 사용한다. 회차 상품 의미는 회차 직배송 spec을 우선한다.

`storeId`는 실제 Firestore 문서 식별자다. 과거 설계 예시의 `'dear-orchid'` 같은 사람이 읽기 쉬운 문자열을 현재 운영 store ID로 가정하지 않는다.

## 2. 현재 Product 공통 타입

```ts
export type Category = 'cut_flower' | 'orchid' | 'foliage'
export type DeliverySize = 'small' | 'medium' | 'large'
export type SaleType = 'normal' | 'group'

export interface Product {
  id: string
  storeId: string
  name: string
  images: string[]
  price: number
  category: Category
  saleType: SaleType
  deliverySize: DeliverySize
  isActive: boolean
  testOnly?: boolean
  createdAt: string
  updatedAt: string

  varietyId?: string
  selection?: Selection
  sellerNote?: string
  content?: GeneratedContent
  sellerOverride?: boolean

  // migration compatibility
  description?: string
  colors?: ColorOption[]

  groupSummary?: {
    currentQuantity: number
    minQuantity: number
    targetQuantity: number
    recruitDeadline: string
  }
}
```

신규 상품은 `selection`/`content` 계열 필드를 지원하며, `description`/`colors`는 구 데이터 호환 필드다. 새 UI나 API를 설계할 때 과거 `description + colors`만 있는 schema를 정본으로 삼지 않는다.

## 3. 선택 정보와 색상

현재 `Selection`:

```ts
interface Selection {
  colors: ColorOption[]
  stemType: '외대' | '쌍대' | '가지' | '3대'
  fragrance: 'none' | 'light' | 'strong'
  bloomCondition: 'bud' | 'half' | 'full'
  bundleUnit: string
  careLevel?: 'easy' | 'normal' | 'hard'
}
```

색상 필터는 신규 `selection.colors`를 우선하고 구버전 `colors`를 fallback으로 읽는다.

현재 `ColorOption`은 초기 13색보다 확장돼 있으며 정확한 union은 `packages/shared/src/product.types.ts`를 사용한다.

## 3.1 품종 도감과 고르는 기준

상품 등록·상세페이지 개편(`docs/specs/frontend/product-registration-restructure-plan.md`) T1에서 더한 선택 필드다. 기존 문서·클라이언트와 호환되며, 화면 사용은 T2~T4가 붙인다.

- **품종 도감(`varieties`):** `intro`(300자), `careGuide { watering?, light?, temperature? }`(항목마다 120자, 모르는 항목은 거부), `occasions`(`VARIETY_OCCASIONS` 목록에서 겹치지 않게). 쓰기는 기존처럼 `admin`만 한다(`POST`/`PATCH /varieties`). `PATCH`에서 `careGuide`는 통째로 바뀐다(보낸 객체가 기존 객체를 대신한다). 보낸 빈 문자열은 그대로 저장된다. 그래서 관리자 도감 화면(판매자 앱 `/admin/varieties`, 개편 T2)은 빈 칸을 빈 문자열로 보내 지우고, `careGuide` 세 칸을 늘 함께 보내며, `occasions`는 빈 배열로 보내 지운다. 읽는 쪽은 빈 문자열·공백만 있는 값을 없는 값으로 본다.
- **고르는 기준(`products.pickCriteria`):** 문자열 배열, 최대 8개, 항목마다 40자, 빈칸·공백만은 거부. 공개 상품 상세·목록 응답에 그대로 담는다(`PUBLIC_PRODUCT_EXTRA_FIELDS`). 기준에 맞는 꽃은 항상 구할 수 있다는 전제라, 기준 미달 처리 필드는 두지 않는다(2026-12-19 사용자 결정).

## 4. Legacy 공동구매 설정

`groupProductConfig/{productId}`는 `saleType: 'group'` legacy 상품의 추가 설정이다.

공통 공개 계약:

```ts
interface GroupProductConfig {
  productId: string
  minQuantity: number
  targetQuantity: number
  maxPerPerson: number
  recruitDeadline: string
  currentQuantity: number
  groupDeliveryDate: string
  groupDeliveryMethod: 'direct' | 'parcel'
  deliveryFeeDiscount: number
}
```

서버 내부 문서에는 `isProcessed` 같은 scheduler용 필드가 추가로 존재할 수 있다. 공개 타입과 Firestore 내부 문서를 동일시하지 않는다.

상품 생성에서 `saleType === 'group'`이고 `groupConfig`가 제공되면 별도 `groupProductConfig/{productId}`가 생성된다.

## 5. 상품 생성 입력

현재 `CreateProductDto`의 핵심 필드:

```ts
{
  name: string
  images: string[]
  price: number
  category: 'cut_flower' | 'orchid' | 'foliage'
  saleType: 'normal' | 'group'
  deliverySize: 'small' | 'medium' | 'large'
  isActive?: boolean

  varietyId?: string
  selection?: Selection
  sellerNote?: string
  content?: {
    headline: string
    description: string
    isEditedByUser: boolean
  }
  sellerOverride?: boolean
  groupConfig?: GroupConfig
}
```

과거 spec의 필수 `description`·`colors` 입력은 현재 `CreateProductDto` 계약이 아니다.

## 6. 상품 API

### Store-scoped 조회

```text
GET /stores/:storeId/products
GET /stores/:storeId/products/:productId
```

현재 store-scoped GET에는 controller-level JWT guard가 없다. 목록은 익명 공개 조회라 `query.isActive`와 무관하게 `isActive === true`이고 `testOnly !== true`인 상품만 돌려주며, 치운 가게면 404다(`products.service.ts` `getProducts`).

query:

```text
category?: cut_flower | orchid | foliage
colors?: string | string[]
saleType?: normal | group
sort?: latest | popular | price_asc | price_desc
isActive?: boolean
```

주의:

- `popular`은 DTO 허용값이지만 현재 service에는 별도 인기 정렬 구현이 없고 기본 최신순 분기로 수렴한다.
- 색상은 Firestore `array-contains-any`가 아니라 조회 결과에서 `selection.colors ?? colors`를 기준으로 서버 메모리 필터링한다.
- 목록 응답은 `{ items, total }`이다.
- 목록 이미지 배열은 현재 첫 이미지만 담아 경량화한다.

### Public storeId-free 조회

```text
GET /products
GET /products/:productId
```

public 목록/상세는 `isActive === true` 상품만 노출하며 `testOnly === true` 상품을 제외한다. 치운(`archived`) 가게의 상품은 목록에서 빼고 상세는 404로 숨긴다(#593, `products.service.ts`, `apps/api/src/stores/store-availability.ts`). store-scoped 공개 조회와 배송비 공개 조회도 치운 가게면 404다.

이 경로는 다중 store 상품을 함께 반환할 수 있으므로 public summary에 `storeId`가 포함될 수 있다.

### 공개 목록 응답 캐시

두 공개 목록(`GET /stores/:storeId/products`, `GET /products`)은 같은 조건(범위, `category`, `saleType`, `sort`, 순서를 맞춘 `colors`)의 응답을 30초(`PUBLIC_PRODUCT_LIST_CACHE_MS`) 동안 API 프로세스 안에서 다시 쓴다(2026-11-28 야간 감사 AUTHZ-3·PERF). 목록은 홈·상품 탭·sitemap이 상품 전부를 쓰므로 읽기 개수를 자르지 않고, 로그인 없이 반복 호출해도 Firestore를 그만큼 읽지 않게 한 것이다.

- 같은 프로세스의 상품 쓰기(등록·수정·판매 전환·삭제)는 캐시를 바로 비운다.
- store-scoped 목록의 가게 공개 여부(치움 여부)는 캐시 밖에서 매번 확인한다. 치운 가게는 캐시가 남아 있어도 바로 404다.
- 그 밖의 변경(전체 목록에서 치운 가게 빼기, 공동구매 모집 수량, 다른 프로세스의 쓰기)은 최대 30초 늦게 보인다.
- 실패한 읽기는 캐시하지 않는다. 같은 조건의 동시 요청은 한 번만 읽는다. 캐시 항목이 200개를 넘으면 비운다.
- 상세(`GET /products/:productId`, store-scoped 상세)는 캐시하지 않는다.

### Seller/Admin 쓰기

```text
POST   /stores/:storeId/products
PATCH  /stores/:storeId/products/:productId
PATCH  /stores/:storeId/products/:productId/active
DELETE /stores/:storeId/products/:productId
```

- `JwtAuthGuard + RolesGuard`
- role: `seller | admin`
- seller는 `stores/{storeId}.ownerId === user.sub` 검사를 통과해야 한다.
- admin은 이 seller ownership 검사에서 예외다.

`DELETE`는 참조가 없는 product 문서만 물리 삭제한다. `orders.productId` 또는 `saleRoundItems.productId`가 그 상품을 가리키는 문서가 하나라도 있으면(각각 `limit(1)` 쿼리, 단일 필드 자동 인덱스) 지우지 않고 `409 Conflict`를 돌려준다. 여러 상품 회차 주문도 상품마다 `saleRoundItems` 문서를 거치므로 두 컬렉션으로 주문·회차 참조를 모두 덮는다. 판매자 화면은 409를 받으면 "판매 중지"(`PATCH .../active`)로 유도한다. 참조 확인과 삭제는 한 트랜잭션에서 한다.

후기는 주문이 있어야 생기므로 주문 참조로 함께 막힌다. 재입고 구독·장바구니처럼 주문·회차를 거치지 않는 참조는 삭제를 막지 않는다. 운영에서 단순 정리 용도로 임의 삭제하지 않는다.

## 7. Delivery fee config

경로:

```text
GET   /stores/:storeId/delivery-config
GET   /stores/:storeId/delivery-config/owner
PATCH /stores/:storeId/delivery-config
```

`/owner`는 판매자 설정 화면용이다(JWT + `seller`·`admin`, 소유자 확인). 치운 가게의 판매자도 자기 배송비 설정을 볼 수 있게 공개 조회와 나눴다(#593).

현재 공개 타입:

```ts
interface DeliveryFeeConfig {
  storeId: string
  directFee: number
  hubFee: number
  parcelFee: number
  freeThresholdDirect: number
  freeThresholdHub: number
  freeThresholdParcel: number
  weatherRestrictionActive: boolean
  updatedAt: string
}
```

문서가 없으면 service가 현재 다음 fallback 값을 반환한다.

```text
directFee              3000
hubFee                 1000
parcelFee              4000
freeThresholdDirect   50000
freeThresholdHub      30000
freeThresholdParcel   50000
weatherRestrictionActive false
```

이 fallback은 코드 기본값이지 특정 운영 store의 현재 설정값이라는 뜻은 아니다.

PATCH는 seller/admin 보호 경로이며 seller ownership을 검증한다.

## 8. Legacy Daily Cap

경로:

```text
GET   /stores/:storeId/daily-caps?from=YYYY-MM-DD&to=YYYY-MM-DD
PATCH /stores/:storeId/daily-caps/:date
```

seller/admin만 사용하며 seller ownership을 검증한다.

현재 GET의 날짜 미지정 기본값은 서버 UTC 기준 오늘 날짜 문자열이다. 회차 직배송의 배송지/상품 한도는 `saleRounds`/`saleRoundItems`/`checkoutReservations` 계약을 사용하므로 legacy `dailyCaps`와 혼동하지 않는다.

## 9. 배송비 계산

legacy 주문의 기본 계산 helper는 현재 orders domain에 있다.

- size extra: `small 0`, `medium 1000`, `large 3000`
- method base fee와 무료 threshold는 `deliveryFeeConfig` 사용
- 주문 금액이 해당 method 무료 threshold 이상이면 배송비 0
- 아니면 base + size extra

공동구매/회차 주문은 각 해당 domain의 추가 규칙이 있으므로 위 helper만으로 모든 결제 배송비를 재계산하지 않는다.

## 10. 회차 직배송과의 경계

회차 직배송에서는 다음 원칙이 중요하다.

- 원본 product 가격 변경이 이미 생성된 회차 가격·주문 snapshot을 소급 변경하지 않는다.
- 공개 회차 상품은 `saleRoundItems`의 회차 가격과 상품 snapshot을 사용한다.
- `Store.salesMode === 'round_direct'`의 consumer 진입 규칙은 회차 직배송 spec이 소유한다.
- legacy `saleType: group`, `dailyCaps`, `deliveryFeeConfig`를 회차 한도/가격 계약으로 대체 사용하지 않는다.

## 11. 검증 원칙

상품 계약 변경 시 최소 확인:

- `packages/shared/src/product.types.ts`
- `apps/api/src/products/dto/create-product.dto.ts`
- `apps/api/src/products/dto/product-query.dto.ts`
- `apps/api/src/products/products.controller.ts`
- `apps/api/src/products/products.service.ts`
- 관련 unit/E2E
- 회차 노출이면 `docs/specs/mvp-sales-round-direct-delivery.md`

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-22 | 품종 도감 빈 값을 저장하고 지우는 방식 명시(개편 T2 관리자 도감 화면) |
| 2026-12-19 | 품종 도감 필드(`intro`·`careGuide`·`occasions`)와 상품 고르는 기준(`pickCriteria`) 추가(개편 T1) |
| 2026-12-05 | 공개 목록 30초 응답 캐시와 쓰기 시 비우기, store-scoped 목록의 치운 가게 확인은 캐시 밖(야간 감사 AUTHZ-3·PERF) |
| 2026-10-24 | 코드 대조: 치운 가게 상품·배송비 공개 조회 숨김과 판매자용 `delivery-config/owner` 경로(#593) 반영 |
| 2026-08-23 | AI selection/content 필드, public API, 실제 색상 필터·정렬, ownership, legacy/회차 경계에 맞춰 전면 정합화 |
| 2026-04-23 | legacy 공동구매 수량 기반 계약 반영 |
| 2026-03-26 | 초기 products 설계 초안 |
