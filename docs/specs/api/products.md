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

- **품종 도감(`varieties`):** `intro`(300자), `careGuide { watering?, light?, temperature? }`(항목마다 120자, 모르는 항목은 거부), `occasions`(`VARIETY_OCCASIONS` 목록에서 겹치지 않게). 쓰기는 기존처럼 `admin`만 한다(`POST`/`PATCH /varieties`). `PATCH`에서 `careGuide`는 통째로 바뀐다(보낸 객체가 기존 객체를 대신한다). 보낸 빈 문자열은 그대로 저장된다. 그래서 관리자 도감 화면(판매자 앱 `/admin/varieties`, 개편 T2)은 빈 칸을 빈 문자열로 보내 지우고, `careGuide` 세 칸을 늘 함께 보내며, `occasions`는 빈 배열로 보내 지운다. 저장하지 않은 글이 있으면 다른 품종을 고르거나 화면을 떠나기 전에 묻는다. 품종을 고르면 그 편집 칸이 보이는 자리로 화면을 옮긴다. 같은 화면의 "상세페이지 파일 불러오기"는 상세페이지 꾸러미(`docs/specs/frontend/detail-package.md`)의 품종 이름으로 품종을 스스로 골라 도감 칸을 채운다. 저장은 사람이 누른다. 읽는 쪽은 빈 문자열·공백만 있는 값을 없는 값으로 본다.
- **고르는 기준(`products.pickCriteria`):** 문자열 배열, 최대 8개, 항목마다 40자, 빈칸·공백만은 거부. 공개 상품 상세·목록 응답에 그대로 담는다(`PUBLIC_PRODUCT_EXTRA_FIELDS`). 기준에 맞는 꽃은 항상 구할 수 있다는 전제라, 기준 미달 처리 필드는 두지 않는다(2026-12-19 사용자 결정).

## 3.2 사진 종류

판매자 화면의 사진 올리기: 원본 30MB·7,000만 화소까지 받아 줄인 JPEG로 올린다(저장소 규칙의 5MB는 줄인 뒤 크기로 지킨다). 못 올린 사진은 사진마다 이유를 알리고 나머지는 올린다. HEIC 사진은 받지 않고 JPG로 바꾸는 방법을 알린다. 저장소는 로그인한 판매자만 받으므로 Firebase 로그인이 끝나기를 기다렸다 올린다(최대 20초). 올리는 동안에는 상품 저장을 막는다.

상품 등록·수정 화면 맨 위의 "파일 불러오기"는 상세페이지 꾸러미(`docs/specs/frontend/detail-package.md`) 하나로 사진과 글 칸을 채운다. 파일을 검사하고 사진을 모두 올린 뒤에 한꺼번에 채우며, 파일이 틀렸거나 사진이 한 장이라도 안 올라가면 화면의 값을 하나도 바꾸지 않는다. 저장 요청과 본문은 그대로이고 저장은 사람이 누른다. 채우는 칸과 되돌리기는 그 문서가 정한다.

상세페이지 개편 D1에서 더한 선택 칸 `photoByKind`다. 상품 사진이 무엇을 찍은 것인지 알려 준다. 타입과 이름표는 `packages/shared/src/benchmark.types.ts`가 정본이다.

- 종류(`PRODUCT_PHOTO_KINDS`): `whole`(전체), `closeup`(꽃 가까이), `scale`(크기 비교), `packed`(포장한 모습), `placed`(집에 둔 모습). 값은 `images`에 있는 주소 하나다. `images`와 첫 번째가 대표 사진인 규칙은 그대로다.
- 저장(`POST`/`PATCH`): 모르는 종류, `null`, `images`와 같은 주소 규칙에 맞지 않는 값은 400이다. 주소는 같은 요청의 `images`에 있어야 하고(요청에 `images`가 없으면 저장된 `images`와 비교), 한 주소를 두 종류에 쓰지 못한다(400). `PATCH`에서는 통째로 바뀌고 빈 객체는 "지정 없음"으로 저장한다. 칸을 보내지 않으면 저장값을 그대로 둔다.
- 읽기: `images`만 고치는 옛 화면 때문에 저장값이 낡을 수 있다. 공개 응답은 `resolvePhotoByKind(images, photoByKind)`로 같은 응답의 `images`에 있는 주소만 싣고, 남는 것이 없으면 칸을 뺀다. 목록은 `images`에 대표 사진만 담으므로 대표 사진의 종류만 나온다. 판매자용 상세(`/owner`)는 저장값을 그대로 준다.
- 배포 순서: 서버를 판매자 앱보다 먼저 배포한다. 요청 검증이 모르는 칸을 400으로 거절하기 때문이다. 판매자 등록·수정 화면은 종류를 골랐거나 저장된 칸을 지울 때만 이 칸을 보내므로, 순서가 어긋나도 종류를 고른 상품만 거절되고 나머지 등록·수정은 그대로 된다.
- 직접 증거: `apps/api/src/products/products.service.firestore-write.spec.ts`, `apps/api/src/products/product-visibility.spec.ts`, `packages/shared/src/benchmark.types.test.ts`, 판매자 `photoKind.test.ts`·`productDraft.test.ts`·`productPayload.test.ts`.

## 3.3 상품 정보 고시의 원산지

`notice.origin`은 선택 칸이다. 비었을 때의 값은 분류로 정하며 `packages/shared/src/benchmark.types.ts`의 `defaultNoticeOrigin`이 정본이다(2026-12-25 사용자 결정).

