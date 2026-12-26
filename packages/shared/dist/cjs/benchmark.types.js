"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRODUCT_REQUEST_MAX_LENGTH = exports.GIFT_MESSAGE_MAX_LENGTH = exports.REVIEW_HIDE_REASON_LABELS = exports.REVIEW_HIDE_REASONS = exports.REVIEW_HIDE_REASON_MAX_LENGTH = exports.REVIEW_PHOTO_CONTENT_TYPES = exports.REVIEW_PHOTO_MAX_BYTES = exports.REVIEW_PHOTO_MAX_COUNT = exports.REVIEW_TEXT_MAX_LENGTH = exports.PRODUCT_PICK_CRITERION_MAX_LENGTH = exports.PRODUCT_PICK_CRITERIA_MAX = exports.PRODUCT_PHOTO_KIND_LABELS = exports.PRODUCT_PHOTO_KINDS = exports.PRODUCT_NOTICE_DEFAULT_CERTIFICATION = exports.PRODUCT_NOTICE_FIELDS = exports.OPTION_STOCK_QUANTITY_MAX = exports.OPTION_STOCK_NAME_MAX_LENGTH = exports.PACKAGE_LABEL_MAX_LENGTH = exports.PRODUCT_OPTION_PRICE_DELTA_MAX = exports.PRODUCT_OPTION_CHOICE_MAX = exports.PRODUCT_OPTION_GROUP_MAX = exports.PLACEMENT_LABELS = exports.PLACEMENTS = exports.LIGHT_LABELS = exports.LIGHT_LEVELS = void 0;
exports.optionStockRemaining = optionStockRemaining;
exports.defaultNoticeOrigin = defaultNoticeOrigin;
exports.resolveProductNotice = resolveProductNotice;
exports.resolvePhotoByKind = resolvePhotoByKind;
exports.LIGHT_LEVELS = ['bright', 'medium', 'low'];
exports.LIGHT_LABELS = {
    bright: '밝은 곳',
    medium: '반그늘',
    low: '그늘에서도',
};
exports.PLACEMENTS = ['living', 'office', 'bedroom', 'store'];
exports.PLACEMENT_LABELS = {
    living: '거실',
    office: '사무실',
    bedroom: '침실',
    store: '매장·개업',
};
exports.PRODUCT_OPTION_GROUP_MAX = 3;
exports.PRODUCT_OPTION_CHOICE_MAX = 6;
exports.PRODUCT_OPTION_PRICE_DELTA_MAX = 200_000;
/**
 * 포장 겉면 라벨 문구 최대 길이(글자). 주문마다 한 장, 무료.
 * 선물이면 보내는 분 이름(GiftInfo.senderName)이 라벨 문구다. 축하 문구는 미리 출력한 토퍼 옵션으로 고른다.
 */
exports.PACKAGE_LABEL_MAX_LENGTH = 20;
exports.OPTION_STOCK_NAME_MAX_LENGTH = 30;
/** 한 번에 넣거나 맞출 수 있는 최대 수량 */
exports.OPTION_STOCK_QUANTITY_MAX = 10_000;
/** 저장된 재고 품목의 남은 수량. 값이 숫자가 아니면 0으로 본다(판매 쪽은 서버가 따로 막는다). */
function optionStockRemaining(stock) {
    const count = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    return Math.max(0, count(stock.stockQuantity) - count(stock.reservedQuantity) - count(stock.orderedQuantity));
}
/** 고시 항목의 표시 순서·이름·최대 길이(글자). API 검증과 판매자 입력이 같이 쓴다. */
exports.PRODUCT_NOTICE_FIELDS = [
    { key: 'itemName', label: '품명', maxLength: 60 },
    { key: 'origin', label: '원산지', maxLength: 40 },
    { key: 'producer', label: '생산자', maxLength: 40 },
    { key: 'certification', label: '인증·허가 사항', maxLength: 100 },
    { key: 'csPhone', label: '소비자 상담 전화', maxLength: 20 },
];
/**
 * 분류마다 다른 원산지 기본값. 식물은 "국내 재배"다. 화분·흙 같은 자재 분류를 더할 때는 빈 문자열로 두고
 * 판매자가 적게 한다.
 */
