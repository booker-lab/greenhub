# 상세페이지 꾸러미

상품 사진과 글을 셀러앱 밖에서 만들어 파일 하나로 옮기는 약속이다. 상품 화면과 품종 도감 화면에 같은 파일을 한 번씩 올려 칸을 채우고, 사람이 보고 저장한다.

- 형·한도·검사·틀린 이유 문장: `packages/shared/src/detail-package.ts`. 파일을 만드는 쪽도 같은 `readDetailPackage`로 확인한다.
- 상품 화면: `apps/seller/src/app/products/_components/useDetailPackageImport.ts`, `DetailPackageCard.tsx`
- 품종 도감 화면: `apps/seller/src/app/admin/varieties/_useVarietyPackageImport.ts`
- 저장 계약: [상품 API](../api/products.md) §3.1·§3.2, [회차 직배송](../mvp-sales-round-direct-delivery.md)의 `roundNote`

서버와 저장소 규칙은 이 파일을 모른다. 화면이 지금 쓰는 저장 요청과 사진 올리기를 그대로 쓴다.

## 1. 파일

- JSON 파일 하나다. 사진도 그 안에 base64로 넣는다. 압축 프로그램이 필요 없고 휴대폰에서도 파일 하나만 고르면 된다.
- 이름은 `<꽃 이름>-<YYYYMMDD-HHmm>.json`을 권한다. 화면은 이름을 보지 않고 내용으로 가린다.
- UTF-8, BOM 없음, 20MB 이하.

```json
{
  "format": "greenlove.detail-package",
  "version": 1,
  "createdAt": "2027-01-11T15:20:00+09:00",
  "product": {
    "name": "리사",
    "colors": ["핑크", "화이트"],
    "stemType": "쌍대",
    "size": { "heightCm": 60, "potDiameterCm": 10, "bloomCount": 14 },
    "pickCriteria": ["꽃대가 두 줄기인 화분"]
  },
  "variety": {
    "name": "리사",
    "intro": "…",
    "careGuide": { "watering": "…", "light": "…", "temperature": "…" },
    "occasions": ["housewarming", "interior"]
  },
  "roundNote": "…",
  "photos": [
    { "kind": "whole", "mime": "image/jpeg", "width": 2048, "height": 1365, "base64": "…" }
  ]
}
```

## 2. 규칙

- `format`, `version`, `createdAt`, `photos`는 꼭 있어야 한다. 사진마다 `kind`와 `base64`가 꼭 있어야 한다. 나머지는 모르면 **칸을 빼고**, 빈 글자·빈 목록·0을 넣지 않는다. 빈 글자와 공백뿐인 글은 틀린 파일이다.
- `version`이 1이 아니면 읽지 않는다.
- `createdAt`은 시간대가 있는 ISO 8601 시각이고, 달력에 있는 날짜여야 한다.
- 약속에 없는 칸이 있어도 파일을 물리치지 않는다. 넣지 않고, 화면이 그 칸의 이름을 알린다.
- 넣지 않는 것: 가격, 재고, 옵션, 원산지, 이름표 사진, 생산자 이름, 촬영 위치, 고객에 관한 모든 것.

| 칸 | 한도 |
|---|---|
| `product.name`, `variety.name` | 30자까지(서버 한도는 없고 화면에서 줄이 넘치지 않는 길이) |
| `product.colors` | 1~3개, `COLOR_OPTIONS`에서 |
| `product.stemType` | `외대`, `쌍대`, `가지`, `3대` 가운데 하나 |
| `product.size.heightCm`, `bloomCount` | 1~500 정수 |
| `product.size.potDiameterCm` | 1~200 정수 |
| `product.pickCriteria` | 1~8개, 하나에 40자까지 |
| `variety.intro` | 300자까지 |
| `variety.careGuide`의 세 칸 | 저마다 120자까지 |
| `variety.occasions` | `VARIETY_OCCASIONS`에서, 겹치지 않게. 세 개를 권한다 |
| `roundNote` | 80자까지 |
| `photos` | 1~5장. `kind`는 `PRODUCT_PHOTO_KINDS`에서 겹치지 않게. `whole`이 있으면 맨 앞 |
| 사진 한 장 | JPEG, 긴 변 2048px 이하, base64로 바꾸기 전 3MB 이하. `width`·`height`를 적으면 실제와 같아야 한다 |

사진의 가로·세로는 적힌 숫자가 아니라 JPEG의 크기 표지(SOF)에서 읽는다. 회전 정보(EXIF)는 보지 않으므로 돌려 놓은 사진은 저장된 그대로의 가로·세로를 적는다. 크기 표지와 그림 자료의 시작(SOS)이 온전히 있고 끝 표지(FF D9)로 끝나야 JPEG로 본다. 끝 표지 뒤에는 0으로 된 채움만 받는다.

글자 수는 앞뒤 공백을 걷고 서버의 `MaxLength`와 같은 방식(`textLength`)으로 센다. 이모지 하나가 한 글자다. 색과 고르는 기준에 겹친 값이 있으면 하나로 합친다.

목록의 값은 위 상수가 정본이다(`packages/shared/src/product.types.ts`, `benchmark.types.ts`, `variety.types.ts`).