- 식물 분류(`cut_flower`·`orchid`·`foliage`)는 "국내 재배"다. 판매자 등록·수정 화면이 미리 채우고, 손님 상품 정보 표도 빈 칸을 같은 값으로 보여 준다.
- 식물로 가를 수 없는 분류는 기본값이 없다. 판매자가 적어야 하고, 비어 있으면 손님 표에서 그 줄을 뺀다. 화분·흙 같은 자재 분류를 더할 때 이 규칙을 따른다.
- 저장된 값은 두 화면 모두 그대로 쓴다. 판매자 브라우저의 임시저장에 남은 예전 자동 채움 값만 지금 기본값으로 바꿔 읽는다.
- 판매자 화면의 상품 미리보기(`packages/shared/src/product-preview.ts`)는 `category`를 함께 보내야 빈 원산지에 같은 기본값이 보인다. 없으면 그 줄이 빠진다.

## 3.4 옵션 선택지의 문구 받기

옵션 선택지(`options[].choices[]`)의 선택 칸 `asksTagText`(참·거짓)다. 켠 선택지를 고르면 화분마다 새길 문구를 받는다(문구 택, 2027-01-01 사용자 결정). 주문 쪽 규칙은 `docs/specs/mvp-sales-round-direct-delivery.md` "문구 택"이 소유한다.

- 저장(`POST`/`PATCH`): 참·거짓이 아니면(null 포함) 400이다. 켠 값만 저장하고 끈 선택지에는 칸을 두지 않아, 쓰지 않는 상품 문서는 전과 같다. 끄려면 거짓을 보낸다. `PATCH`에서 이 칸이 아예 없는 선택지는, 저장된 상품의 같은 선택지(묶음 id와 선택지 id)가 켜져 있으면 켠 채로 둔다. 열어 둔 옛 화면이 저장해도 값만 남고 문구 받기가 조용히 꺼지지 않게 하려는 것이다. 저장된 값을 읽고 쓰는 것은 한 트랜잭션이라 두 화면이 동시에 저장해도 같다.
- 문구를 받는 선택지는 옵션 묶음 하나에만 둘 수 있다. 두 묶음에 있으면 400("택 문구를 받는 선택지는 옵션 묶음 하나에만 둘 수 있어요.")이고 판매자 화면도 저장 전에 같은 말을 보인다. 묶음마다 하나씩 고르므로 두 묶음에 두면 택 값은 두 번, 문구는 한 벌만 받기 때문이다. 한 묶음 안에는 여러 개를 둘 수 있다. 판정은 위 규칙으로 저장될 값으로 한다.
- 읽기: 공개 상품 조회와 판매자 조회의 `options`에 저장된 그대로 나간다.
- 판매자 등록·수정 화면: 선택지마다 "화분마다 택 문구 받기" 체크가 있고 처음에는 꺼져 있다. 저장된 값과 임시저장 값이 그대로 열리고, 칸이 없던 옛 임시저장은 꺼짐으로 읽는다. 켠 선택지에는 참을, 저장된 값이 켜져 있던 선택지를 끄면 거짓을 보내고, 그 밖에는 칸을 보내지 않는다.
- 배포 순서: 서버를 판매자 앱보다 먼저 배포한다. 요청 검증이 모르는 칸을 400으로 거절한다. 켜지 않은 상품의 등록·수정은 순서가 어긋나도 그대로 된다. 이 옵션을 등록한 뒤 API를 이 칸이 없는 버전으로 되돌리려면 먼저 상품에서 그 옵션을 뺀다(까닭은 orders.md §5 문구 택).
- 직접 증거: `apps/api/src/products/products.service.firestore-write.spec.ts`, `product-extras.dto.spec.ts`, 판매자 `productExtras.test.ts`·`productDraft.test.ts`·`ProductExtrasSection.options.test.tsx`.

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

판매 중지(`isActive: false`)는 공개 상품 화면과 목록에서만 숨긴다. 회차에 든 상품은 홈의 회차에 그대로 나오고 주문도 받는다. 그래서 판매자 화면은 `SCHEDULED`·`OPEN` 회차에 든 상품을 판매 중지할 때 먼저 이 결과를 알리고 확인받는다. 회차를 확인하지 못했으면 그 사실을 알린다.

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
| 2027-01-01 | §3.2 판매자 상품 화면과 §3.1 품종 도감 화면에서 상세페이지 꾸러미 불러오기 |
| 2027-01-01 | §3.4 옵션 선택지의 문구 받기(`asksTagText`) 추가 — 켠 값만 저장, 서버 먼저 배포(문구 택) |
| 2026-12-25 | §3.2 판매자 사진 올리기: 원본 30MB, 못 올린 사진만 제외, 올리는 동안 저장 막기 |
| 2026-12-24 | §3.2 사진 종류(`photoByKind`) 추가 — 저장 검증, 공개 응답에서 `images`에 없는 주소 버리기, 서버 먼저 배포(상세페이지 개편 D1) |
| 2026-12-22 | 품종 도감 빈 값을 저장하고 지우는 방식 명시(개편 T2 관리자 도감 화면) |
| 2026-12-19 | 품종 도감 필드(`intro`·`careGuide`·`occasions`)와 상품 고르는 기준(`pickCriteria`) 추가(개편 T1) |
| 2026-12-05 | 공개 목록 30초 응답 캐시와 쓰기 시 비우기, store-scoped 목록의 치운 가게 확인은 캐시 밖(야간 감사 AUTHZ-3·PERF) |
| 2026-10-24 | 코드 대조: 치운 가게 상품·배송비 공개 조회 숨김과 판매자용 `delivery-config/owner` 경로(#593) 반영 |
| 2026-08-23 | AI selection/content 필드, public API, 실제 색상 필터·정렬, ownership, legacy/회차 경계에 맞춰 전면 정합화 |
| 2026-04-23 | legacy 공동구매 수량 기반 계약 반영 |
| 2026-03-26 | 초기 products 설계 초안 |