const NOTICE_DEFAULT_ORIGINS = {
    cut_flower: '국내 재배',
    orchid: '국내 재배',
    foliage: '국내 재배',
};
/** 상품 분류에 맞는 원산지 기본값. 분류를 모르면 빈 문자열이다. */
function defaultNoticeOrigin(category) {
    return NOTICE_DEFAULT_ORIGINS[category] ?? '';
}
exports.PRODUCT_NOTICE_DEFAULT_CERTIFICATION = '해당 없음';
/** 빈 칸(공백만 있는 칸 포함)을 기본값으로 채운 표시용 고시 값. 기본값이 없는 원산지는 빈 문자열로 남는다. */
function resolveProductNotice(notice, fallback) {
    const pick = (value, alt) => value?.trim() || alt;
    return {
        itemName: pick(notice?.itemName, fallback.itemName),
        origin: pick(notice?.origin, defaultNoticeOrigin(fallback.category)),
        producer: pick(notice?.producer, fallback.producer),
        certification: pick(notice?.certification, exports.PRODUCT_NOTICE_DEFAULT_CERTIFICATION),
        csPhone: pick(notice?.csPhone, fallback.csPhone),
    };
}
/**
 * 상품 사진의 종류. `images`(첫 번째가 대표 사진)는 그대로 두고, 어떤 사진인지만 따로 알려 준다.
 * 상세페이지 개편 D1(docs/specs/api/products.md "사진 종류").
 */
exports.PRODUCT_PHOTO_KINDS = ['whole', 'closeup', 'scale', 'packed', 'placed'];
exports.PRODUCT_PHOTO_KIND_LABELS = {
    whole: '전체',
    closeup: '꽃 가까이',
    scale: '크기 비교',
    packed: '포장한 모습',
    placed: '집에 둔 모습',
};
/**
 * `photoByKind`에서 지금 `images`에 있는 주소만 남긴다. 옛 화면이 `images`만 고치면 `photoByKind`가 낡을 수 있어
 * 읽는 쪽은 저장값 대신 이 결과를 쓴다. 저장 문서를 그대로 넣어도 되고, 남는 것이 없으면 빈 객체다.
 */
function resolvePhotoByKind(images, photoByKind) {
    const resolved = {};
    if (!Array.isArray(images) || typeof photoByKind !== 'object' || photoByKind === null)
        return resolved;
    for (const kind of exports.PRODUCT_PHOTO_KINDS) {
        const url = photoByKind[kind];
        if (typeof url === 'string' && images.includes(url))
            resolved[kind] = url;
    }
    return resolved;
}
exports.PRODUCT_PICK_CRITERIA_MAX = 8;
exports.PRODUCT_PICK_CRITERION_MAX_LENGTH = 40;
// ── 후기 ───────────────────────────────────────────────────────
exports.REVIEW_TEXT_MAX_LENGTH = 500;
/** 후기 하나에 붙일 수 있는 사진 수 */
exports.REVIEW_PHOTO_MAX_COUNT = 3;
/** 후기 사진 한 장의 최대 크기(바이트). 앱은 JPEG로 줄여 올린다. */
exports.REVIEW_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** 서버가 받는 후기 사진 형식. 위치 정보 등 메타데이터를 지울 수 있는 JPEG만 받는다. */
exports.REVIEW_PHOTO_CONTENT_TYPES = ['image/jpeg'];
/** 숨길 때 덧붙이는 설명(선택)의 최대 길이 */
exports.REVIEW_HIDE_REASON_MAX_LENGTH = 200;
/**
 * 후기를 숨길 수 있는 사유. 이 목록에서만 고른다.
 * 불만이나 낮은 별점은 숨김 사유가 아니다.
 */
exports.REVIEW_HIDE_REASONS = ['spam', 'abuse', 'privacy', 'off-topic'];
exports.REVIEW_HIDE_REASON_LABELS = {
    spam: '광고·스팸',
    abuse: '욕설·비방',
    privacy: '개인정보 노출',
    'off-topic': '상품과 무관',
};
// ── 선물·요청·문의 ────────────────────────────────────────────
exports.GIFT_MESSAGE_MAX_LENGTH = 100;
exports.PRODUCT_REQUEST_MAX_LENGTH = 60;