## 3. 상품 등록·수정 화면

순서는 파일 읽기와 검사 → 이름 확인 → 사진 올리기 → 칸 채우기다. 사진이 모두 올라간 뒤에 한꺼번에 채운다. 파일이 틀렸거나 사진이 한 장이라도 안 올라가면 화면의 값을 하나도 바꾸지 않고 이유를 알린다. 읽고 올리는 동안에는 저장을 막는다.

파일을 고른 때부터 다 채울 때까지가 한 작업이다. 초기화, 저장, 다른 상품으로 바뀜, 화면 떠나기, 새 파일 고르기가 일어나면 앞 작업은 무효가 되어 늦게 끝나도 아무것도 바꾸지 않는다. 채울 때는 그 순간의 폼 위에 파일에 있는 칸만 얹으므로, 올리는 동안 고친 다른 칸은 그대로다.

| 칸 | 채우는 방식 |
|---|---|
| 사진, 사진 종류 | 전부 파일의 것으로 바꾼다 |
| 색상, 출하 형태, 고르는 기준 | 파일에 있으면 바꾼다 |
| 크기 | 높이·화분 지름·송이 수 가운데 파일에 있는 것만. 폭은 그대로다. 크기 칸이 화면에 없으면(`size-info` 꺼짐) 넣지 않고 알린다 |
| 상품명 | 새 등록이고 비어 있을 때만 |
| 품종 | 비어 있고 `variety.name`과 이름이 같은 품종이 하나일 때만. 새 등록이면 카테고리도 그 품종의 것으로 바꾼다. 수정이면 지금 카테고리 안에서만 찾는다 |
| 가격, 옵션, 고시, 시세, 배송 사이즈 | 건드리지 않는다 |

- 상품명이 이미 있고 파일의 꽃 이름과 다르면(앞뒤 공백·대소문자 무시) 다른 꽃의 파일일 수 있다고 먼저 묻는다. 불러오기로 해도 상품명은 바꾸지 않는다. 사진을 올린 뒤 채우기 직전에도 그때의 상품명을 다시 견주어, 올리는 동안 다른 이름으로 바꿨으면 그때 묻는다. 이미 불러오기로 한 이름은 다시 묻지 않는다.
- 품종 칸이 비어 있는데 이름이 같은 품종이 없거나 둘 이상이면 고르지 않고 알린다.
- 품종이 정한 출하 형태에 파일의 값이 없으면 출하 형태를 모두 보여, 숨은 값이 저장되지 않게 한다.
- `roundNote`는 회차에 들어가는 글이라 화면에 보이고 복사하게 한다. 회차 화면의 그 상품 칸에 사람이 붙여 넣는다.
- 품종 글이 있으면 품종 도감에서 같은 파일을 한 번 더 불러오라고 알린다.
- 사진을 올리다 실패하거나 되돌리거나 바꿔서 쓰지 않게 된 사진은 저장소에 남는다. 상품 화면에서 사진을 지울 때와 같다.

## 4. 품종 도감 화면

- `variety.name`과 이름이 같은 품종을 스스로 골라 소개, 키우는 법 세 칸, 이럴 때 좋아요를 채운다. 사진은 올리지 않는다.
- 이미 고른 품종이면 파일에 없는 칸은 지금 화면의 글 그대로다. 다른 품종이면 그 품종의 마지막으로 저장된 글 그대로다.
- 저장하지 않은 글을 두고 다른 품종으로 옮겨 가며 불러올 때만 나가기 확인을 거친다. 이미 고른 품종이면 되돌리기가 쓰던 글을 되살리므로 묻지 않는다. 채운 글은 저장하지 않은 글로 센다.
- 파일을 읽는 동안에는 저장을 막는다. 저장, 다른 품종 고르기, 화면 떠나기, 새 파일 고르기는 앞 작업을 무효로 만든다. 읽는 중에 다른 품종을 누르거나, 읽기가 끝났을 때 나가기 확인 창이 떠 있으면 불러오기를 멈추고 파일을 다시 고르라고 알린다. 창이 할 일은 바뀌지 않는다.
- 목록에 이름이 같은 품종이 없거나 둘 이상이면 아무것도 바꾸지 않고 알린다. 품종을 새로 만들지 않는다.

## 5. 되돌리기

두 화면 모두 채운 뒤에 "불러오기 전으로 되돌리기"를 둔다. 불러오기가 바꾼 칸만 그 앞의 값으로 돌리고 나머지는 그대로 둔다. 출하 형태의 선택지는 불러오기가 품종을 바꿨을 때만 그 앞의 것으로 돌리고, 되돌린 값이 선택지에 없으면 모두 보인다. 저장하거나, 상품 등록을 초기화하거나, 다른 품종을 고르면 사라진다.

## 6. 검증

- `packages/shared/src/detail-package.test.ts`: 규칙마다 맞는 파일과 틀린 파일
- `apps/seller/src/app/products/_components/useProductForm.import.test.ts`, `DetailPackageCard.test.tsx`
- `apps/seller/src/app/admin/varieties/_useVarietyPackageImport.test.ts`, `_client.import.test.tsx`, `_components/VarietyPackageNotice.test.tsx`
- `apps/seller/src/lib/detail-package-file.test.ts`
