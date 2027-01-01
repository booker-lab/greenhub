// 소비자 앱 화면 확인용 고정 데이터 — 프런트 개편 1순위 동선(회차 구매).
// 스토어는 회차 직판(round_direct) 모드다. 상품과 회차 구성(예정·판매 중·마감)은 seller.mjs와 맞춘다.
// 회차·주문·알림·후기 날짜는 모두 기준 시각(clock.mjs) 상대값이다(아래 "날짜"). 고정 날짜를 쓰지 않는다.
// 화면을 추가할 때 경로를 여기에 더한다.
import { hoursFromNow, visualNow } from '../clock.mjs';
import { photoUrls } from '../photos.mjs';
import { PREVIEW_PARENT_PATH } from '../preview-parent.mjs';

const STORE_ID = 'store-visual-0001';
const STORE_NAME = '디어 오키드';

// 소비자 가짜 계정. /auth/login 응답의 user, /auth/session 응답({id, role, storeId})에 쓰인다.
// 소비자 auth.ts는 role이 consumer·admin일 때만 로그인·세션을 인정한다.
export const user = {
  id: 'consumer-visual-0001',
  email: 'green.kim@example.test',
  name: '김그린',
  role: 'consumer',
  storeId: null,
};

const CREATED_AT = '2026-08-01T01:00:00.000Z';

// ── 날짜: 기준 시각이 어느 날·어느 요일이어도 주 1회 회차의 요일 관계가 그대로다 ──
// 목요일 오전 10시 주문 시작 → 일요일 밤 12시(월요일 0시) 주문 마감 → 월요일 오전 8시 경매
// → 화요일 오전 7시 배송 시작 → 화요일 오전 11시까지 도착(2026-12-30 결정). 모두 한국 시간이다.
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
const NOW_MS = Date.parse(visualNow());
const KST_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const MONDAY = 1;
const THURSDAY = 4;

/** beforeMs 이전(같으면 그 시각)에서 가장 가까운 한국 시간 weekday요일(0=일 … 6=토) hour시의 UTC ms. */
function lastKstWeekdayHour(weekday, hour, beforeMs) {
  // 한국 시간을 UTC처럼 읽는 축에서 센다. 그 축의 0(1970-01-01 0시)은 목요일이다.
  const inWeek = (((weekday - THURSDAY + 7) % 7) * 24 + hour) * HOUR_MS;
  const kstMs = beforeMs + KST_OFFSET_MS;
  return Math.floor((kstMs - inWeek) / WEEK_MS) * WEEK_MS + inWeek - KST_OFFSET_MS;
}
/** ISO 시각에서 hours시간 minutes분 뒤(음수면 앞)의 UTC ISO. */
function after(iso, hours, minutes = 0) {
  return new Date(Date.parse(iso) + hours * HOUR_MS + minutes * MINUTE_MS).toISOString();
}
/** ISO 시각의 한국 시간 날짜·요일·시. */
function kstParts(iso) {
  const kst = new Date(Date.parse(iso) + KST_OFFSET_MS);
  return {
    year: kst.getUTCFullYear(),
    month: kst.getUTCMonth() + 1,
    day: kst.getUTCDate(),
    weekday: KST_WEEKDAYS[kst.getUTCDay()],
    hour: kst.getUTCHours(),
  };
}
/** 한국 시간 날짜 글자. separator '-'면 '2026-11-17', ''면 '20261117'. */
function kstDate(iso, separator) {
  const { year, month, day } = kstParts(iso);
  return [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join(separator);
}
/** 예: '화요일 오전 11시'. 알림 문구에 쓴다. */
function kstWeekdayHour(iso) {
  const { weekday, hour } = kstParts(iso);
  return `${weekday}요일 ${hour < 12 ? '오전' : '오후'} ${hour % 12 === 0 ? 12 : hour % 12}시`;
}
/** 주문 시작·마감 시각(UTC ms)에서 그 회차의 경매·배송 일정을 만든다. */
function weeklySchedule(orderOpenMs, orderCloseMs) {
  const orderCloseAt = new Date(orderCloseMs).toISOString();
  return {
    orderOpenAt: new Date(orderOpenMs).toISOString(),
    orderCloseAt,
    auctionAt: after(orderCloseAt, 8),
    deliveryStartAt: after(orderCloseAt, 31),
    deliveryEndAt: after(orderCloseAt, 35),
  };
}
// 판매 중 회차의 주문·알림은 주문 시작 뒤 EVENT_WINDOW_HOURS시간 안에 생긴 일이다(아래 ORDERS). 그 일들이 기준 시각보다
// 뒤가 되지 않게, 주문 시작은 "기준 시각 EVENT_WINDOW_HOURS시간 전" 이전의 마지막 목요일 오전 10시로 잡는다.
const EVENT_WINDOW_HOURS = 10;
const OPEN_ORDER_OPEN_MS = lastKstWeekdayHour(THURSDAY, 10, NOW_MS - EVENT_WINDOW_HOURS * HOUR_MS);
// 판매 중 회차: 주문 마감은 기준 시각 뒤 첫 월요일 0시(일요일 밤 12시)다. 그래서 언제 찍어도 주문을 받는 중이다.
// 기준 시각이 목요일 오후 8시~일요일이면 실제와 같은 한 주짜리 회차이고(주문 시작 뒤 86시간에 마감),
// 월요일~목요일 오후 8시 전이면 주문 시작이 지난주 목요일이라 주문 기간만 한 주 더 길다(요일 관계는 같다).
const OPEN_SCHEDULE = weeklySchedule(
  OPEN_ORDER_OPEN_MS,
  lastKstWeekdayHour(MONDAY, 0, NOW_MS) + WEEK_MS,
);
// 마감된 회차: 판매 중 회차보다 주문 시작이 한 주 앞선 회차. 도착(화요일 오전 11시)까지 모두 기준 시각 전이다.
const CLOSED_SCHEDULE = weeklySchedule(
  OPEN_ORDER_OPEN_MS - WEEK_MS,
  OPEN_ORDER_OPEN_MS - WEEK_MS + 86 * HOUR_MS,
);

// 아래 두 일정은 홈의 다른 상태(scenarioRoutes의 round-closed·round-upcoming)에만 쓴다.
// 방금 마감된 회차: 기준 시각이 든 날 0시(전날 밤 12시)에 마감했고 도착은 다음 날 오전 11시라 늘 배송 전이다.
const TODAY_START_MS = Math.floor((NOW_MS + KST_OFFSET_MS) / (24 * HOUR_MS)) * 24 * HOUR_MS - KST_OFFSET_MS;
const JUST_CLOSED_SCHEDULE = weeklySchedule(TODAY_START_MS - 86 * HOUR_MS, TODAY_START_MS);
// 주문 시작 전 회차: 기준 시각 뒤 첫 목요일 오전 10시에 연다.
const UPCOMING_OPEN_MS = lastKstWeekdayHour(THURSDAY, 10, NOW_MS) + WEEK_MS;
const UPCOMING_SCHEDULE = weeklySchedule(UPCOMING_OPEN_MS, UPCOMING_OPEN_MS + 86 * HOUR_MS);

// ── 상품: 홈 스토어 판별(resolveHomeStoreId)은 상품 storeId가 한 곳일 때만 성립한다 ──
// 빅립만 품종 도감(VARIETY)에 이어 두고 나머지는 varietyId가 없어 /varieties 조회를 만들지 않는다.
// 사진은 photos.mjs의 예시 사진이다. 빅립은 상세 사진이 여러 장, v3는 사진이 없는 상품이다.
// 고르는 기준(pickCriteria)은 빅립 셋·만천홍 하나이고, v3는 비워 그 구역이 빠진 모양을 본다.
const PRODUCT_SPECS = [
  {
    name: '빅립',
    images: photoUrls(0, 2),
    price: 30000,
    headline: '입술이 큰 꽃, 한 대로 집안이 환해지는 동양란',
    description:
      '경매에서 갓 들여온 빅립입니다.\n꽃잎이 넓고 색이 진해 거실·사무실 어디에 두어도 잘 어울립니다.',
    colors: ['핑크'],
    fragrance: 'light',
    bloom: 'half',
    care: 'easy',
    extras: {
      varietyId: 'variety-big-lip',
      pickCriteria: [
        '꽃대가 두 줄기 이상 곧게 올라온 화분',
        '아래쪽 꽃이 피고 위쪽 봉오리가 남아 오래 보는 화분',
        '잎에 상처와 반점이 없고 뿌리가 단단한 화분',
      ],
      size: { heightCm: 55, widthCm: 40, potDiameterCm: 15, bloomCount: 12 },
      light: 'medium',
      placements: ['living', 'office'],
      careGuide: {
        watering: '겉흙이 마르면 2주에 한 번, 화분 밑으로 물이 흐를 만큼 줘요.',
        light: '직사광선을 피한 밝은 창가가 좋아요.',
        temperature: '15~25도. 겨울 창가 찬바람을 피해 주세요.',
        repotting: '꽃이 진 뒤 2년에 한 번 바크로 갈아 주세요.',
      },
      options: [
        {
          id: 'g1',
          name: '화분',
          choices: [
            { id: 'c1', label: '기본 플라스틱 화분', priceDelta: 0 },
            { id: 'c2', label: '백자 도자기 화분', priceDelta: 8000 },
          ],
        },
        {
          id: 'g2',
          name: '축하 토퍼',
          choices: [
            { id: 'c3', label: '토퍼 없음', priceDelta: 0 },
            { id: 'c4', label: '祝 開業', priceDelta: 5000 },
            { id: 'c5', label: '祝 生辰', priceDelta: 5000 },
          ],
        },
      ],
      guaranteed: true,
      aliases: ['빅립 동양란', 'Big lip'],
    },
  },
  {
    name: '만천홍',
    images: photoUrls(1),
    price: 25000,
    headline: '선물용으로 가장 많이 찾는 붉은 동양란',
    description: '붉은 꽃대가 촘촘히 올라온 만천홍입니다.\n개업·승진 선물로 많이 보내십니다.',
    colors: ['레드'],
    fragrance: 'none',
    bloom: 'full',
    care: 'normal',
    extras: {
      pickCriteria: ['꽃이 줄지어 고르게 핀 화분'],
      size: { heightCm: 50, potDiameterCm: 15 },
      light: 'bright',
      placements: ['store', 'office'],
      guaranteed: true,
      aliases: ['개업 선물 난'],
    },
  },
  {
    name: 'v3',
    images: [],
    price: 45000,
    headline: '꽃대가 셋 올라온 큰 화분',
    description: '꽃대 세 대가 고르게 올라온 v3 품종입니다.\n오래 보시려면 직사광선을 피해 주세요.',
    colors: ['화이트'],
    fragrance: 'light',
    bloom: 'bud',
    care: 'normal',
    extras: {
      size: { heightCm: 70, widthCm: 45, potDiameterCm: 18, bloomCount: 30 },
      light: 'medium',
      placements: ['living'],
    },
  },
];
// 품종 도감. 키우는 법이 세 칸(물 주기·빛·온도)이라 두 칸씩 놓을 때 하나가 남는 모양을 본다.
const VARIETY = {
  id: 'variety-big-lip',
  name: '빅립',
  category: 'orchid',
  subCategory: 'phalaenopsis',
  flowerSize: 'large',
  plantSize: 'medium',
  availableStemTypes: ['외대', '쌍대'],
  hasFragrance: true,
  fragranceLevel: 'light',
  bloomDuration: '60~90일',
  careLevel: 'easy',
  typicalColors: ['핑크'],
  notes: '',
  intro:
    '꽃잎 가운데 입술 모양이 유난히 큰 호접란이에요.\n한 번 피면 두 달 넘게 볼 수 있어 처음 키우는 분께도 잘 맞아요.',
  careGuide: {
    watering: '겉흙이 마르면 2주에 한 번, 화분 밑으로 물이 흐를 만큼 줘요.',
    light: '직사광선을 피한 밝은 창가가 좋아요.',
    temperature: '15~25도가 좋아요. 겨울에는 창가 찬바람을 피해 주세요.',
  },
  occasions: ['housewarming', 'parents', 'companion'],
  createdAt: CREATED_AT,
};
const PRODUCTS = PRODUCT_SPECS.map((spec, i) => ({
  id: `product-${i + 1}`,
  storeId: STORE_ID,
  name: `동양란 ${spec.name}`,
  images: spec.images,
  price: spec.price,
  category: 'orchid',
  saleType: 'normal',
  deliverySize: 'medium',
  isActive: true,
  createdAt: `2026-08-0${i + 1}T01:00:00.000Z`,
  updatedAt: '2026-09-28T01:00:00.000Z',
  selection: {
    colors: spec.colors,
    stemType: '외대',
    fragrance: spec.fragrance,
    bloomCondition: spec.bloom,
    bundleUnit: '1분',
    careLevel: spec.care,
  },
  content: { headline: spec.headline, description: spec.description, isEditedByUser: false },
  // 팔도감 벤치마킹 비교 기능의 상품 추가 정보. 기능이 꺼진 화면은 읽지 않는다.
  ...(spec.extras ?? {}),
}));

// 상세만 보는 상품(scenario 'detail-products'에서 판매 중 회차에 든다). 목록에는 없어 홈·상품 탭 촬영을 바꾸지 않는다.
// - product-full: 사진 다섯 종류와 모든 칸을 채운 상품. 예시 사진이 세 장뿐이라 주소에 순번을 붙여 다섯 장으로 만든다.
// - product-bare: 운영 상품처럼 사진 한 장뿐이고 고르는 기준·크기·한마디·품종 글이 없는 상품.
//   꽃대 수만 알 수 있어 크기 한 줄이 한 칸이다. AI 문구(content)는 있지만 화면에 나오면 안 된다.
const FULL_PHOTOS = [0, 1, 2, 3, 4].map((slot) => `${photoUrls(slot)[0]}&slot=${slot}`);
const DETAIL_PRODUCTS = [
  {
    ...PRODUCTS[0],
    id: 'product-full',
    name: 'K9',
    images: FULL_PHOTOS,
    photoByKind: {
      whole: FULL_PHOTOS[0],
      closeup: FULL_PHOTOS[1],
      scale: FULL_PHOTOS[2],
      packed: FULL_PHOTOS[3],
      placed: FULL_PHOTOS[4],
    },
    selection: { ...PRODUCTS[0].selection, stemType: '쌍대', fragrance: 'none' },
    size: { heightCm: 60, potDiameterCm: 12, bloomCount: 14 },
  },
  {
    id: 'product-bare',
    storeId: STORE_ID,
    name: 'V3',
    images: photoUrls(2),
    price: 30000,
    category: 'orchid',
    saleType: 'normal',
    deliverySize: 'medium',
    isActive: true,
    createdAt: '2026-08-05T01:00:00.000Z',
    updatedAt: '2026-09-28T01:00:00.000Z',
    selection: {
      colors: ['화이트'],
      stemType: '쌍대',
      fragrance: 'none',
      bloomCondition: 'half',
      bundleUnit: '1분',
      careLevel: 'normal',
    },
    content: { headline: 'AI 헤드라인', description: 'AI 설명', isEditedByUser: false },
  },
];

// 문구 택(asksTagText 선택지)을 파는 상품. scenario 'tag-text'에서만 판매 중 회차의 첫 상품 자리에 들어 다른 화면을 바꾸지 않는다.
const TAG_PRICE = 5000;
const TAG_PRODUCT = {
  ...PRODUCTS[0],
  id: 'product-tag',
  name: '빅립',
  options: [
    PRODUCTS[0].options[0],
    {
      id: 'g-tag',
      name: '문구 택',
      choices: [
        { id: 'tag-none', label: '택 없음', priceDelta: 0 },
        { id: 'tag-on', label: '문구 택 달기', priceDelta: TAG_PRICE, asksTagText: true },
      ],
    },
  ],
};
const TAG_ROUND_PRODUCTS = [TAG_PRODUCT, ...PRODUCTS.slice(1)];

const PUBLIC_PROFILE = {
  id: STORE_ID,
  name: STORE_NAME,
  logoUrl: null,
  salesMode: 'round_direct',
  // 비교 기능: 가게 소개·품질 보장·남은 수량 공개
  intro: '매주 경매에서 직접 골라 보내는 이천 꽃집',
  story:
    '매주 경매에서 상태 좋은 동양란만 골라 들여옵니다.\n온실에서 하루 쉬게 한 뒤 직접 차에 실어 문 앞까지 가져다드려요.',
  region: '경기 이천',
  sinceYear: 1996,
  guarantee: {
    enabled: true,
    title: '꽃 상태 보장',
    terms: [
      '받은 날 사진과 함께 알려 주시면 가장 빨리 다시 보내 드려요.',
      '꽃이 시들었거나 화분이 깨졌다면 다음 회차에 다시 보내 드리거나 환불해 드려요.',
    ],
  },
  showDemandSignals: true,
};

const BANNER = {
  tagText: '이번 주 회차',
  headline: '경매에서 막 나온 동양란',
  subText: '목요일 10시 주문 시작 · 화요일 아침 배송',
  cta1: { label: '회차 보기', href: '/' },
  isActive: true,
};

// ── 회차: seller.mjs와 같은 구성(예정·판매 중·마감). 공개 목록에는 DRAFT를 넣지 않는다 ──
// 홈은 OPEN 회차를 "이번 주 판매"로, CLOSED 회차를 "지난 회차"로 보인다.
// SCHEDULED 회차는 OPEN 회차가 있으면 홈에 나오지 않지만, 목록에는 실제처럼 둔다.
// 회차 이름("11월 17일 배송 회차")은 배송 시작일(한국 시간)로 만든다.
function saleRound(id, status, schedule, counters = {}) {
  const delivery = kstParts(schedule.deliveryStartAt);
  // 회차는 주문 시작 이틀 전에 만든 것으로 둔다.
  const createdAt = after(schedule.orderOpenAt, -48);
  return {
    id,
    storeId: STORE_ID,
    name: `${delivery.month}월 ${delivery.day}일 배송 회차`,
    status,
    closeReason: status === 'CLOSED' ? 'SCHEDULE_ENDED' : null,
    cancellation: null,
    schedule: { ...schedule, timezone: 'Asia/Seoul' },
    deliveryRegion: {
      id: 'icheon',
      label: '이천시',
      province: '경기도',
      city: '이천시',
      enabled: true,
    },
    limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
      ...counters,
    },
    carrotLandingUrl: null,
    cancelledAt: null,
    completedAt: null,
    createdAt,
    updatedAt: createdAt,
  };
}
const SALE_ROUNDS = [
  // 다가오는 회차는 고정 시각(clock.mjs) 기준 상대값이다. 날짜가 지나도 "예정" 화면이 그대로 찍힌다.
  saleRound('round-scheduled', 'SCHEDULED', {
    orderOpenAt: hoursFromNow(-14),
    orderCloseAt: hoursFromNow(72),
    auctionAt: hoursFromNow(80),
    deliveryStartAt: hoursFromNow(96),
    deliveryEndAt: hoursFromNow(105),
  }),
  saleRound('round-open', 'OPEN', OPEN_SCHEDULE, {
    reservedDeliveryAddresses: 1,
    reservedItemQuantity: 2,
    orderedDeliveryAddresses: 6,
    orderedItemQuantity: 16,
    heldOrderCount: 1,
  }),
  saleRound('round-closed', 'CLOSED', CLOSED_SCHEDULE, {
    orderedDeliveryAddresses: 15,
    orderedItemQuantity: 27,
  }),
];
// 판매 중 회차의 상품별 확정 수량. 두 번째 상품은 한도(10개)를 채워 API가 공개 조회에서
// 계산해 주는 품절(SOLD_OUT) 화면을 확인한다.
const ROUND_ORDERED = [4, 10, 2];
// 비교 기능(card-discount): API가 판매 중 회차 상품에 붙여 주는 직전 마감 회차 판매가.
// 빅립은 3,000원 내린 문구가 보이고, 만천홍은 같은 값이라 아무것도 보이지 않으며, v3는 근거가 없다.
const PREVIOUS_ROUND_PRICES = { 'product-1': 33000, 'product-2': 25000 };
// 이번 회차 한마디. 나머지 상품은 비워 한마디가 없는 모양을 본다(API는 빈 한마디의 키를 만들지 않는다).
const ROUND_NOTES = {
  'product-1': '꽃대가 두 줄기 이상 곧게 올라온 아이들만 골라 올게요.',
  'product-full': '꽃대 두 줄기가 곧은 아이들로 골라 올게요.',
};
function roundItems(round, products = PRODUCTS) {
  return products.map((product, i) => ({
    id: `${round.id}-item-${i + 1}`,
    roundId: round.id,
    storeId: STORE_ID,
    productId: product.id,
    productNameSnapshot: product.name,
    productImageUrlSnapshot: product.images[0] ?? null,
    roundPrice: product.price,
    saleLimitQuantity: 10,
    reservedQuantity: 0,
    orderedQuantity: round.status === 'OPEN' ? (ROUND_ORDERED[i] ?? 0) : 0,
    displayOrder: i,
    status: round.status === 'OPEN' && ROUND_ORDERED[i] >= 10 ? 'SOLD_OUT' : 'ACTIVE',
    ...(ROUND_NOTES[product.id] ? { roundNote: ROUND_NOTES[product.id] } : {}),
    createdAt: round.createdAt,
    updatedAt: round.updatedAt,
  }));
}

// ── 주문: 회차 주문(schemaVersion 2) — 결제완료·배송중·취소 한 건씩 ──
// 소비자 화면 검증 조건: orderNumber=YYYYMMDD-NNNNNN, saleType normal, deliveryMethod direct,
// deliveryFee 0, orderItems[].unitPrice×quantity=subtotalAmount, 합계=totalAmount.
// 주문 시각은 그 회차 주문 시작(목요일 오전 10시) 기준 상대값이고, 주문번호 앞자리는 주문한 날(한국 시간)이다.
const DELIVERY_ADDRESS = {
  address: '경기도 이천시 중리천로 115',
  addressDetail: '101동 1203호',
  zipCode: '17379',
};
function orderItem(round, productIndex, quantity) {
  const product = PRODUCTS[productIndex];
  return {
    roundItemId: `${round.id}-item-${productIndex + 1}`,
    productId: product.id,
    productName: product.name,
    productImageUrl: product.images[0] ?? null,
    unitPrice: product.price,
    quantity,
    subtotalAmount: product.price * quantity,
  };
}
function roundOrder(id, sequence, round, status, lines, extra) {
  const orderItems = lines.map(([index, quantity]) => orderItem(round, index, quantity));
  const first = orderItems[0];
  return {
    id,
    orderNumber: `${kstDate(extra.createdAt, '')}-${sequence}`,
    schemaVersion: 2,
    storeId: STORE_ID,
    userId: user.id,
    productId: first.productId,
    productName: first.productName,
    quantity: orderItems.reduce((sum, item) => sum + item.quantity, 0),
    saleType: 'normal',
    status,
    deliveryMethod: 'direct',
    deliveryFee: 0,
    deliveryAddress: DELIVERY_ADDRESS,
    deliveryPhone: '010-1234-5678',
    requestNote: null,
    isMetropolitan: true,
    hubId: null,
    pickupCode: null,
    totalAmount: orderItems.reduce((sum, item) => sum + item.subtotalAmount, 0),
    // 회차 결제 화면과 같은 규칙: 배송 시작일(한국시간) 날짜
    requestedDeliveryDate: kstDate(round.schedule.deliveryStartAt, '-'),
    preparedAt: null,
    cancelReason: null,
    groupBuyConsent: null,
    roundId: round.id,
    roundName: round.name,
    orderItems,
    acquisition: null,
    deliveryHold: null,
    buyerName: user.name,
    ...extra,
  };
}
const ROUND_OPEN = SALE_ROUNDS.find((r) => r.id === 'round-open');
const ROUND_CLOSED = SALE_ROUNDS.find((r) => r.id === 'round-closed');
const OPEN_ORDER_OPEN_AT = ROUND_OPEN.schedule.orderOpenAt;
const CLOSED_ORDER_OPEN_AT = ROUND_CLOSED.schedule.orderOpenAt;
// 판매 중 회차 주문 두 건은 주문 시작 당일(목요일)에 생겼다: 오전 11시 5분 주문 → 오후 3시 40분 취소,
// 오후 7시 20분 주문. 모두 주문 시작 뒤 EVENT_WINDOW_HOURS시간 안이다.
const ORDER_ACCEPTED = roundOrder(
  'order-round-accepted',
  '000012',
  ROUND_OPEN,
  'ACCEPTED',
  [
    [0, 1],
    [1, 2],
  ],
  {
    requestNote: '현관 앞에 두고 문자 주세요.',
    createdAt: after(OPEN_ORDER_OPEN_AT, 9, 20),
    updatedAt: after(OPEN_ORDER_OPEN_AT, 9, 21),
  },
);
// 마감된 회차 주문: 토요일 오후 2시 10분 주문 → 화요일 오전 7시 30분 배송 시작.
const ORDER_DELIVERING = roundOrder(
  'order-round-delivering',
  '000031',
  ROUND_CLOSED,
  'DELIVERING',
  [[2, 1]],
  {
    createdAt: after(CLOSED_ORDER_OPEN_AT, 52, 10),
    updatedAt: after(CLOSED_ORDER_OPEN_AT, 117, 30),
  },
);
const ORDER_CANCELLED = roundOrder('order-round-cancelled', '000004', ROUND_OPEN, 'CANCELLED', [[1, 1]], {
  cancelReason: '고객 요청',
  createdAt: after(OPEN_ORDER_OPEN_AT, 1, 5),
  updatedAt: after(OPEN_ORDER_OPEN_AT, 5, 40),
});
const ORDERS = [
  ORDER_ACCEPTED,
  ORDER_DELIVERING,
  // 비교 기능 화면(후기·관리 안내·다시 주문·옵션·선물·포장 라벨)을 보는 배송 완료 주문.
  // 금요일 오후 1시 주문 → 화요일 오전 9시 10분 배송 완료.
  roundOrder('order-round-delivered', '000020', ROUND_CLOSED, 'DELIVERED', [[0, 1]], {
    orderItems: [
      {
        ...orderItem(ROUND_CLOSED, 0, 1),
        unitPrice: PRODUCTS[0].price + 13000,
        subtotalAmount: PRODUCTS[0].price + 13000,
        selectedOptions: [
          { groupId: 'g1', groupName: '화분', choiceId: 'c2', choiceLabel: '백자 도자기 화분', priceDelta: 8000 },
          { groupId: 'g2', groupName: '축하 토퍼', choiceId: 'c5', choiceLabel: '祝 生辰', priceDelta: 5000 },
        ],
      },
    ],
    totalAmount: PRODUCTS[0].price + 13000,
    gift: {
      recipientName: '박엄마',
      recipientPhone: '010-1234-5678',
      senderName: '김그린',
      cardMessage: '늘 고마워요. 건강하세요!',
    },
    packageLabel: '김그린',
    createdAt: after(CLOSED_ORDER_OPEN_AT, 27),
    updatedAt: after(CLOSED_ORDER_OPEN_AT, 119, 10),
  }),
  ORDER_CANCELLED,
];
// MY 주문 목록(/orders)에는 넣지 않고 주문 상세로만 여는 주문. 목록 화면(mypage)의 촬영 결과를 바꾸지 않는다.
// - order-round-held: 고객 사유 배송 보류 + 재배송비 결제 대기(결제 수단 고르기·재배송비 결제 버튼).
//   결제 수단이 2개 이상일 때만 결제 수단 고르기가 보이므로 paymentMethodScreens(--set payment-methods)에서 찍는다.
// 토요일 오후 2시 40분 주문 → 화요일 오전 10시 30분 배송 보류.
const HELD_AT = after(CLOSED_ORDER_OPEN_AT, 120, 30);
// - order-redelivery-*: 배송 보류가 있었던 주문의 도착일 표시(도착일 줄·"배송 예정일"·보류 안내의 "다음 배송").
//   모두 마감된 회차라 원래 도착일이 지났다. MY 목록에서는 scenario 'mypage-redelivery'로 함께 본다.
// 재배송 예정은 기준 시각 이틀 뒤 오전 7시(한국 시간)라 언제 찍어도 앞으로 올 날짜다.
const REDELIVERY_AT = new Date(
  `${kstDate(after(visualNow(), 48), '-')}T07:00:00+09:00`,
).toISOString();
const REDELIVERY_NOT_REQUIRED = {
  required: false,
  holdAt: null,
  chargeId: null,
  status: 'NOT_REQUIRED',
  canPay: false,
  paid: false,
  requiresRecovery: false,
};
/** 고객 사유로 보류된 뒤의 주문. payment: 'MISSING'(결제 전) | 'PAID'(결제 뒤, 출발 전) | 'NOT_REQUIRED'(재배송 시작 뒤). */
function redeliveryOrder(id, sequence, status, payment, nextDeliveryAt, extra = {}) {
  // API는 유료 재배송이 출발할 때 보류를 풀고(resolvedAt), 그 뒤로 결제 상태를 NOT_REQUIRED로 준다.
  const started = payment === 'NOT_REQUIRED';
  const chargeId = payment === 'MISSING' ? null : `charge-${id}`;
  return roundOrder(id, sequence, ROUND_CLOSED, status, [[2, 1]], {
    createdAt: after(CLOSED_ORDER_OPEN_AT, 52, Number(sequence.slice(-2))),
    updatedAt: after(HELD_AT, 2),
    deliveryHoldCount: 1,
    redeliveryChargeId: chargeId,
    redeliveryChargeHoldAt: chargeId ? HELD_AT : null,
    deliveryHold: {
      heldAt: HELD_AT,
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '받는 분과 연락이 닿지 않아 배송을 보류했습니다.',
      customerResponsible: true,
      redeliveryFee: 5000,
      nextContactAt: null,
      nextDeliveryAt,
      resolvedAt: started ? after(HELD_AT, 20) : null,
    },
    redeliveryPayment: started
      ? REDELIVERY_NOT_REQUIRED
      : {
          required: true,
          holdAt: HELD_AT,
          chargeId,
          status: payment,
          canPay: payment === 'MISSING',
          paid: payment === 'PAID',
          requiresRecovery: false,
        },
    ...extra,
  });
}
const REDELIVERY_ORDERS = [
  redeliveryOrder('order-redelivery-unpaid', '000041', 'PREPARING', 'MISSING', REDELIVERY_AT),
  redeliveryOrder('order-redelivery-paid', '000042', 'PREPARING', 'PAID', REDELIVERY_AT),
  redeliveryOrder('order-redelivery-no-date', '000043', 'PREPARING', 'PAID', null),
  redeliveryOrder(
    'order-redelivery-delivering',
    '000044',
    'DELIVERING',
    'NOT_REQUIRED',
    REDELIVERY_AT,
  ),
  // 재배송 예정은 보류 다음 날(수요일) 오전 7시 30분, 실제 완료는 그다음 날(목요일) 오전 8시 20분이다.
  redeliveryOrder(
    'order-redelivery-delivered',
    '000045',
    'DELIVERED',
    'NOT_REQUIRED',
    after(HELD_AT, 21),
    { deliveredAt: after(HELD_AT, 45, 50), updatedAt: after(HELD_AT, 45, 50) },
  ),
];
// 문구 택을 산 주문. 주문 목록에는 넣지 않고 주소로만 연다(tagTextScreens).
const TAG_ORDER = roundOrder('order-round-tag', '000060', ROUND_OPEN, 'ACCEPTED', [[0, 3]], {
  orderItems: [
    {
      ...orderItem(ROUND_OPEN, 0, 3),
      productName: TAG_PRODUCT.name,
      unitPrice: TAG_PRODUCT.price + TAG_PRICE,
      subtotalAmount: (TAG_PRODUCT.price + TAG_PRICE) * 3,
      selectedOptions: [
        { groupId: 'g1', groupName: '화분', choiceId: 'c1', choiceLabel: '기본 플라스틱 화분', priceDelta: 0 },
        { groupId: 'g-tag', groupName: '문구 택', choiceId: 'tag-on', choiceLabel: '문구 택 달기', priceDelta: TAG_PRICE },
      ],
      tagTexts: [
        { main: '엄마 사랑해요', sub: '늘 건강하고 행복하세요' },
        { main: '축 개업', sub: '' },
        { main: '생신 축하드립니다요', sub: '언제나 지금처럼 환하게 웃으세요!' },
      ],
    },
  ],
  productName: TAG_PRODUCT.name,
  totalAmount: (TAG_PRODUCT.price + TAG_PRICE) * 3,
  packageLabel: '김그린',
  createdAt: after(OPEN_ORDER_OPEN_AT, 3),
  updatedAt: after(OPEN_ORDER_OPEN_AT, 3, 10),
});
const DETAIL_ONLY_ORDERS = [
  ...REDELIVERY_ORDERS,
  roundOrder('order-round-held', '000040', ROUND_CLOSED, 'DELIVERY_HELD', [[2, 1]], {
    createdAt: after(CLOSED_ORDER_OPEN_AT, 52, 40),
    updatedAt: HELD_AT,
    deliveryHold: {
      heldAt: HELD_AT,
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '받는 분과 연락이 닿지 않아 배송을 보류했습니다.',
      customerResponsible: true,
      redeliveryFee: 5000,
      nextContactAt: null,
      nextDeliveryAt: null,
      resolvedAt: null,
    },
    redeliveryPayment: {
      required: true,
      holdAt: HELD_AT,
      chargeId: null,
      status: 'MISSING',
      canPay: true,
      paid: false,
      requiresRecovery: false,
    },
  }),
  ...detailStateOrders(),
];

/**
 * 주문 상세 화면이 구분해 보이는 나머지 상태(화면 전면 개편 R4). 주문 하나가 화면 하나다.
 * 시각은 같은 마감 회차의 주문과 같은 규칙이다(토요일 주문 → 화요일 배송).
 */
function detailStateOrders() {
  const closedAt = {
    createdAt: after(CLOSED_ORDER_OPEN_AT, 52, 40),
    updatedAt: HELD_AT,
  };
  const hold = (extra) => ({
    heldAt: HELD_AT,
    reasonCode: 'CUSTOMER_UNREACHABLE',
    reasonMessage: '받는 분과 연락이 닿지 않아 배송을 보류했습니다.',
    customerResponsible: true,
    redeliveryFee: 5000,
    nextContactAt: null,
    nextDeliveryAt: null,
    resolvedAt: null,
    ...extra,
  });
  const charge = (status, extra) => ({
    required: true,
    holdAt: HELD_AT,
    chargeId: status === 'MISSING' ? null : 'charge-visual',
    status,
    canPay: status === 'PENDING' || status === 'MISSING',
    paid: status === 'PAID',
    requiresRecovery: status === 'FAILED',
    ...extra,
  });
  const line = [[0, 1]];
  const [photo] = photoUrls(2);
  const longName =
    '동양란 만천홍 특대 세 줄기 도자기 화분 포장 (개업·승진·이전 축하 리본과 메시지 카드 포함)';
  const longItems = [0, 1, 2].map((index) => {
    const quantity = [12, 30, 9][index];
    const unitPrice = [1250000, 980000, 2400000][index];
    return {
      ...orderItem(ROUND_OPEN, index, quantity),
      productName: index === 1 ? longName : `${PRODUCTS[index].name} 대형 선물 포장`,
      unitPrice,
      subtotalAmount: unitPrice * quantity,
    };
  });
  // 회차가 아닌 예전 판매 방식(공동구매·거점 픽업) 주문. 새 화면에서도 읽히는지 본다.
  const legacy = (id, status, extra) => ({
    ...roundOrder(id, '000090', ROUND_CLOSED, status, line, closedAt),
    orderNumber: id,
    schemaVersion: 1,
    roundId: null,
    roundName: null,
    orderItems: [{ ...orderItem(ROUND_CLOSED, 0, 2), roundItemId: null }],
    totalAmount: PRODUCTS[0].price * 2 + 3000,
    deliveryFee: 3000,
    saleType: 'group',
    ...extra,
  });
  return [
    roundOrder('order-round-pending', '000041', ROUND_OPEN, 'PENDING', line, {
      createdAt: after(OPEN_ORDER_OPEN_AT, 9, 40),
      updatedAt: after(OPEN_ORDER_OPEN_AT, 9, 40),
    }),
    roundOrder('order-round-preparing', '000042', ROUND_CLOSED, 'PREPARING', [[0, 1], [1, 1]], closedAt),
    roundOrder('order-round-weather', '000043', ROUND_CLOSED, 'DELIVERY_HELD', line, {
      ...closedAt,
      deliveryHold: hold({
        reasonCode: 'WEATHER',
        reasonMessage: '폭설로 이천시 전역 배송을 멈췄습니다.',
        customerResponsible: false,
        redeliveryFee: null,
        nextContactAt: after(HELD_AT, 3),
        nextDeliveryAt: after(HELD_AT, 22, 30),
      }),
    }),
    roundOrder('order-round-charge-pending', '000044', ROUND_CLOSED, 'DELIVERY_HELD', line, {
      ...closedAt,
      deliveryHold: hold(),
      redeliveryPayment: charge('PENDING'),
      customerFaultClosureEnabled: true,
    }),
    roundOrder('order-round-charge-paid', '000045', ROUND_CLOSED, 'PREPARING', line, {
      ...closedAt,
      deliveryHold: hold(),
      redeliveryPayment: charge('PAID'),
    }),
    roundOrder('order-round-charge-failed', '000046', ROUND_CLOSED, 'DELIVERY_HELD', line, {
      ...closedAt,
      deliveryHold: hold({ reasonCode: 'ACCESS_UNAVAILABLE' }),
      redeliveryPayment: charge('FAILED'),
    }),
    roundOrder('order-round-photo', '000047', ROUND_CLOSED, 'DELIVERED', line, {
      ...closedAt,
      deliveryPhotoUrl: photo,
    }),
    roundOrder('order-round-reviewed', '000048', ROUND_CLOSED, 'REVIEWED', line, {
      ...closedAt,
      deliveryPhotoUrl: photo,
    }),
    roundOrder('order-round-closed-undelivered', '000049', ROUND_CLOSED, 'CLOSED_UNDELIVERED', line, {
      ...closedAt,
      deliveryHold: hold({ reasonCode: 'RECEIPT_REFUSED', resolvedAt: after(HELD_AT, 20) }),
      customerFaultClosure: { reasonCode: 'RECEIPT_REFUSED', closedAt: after(HELD_AT, 20) },
    }),
    roundOrder('order-round-timeout', '000050', ROUND_OPEN, 'CANCELLED', line, {
      cancelReason: 'timeout',
      createdAt: after(OPEN_ORDER_OPEN_AT, 2, 5),
      updatedAt: after(OPEN_ORDER_OPEN_AT, 2, 21),
    }),
    // 결제 금액이 달라 자동 취소되고 환불되는 주문(늦게 확인된 결제).
    roundOrder('order-round-mismatch', '000051', ROUND_OPEN, 'CANCELLED', line, {
      cancelReason: 'amount_mismatch',
      createdAt: after(OPEN_ORDER_OPEN_AT, 2, 35),
      updatedAt: after(OPEN_ORDER_OPEN_AT, 2, 50),
    }),
    // 배송 뒤 가게가 환불한 주문.
    roundOrder('order-round-refunded', '000052', ROUND_CLOSED, 'CANCELLED', line, {
      ...closedAt,
      cancelReason: '배송 중 꽃대가 부러져 전액 환불',
    }),
    {
      ...roundOrder('order-round-long', '000053', ROUND_OPEN, 'ACCEPTED', line, {
        createdAt: after(OPEN_ORDER_OPEN_AT, 9, 45),
        updatedAt: after(OPEN_ORDER_OPEN_AT, 9, 46),
      }),
      orderItems: longItems,
      totalAmount: longItems.reduce((sum, item) => sum + item.subtotalAmount, 0),
      deliveryAddress: {
        address: '경기도 이천시 부발읍 경충대로2092번길 아주긴이름의아파트단지 관리사무소 옆',
        addressDetail: '1204동 2503호 (공동현관은 경비실 호출)',
        zipCode: '17336',
      },
      requestNote: '부재 중이면 경비실에 맡겨 주세요.',
      canChangeDeliveryInfo: true,
    },
    legacy('order-group-recruiting', 'RECRUITING', { deliveryMethod: 'direct' }),
    legacy('order-hub-arrived', 'HUB_ARRIVED', { deliveryMethod: 'hub', pickupCode: '482913' }),
  ];
}

// ── MY: 저장 배송지(/auth/me)·알림 ──
const ME = {
  id: user.id,
  email: user.email,
  name: user.name,
  phone: '010-1234-5678',
  role: 'consumer',
  storeId: null,
  providers: ['kakao'],
  savedAddresses: [
    {
      id: 'address-home',
      label: '집',
      address: DELIVERY_ADDRESS.address,
      addressDetail: DELIVERY_ADDRESS.addressDetail,
      zipCode: DELIVERY_ADDRESS.zipCode,
      isDefault: true,
    },
    {
      id: 'address-office',
      label: '회사',
      address: '경기도 이천시 부악로 40',
      addressDetail: '3층',
      zipCode: '17383',
      isDefault: false,
    },
  ],
  fcmToken: null,
  createdAt: CREATED_AT,
  updatedAt: '2026-09-28T01:00:00.000Z',
};

function notification(id, orderId, templateCode, message, sentAt) {
  return {
    id,
    userId: user.id,
    orderId,
    channel: 'alimtalk',
    templateCode,
    variables: {},
    message,
    phone: '010-1234-5678',
    fcmToken: null,
    status: 'sent',
    sentAt,
    errorMessage: null,
    createdAt: sentAt,
  };
}
// 알림은 그 주문의 상태가 바뀐 시각에 보낸 것이다. 문구 안 회차 이름·도착 시각·주문번호도 회차·주문에서 만든다.
const NOTIFICATIONS = [
  notification(
    'notice-0003',
    ORDER_ACCEPTED.id,
    'ROUND_ORDER_CONFIRMED',
    `[그린러브] ${ROUND_OPEN.name} 주문이 접수되었습니다. ${kstWeekdayHour(ROUND_OPEN.schedule.deliveryEndAt)}까지 문 앞에 배송합니다.`,
    ORDER_ACCEPTED.updatedAt,
  ),
  notification(
    'notice-0002',
    ORDER_CANCELLED.id,
    'ORDER_CANCELLED',
    `[그린러브] 주문(${ORDER_CANCELLED.orderNumber})이 취소되었습니다. 결제 금액은 3~5영업일 안에 환불됩니다.`,
    ORDER_CANCELLED.updatedAt,
  ),
  notification(
    'notice-0001',
    ORDER_DELIVERING.id,
    'ORDER_DELIVERING',
    '[그린러브] 주문하신 동양란 v3가 배송을 시작했습니다.',
    ORDER_DELIVERING.updatedAt,
  ),
];

/**
 * 브라우저 저장소에만 있는 장바구니·결제 대상. fixture 경로로는 채울 수 없다.
 * 캡처 전에 addInitScript 등으로 넣으면 장바구니·결제 화면이 채워진다(현재 shots.mjs는 쓰지 않는다).
 * - localStorage['greenhub_cart']: 장바구니(useCart)
 * - sessionStorage['checkout_cart']: 결제 대상(/checkout?from=cart)
 */
const CART_ITEMS = [
  [0, 1],
  [2, 1],
].map(([index, quantity]) => {
  const product = PRODUCTS[index];
  return {
    productId: product.id,
    name: product.name,
    price: product.price,
    image: product.images[0] ?? '',
    quantity,
    saleType: 'normal',
    deliveryMethod: 'direct',
    storeId: STORE_ID,
    roundId: 'round-open',
    roundItemId: `round-open-item-${index + 1}`,
    roundPrice: product.price,
  };
});
export const browserStorage = {
  localStorage: { greenhub_cart: JSON.stringify(CART_ITEMS) },
  sessionStorage: { checkout_cart: JSON.stringify(CART_ITEMS) },
};
// 장바구니 빈 상태·품절 상품 포함 상태(화면 확인 전용).
const emptyCartStorage = { localStorage: { greenhub_cart: '[]' }, sessionStorage: {} };
const soldOutCartItems = [
  [0, 1],
  [1, 1],
].map(([index, quantity]) => {
  const product = PRODUCTS[index];
  return {
    productId: product.id,
    name: product.name,
    price: product.price,
    image: product.images[0] ?? '',
    quantity,
    saleType: 'normal',
    deliveryMethod: 'direct',
    storeId: STORE_ID,
    roundId: 'round-open',
    roundItemId: `round-open-item-${index + 1}`,
    roundPrice: product.price,
  };
});
const soldOutCartStorage = {
  localStorage: { greenhub_cart: JSON.stringify(soldOutCartItems) },
  sessionStorage: {},
};
// 긴 이름과 큰 금액(가로 넘침 확인). 검증 응답의 단가는 상품 가격이라 단가는 그대로 두고 수량으로 금액을 키운다.
const LONG_CART_ITEMS = CART_ITEMS.map((item, index) => ({
  ...item,
  name: index === 0 ? '동양란 빅립 특대형 쌍대 백자 도자기 화분 개업 축하 선물용' : item.name,
  quantity: index === 0 ? 99 : item.quantity,
}));
const longCartStorage = {
  localStorage: { greenhub_cart: JSON.stringify(LONG_CART_ITEMS) },
  sessionStorage: { checkout_cart: JSON.stringify(LONG_CART_ITEMS) },
};
// 회차가 아닌 예전 판매 방식 상품. 배치와 동작이 그대로인지 본다(ui-redesign-plan.md Q11).
const LEGACY_CART_ITEMS = [
  {
    productId: PRODUCTS[0].id,
    name: PRODUCTS[0].name,
    price: PRODUCTS[0].price,
    image: PRODUCTS[0].images[0] ?? '',
    quantity: 2,
    saleType: 'normal',
    deliveryMethod: 'direct',
    storeId: STORE_ID,
  },
];
const legacyCartStorage = {
  localStorage: { greenhub_cart: JSON.stringify(LEGACY_CART_ITEMS) },
  sessionStorage: { checkout_cart: JSON.stringify(LEGACY_CART_ITEMS) },
};

// 문구 택을 고른 상품(수량은 화면마다)과 택이 없는 상품.
function tagCartStorage(quantity) {
  const items = JSON.stringify([
    {
      productId: TAG_PRODUCT.id,
      name: TAG_PRODUCT.name,
      price: TAG_PRODUCT.price + TAG_PRICE,
      image: TAG_PRODUCT.images[0],
      quantity,
      saleType: 'normal',
      deliveryMethod: 'direct',
      storeId: STORE_ID,
      roundId: 'round-open',
      roundItemId: 'round-open-item-1',
      roundPrice: TAG_PRODUCT.price,
      optionChoiceIds: ['c1', 'tag-on'],
      optionLabel: '화분: 기본 플라스틱 화분 · 문구 택: 문구 택 달기',
      optionPriceDelta: TAG_PRICE,
      asksTagText: true,
    },
    CART_ITEMS[1],
  ]);
  return { localStorage: { greenhub_cart: items }, sessionStorage: { checkout_cart: items } };
}

// ── 팔도감 벤치마킹 비교 기능 응답(기능이 꺼진 화면은 부르지 않는다) ──
const REVIEW_STATS = {
  'product-1': { count: 24, average: 4.8 },
  'product-2': { count: 9, average: 4.6 },
};
// 후기는 지난 회차들이 도착한 다음 날(수요일)에 한 주 간격으로 달렸다. 판매 중 회차 주문 시작 기준 상대값이다.
const REVIEWS = [
  {
    id: 'review-1',
    productId: 'product-1',
    rating: 5,
    text: '꽃대가 사진보다 튼실하게 왔어요. 화요일 아침에 정확히 문 앞에 있었습니다.',
    authorName: '이*연',
    createdAt: after(OPEN_ORDER_OPEN_AT, -23),
  },
  {
    id: 'review-2',
    productId: 'product-1',
    rating: 5,
    text: '도자기 화분으로 골랐는데 선물하기 좋네요. 관리법 카드도 들어 있었어요.',
    authorName: '정*호',
    createdAt: after(OPEN_ORDER_OPEN_AT, -188),
  },
  {
    id: 'review-3',
    productId: 'product-1',
    rating: 4,
    text: '반쯤 핀 상태로 와서 일주일 뒤에 활짝 폈어요.',
    authorName: '최*은',
    createdAt: after(OPEN_ORDER_OPEN_AT, -353),
  },
];
const benchmarkRoutes = [
  ['GET', /^\/stores\/[^/]+\/review-stats$/, () => ({ body: REVIEW_STATS })],
  [
    'GET',
    /^\/products\/([^/]+)\/reviews$/,
    ({ params: [id] }) => {
      const items = REVIEWS.filter((review) => review.productId === id);
      return { body: { summary: REVIEW_STATS[id] ?? { count: 0, average: 0 }, items } };
    },
  ],
  ['GET', /^\/orders\/[^/]+\/reviews$/, () => ({ body: [] })],
  ['GET', /^\/me\/restock-subscriptions$/, () => ({ body: [] })],
  ['POST', /^\/stores\/[^/]+\/product-requests$/, () => ({ body: { id: 'request-visual' } })],
  ['POST', /^\/partner-inquiries$/, () => ({ body: { id: 'inquiry-visual' } })],
];

/**
 * 화면별 상황. 캡처 스크립트가 화면을 열기 전에 이 경로들을 기본 경로 앞에 끼운다.
 * - scheduled: 판매 중·지난 회차 없이 다음 회차만 예정된 주(오픈 알림·빈 지난 회차 숨김).
 * - round-closed: 주문이 방금 끝나고 배송은 아직인 회차가 홈에 보이는 때.
 * - round-full: 마감 시각은 남았지만 자리가 모두 찬 회차(홈·상품·상품 탭·장바구니·결제).
 * - round-delivered: 배송까지 끝난 회차만 있는 때.
 * - round-upcoming: 주문 시작 시각이 아직 오지 않은 회차가 홈에 보이는 때.
 * - rounds-error: 공개 회차 목록 조회 실패.
 * - rounds-slow: 공개 회차 목록 응답이 오지 않는 동안(불러오는 중).
 * - item-closed: 판매 중 회차에서 첫 상품만 판매 종료.
 * - product-failed: 상품 조회 실패(/products/product-failed). 서버가 미리 읽은 상품과 겹치지 않게 따로 둔 주소다.
 * - legacy-store: 회차를 쓰지 않는 판매 방식(legacy)의 가게.
 */
export const scenarioRoutes = {
  // 로그인 오류 화면: 가짜 API가 자격 정보 실패(401)를 돌려준다.
  'login-failed': [
    ['POST', /^\/auth\/login$/, () => ({ status: 401, body: { message: 'Invalid credentials' } })],
  ],
  // 기능 플래그 화면(UI 교체 P5 E 묶음): 입점 문의 거절·구매 내역 빈 상태·조회 실패.
  'partner-reject': [
    [
      'POST',
      /^\/partner-inquiries$/,
      () => ({ status: 400, body: { message: '연락처 형식을 확인해 주세요.' } }),
    ],
  ],
  'purchase-history-empty': [['GET', /^\/orders$/, () => ({ body: [] })]],
  'purchase-history-error': [
    ['GET', /^\/orders$/, () => ({ status: 500, body: { message: '서버 오류' } })],
  ],
  // 주문 생성 거절(서버 확정 거절 4xx): 결제 화면의 오류 안내(role=alert)를 찍는다.
  'order-reject': [
    [
      'POST',
      /^\/stores\/[^/]+\/orders$/,
      () => ({ status: 409, body: { message: '회차 판매 수량이 모두 찼습니다. 장바구니를 다시 확인해 주세요.' } }),
    ],
  ],
  // 장바구니 구매 가능 여부 확인: 오래 걸리는 동안(불러오는 중), 실패(다시 확인), 일부 상품 품절·제외.
  'cart-validation-slow': [
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      ({ body }) => ({ ...createCartValidationResponse(body), delay: 60_000 }),
    ],
  ],
  'cart-validation-error': [
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      () => ({ status: 500, body: { message: '서버 오류' } }),
    ],
  ],
  'cart-excluded': [
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      ({ body }) => {
        let request = {};
        try {
          request = JSON.parse(body || '{}');
        } catch {
          /* 빈 본문 */
        }
        const lines = Array.isArray(request.roundItems) ? request.roundItems : [];
        if (lines.some((line) => String(line.roundItemId).endsWith('-item-2'))) {
          return { status: 409, body: { message: '회차 상품 수량이 마감되었습니다.' } };
        }
        return createCartValidationResponse(body);
      },
    ],
  ],
  // 장바구니에 담아 둔 회차의 주문이 마감된 뒤(장바구니·결제 화면).
  'cart-round-closed': [
    ...publicRoundsRoute(() => [
      { ...ROUND_OPEN, status: 'CLOSED', closeReason: 'SCHEDULE_ENDED' },
      ...SALE_ROUNDS.filter((round) => round.status === 'CLOSED'),
    ]),
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      () => ({ status: 409, body: { message: '주문 마감된 회차입니다.' } }),
    ],
  ],
  'round-full': [
    ...publicRoundsRoute(() => [
      { ...ROUND_OPEN, status: 'CLOSED', closeReason: 'CAPACITY' },
      ...SALE_ROUNDS.filter((round) => round.status === 'CLOSED'),
    ]),
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      () => ({ status: 409, body: { message: '현재 주문 가능한 회차가 아닙니다.' } }),
    ],
  ],
  'round-delivered': publicRoundsRoute(() =>
    SALE_ROUNDS.filter((round) => round.status === 'CLOSED'),
  ),
  // 주문 완료 화면 상태: 결제 확인 중(PENDING).
  'order-pending': [
    [
      'GET',
      /^\/orders\/order-round-accepted$/,
      () => ({ body: { ...ORDER_ACCEPTED, status: 'PENDING' } }),
    ],
  ],
  // 주문 생성 응답을 늦춘다: 결제 버튼의 처리 중 상태(비활성·"처리 중...")를 찍는다.
  'order-slow': [
    [
      'POST',
      /^\/stores\/[^/]+\/orders$/,
      ({ body }) => ({ ...createOrderResponse(body), delay: 30_000 }),
    ],
  ],
  // 주문 상세: 권한 없음(남의 주문)·조회 실패·취소/구매 확정이 반영된 뒤·처리 중.
  'order-forbidden': [
    ['GET', /^\/orders\/[^/]+$/, () => ({ status: 403, body: { message: '권한 없음' } })],
  ],
  'order-read-error': [
    ['GET', /^\/orders\/[^/]+$/, () => ({ status: 500, body: { message: '서버 오류' } })],
  ],
  'order-now-cancelled': [
    [
      'GET',
      /^\/orders\/([^/]+)$/,
      ({ params: [id] }) => ({
        body: { ...findOrder(id), status: 'CANCELLED', cancelReason: '고객 요청' },
      }),
    ],
  ],
  'order-now-reviewed': [
    [
      'GET',
      /^\/orders\/([^/]+)$/,
      ({ params: [id] }) => ({ body: { ...findOrder(id), status: 'REVIEWED' } }),
    ],
  ],
  'order-cancel-slow': [
    [
      'PATCH',
      /^\/stores\/[^/]+\/orders\/[^/]+\/cancel$/,
      () => ({ body: {}, delay: 60_000 }),
    ],
  ],
  'order-cancel-uncertain': [
    [
      'PATCH',
      /^\/stores\/[^/]+\/orders\/[^/]+\/cancel$/,
      () => ({ status: 500, body: { message: '서버 오류' } }),
    ],
    ['GET', /^\/orders\/[^/]+$/, () => ({ status: 500, body: { message: '서버 오류' } })],
  ],
  // MY 주문 목록에 모든 상태를 한 번에 놓는다.
  'mypage-statuses': [
    [
      'GET',
      /^\/orders$/,
      () => ({
        body: [
          ...DETAIL_ONLY_ORDERS.filter((o) => o.schemaVersion === 2),
          ...ORDERS,
          ...DETAIL_ONLY_ORDERS.filter((o) => o.schemaVersion !== 2),
        ],
      }),
    ],
  ],
  'mypage-slow': [['GET', /^\/orders$/, () => ({ body: ORDERS, delay: 60_000 })]],
  'addresses-long': [
    [
      'GET',
      /^\/auth\/me$/,
      () => ({
        body: {
          ...ME,
          savedAddresses: [
            {
              id: 'address-long',
              label: '부모님 댁 아래층 이모네 가게(평일 낮에만)',
              address: '경기도 이천시 부발읍 경충대로2092번길 아주긴이름의아파트단지 관리사무소 옆',
              addressDetail: '1204동 2503호 (공동현관은 경비실 호출)',
              zipCode: '17336',
              isDefault: false,
            },
            ...ME.savedAddresses,
          ],
        },
      }),
    ],
  ],
  // 알림 색(일반·마감 임박·문제)과 주문이 없는 알림.
  'notifications-kinds': [
    [
      'GET',
      /^\/notifications\/me$/,
      () => ({
        body: {
          items: [
            ['ORDER_DELIVERY_HELD', ORDER_DELIVERING.id, '동양란 v3'],
            ['ORDER_REDELIVERY_PAYMENT_REQUESTED', ORDER_DELIVERING.id, '동양란 v3'],
            ['GROUP_DEADLINE_SOON', null, '동양란 만천홍 특대 세 줄기 도자기 화분 포장 (개업·승진·이전 축하 리본 포함)'],
            ['ORDER_DELIVERED', ORDER_ACCEPTED.id, '동양란 빅립'],
            ['CUSTOMER_NOTICE_FAILED', null, '동양란 빅립'],
          ].map(([code, orderId, productName], i) =>
            notification(
              `notice-kind-${i}`,
              orderId,
              code,
              JSON.stringify({ productName }),
              hoursFromNow(-(i * 20 + 0.5)),
            ),
          ),
        },
      }),
    ],
  ],
  // MY 빈 상태·조회 실패(UI 교체 P5 마이페이지 묶음): 주문·배송지·알림 목록이 비었거나 조회가 실패한 화면.
  'mypage-empty': [['GET', /^\/orders$/, () => ({ body: [] })]],
  // 배송 보류가 있었던 주문만 모은 MY 목록: 상태마다 카드 첫 줄의 도착일이 어떻게 다른지 본다.
  'mypage-redelivery': [['GET', /^\/orders$/, () => ({ body: REDELIVERY_ORDERS })]],
  'mypage-error': [['GET', /^\/orders$/, () => ({ status: 500, body: { message: '서버 오류' } })]],
  'addresses-empty': [['GET', /^\/auth\/me$/, () => ({ body: { ...ME, savedAddresses: [] } })]],
  'addresses-error': [['GET', /^\/auth\/me$/, () => ({ status: 500, body: { message: '서버 오류' } })]],
  'notifications-empty': [['GET', /^\/notifications\/me$/, () => ({ body: { items: [] } })]],
  // 검색 화면의 상품 조회 실패: 검색어가 있어도 오류 안내만 보이고 결과 없음이 겹치지 않는지 본다.
  'products-error': [['GET', /^\/products$/, () => ({ status: 500, body: { message: '서버 오류' } })]],
  'notifications-error': [
    ['GET', /^\/notifications\/me$/, () => ({ status: 500, body: { message: '서버 오류' } })],
  ],
  // 공용 틀(UI 교체 P5 A 묶음): 화면 오류 안내(app/error.tsx). 금액이 빠진 주문은 MY 주문 카드가 그리다 예외를 던진다.
  'render-error': [
    [
      'GET',
      /^\/orders$/,
      () => ({ body: [{ id: 'order-broken', status: 'ACCEPTED', createdAt: hoursFromNow(-24) }] }),
    ],
  ],
  'round-closed': publicRoundsRoute(() => [
    saleRound('round-just-closed', 'CLOSED', JUST_CLOSED_SCHEDULE, {
      orderedDeliveryAddresses: 9,
      orderedItemQuantity: 21,
    }),
    ...SALE_ROUNDS.filter((round) => round.status === 'CLOSED'),
  ]),
  'round-upcoming': publicRoundsRoute(() => [
    saleRound('round-upcoming', 'SCHEDULED', UPCOMING_SCHEDULE),
    ...SALE_ROUNDS.filter((round) => round.status === 'CLOSED'),
  ]),
  'rounds-error': [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      () => ({ status: 500, body: { message: '서버 오류' } }),
    ],
  ],
  'rounds-slow': [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      ({ url }) => ({ body: { items: publicRoundList(url, publicRounds) }, delay: 60_000 }),
    ],
  ],
  'item-closed': [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      ({ url }) => ({
        body: {
          items: publicRoundList(url, publicRounds).map((round) =>
            round.id === 'round-open' && round.items
              ? {
                  ...round,
                  items: round.items.map((item, i) => (i === 0 ? { ...item, status: 'CLOSED' } : item)),
                }
              : round,
          ),
        },
      }),
    ],
  ],
  'product-failed': [
    [
      'GET',
      /^\/products\/product-failed$/,
      () => ({ status: 500, body: { message: '서버 오류' } }),
    ],
  ],
  'legacy-store': [
    [
      'GET',
      /^\/stores\/[^/]+\/public-profile$/,
      () => ({ body: { ...PUBLIC_PROFILE, salesMode: 'legacy' } }),
    ],
  ],
  // 상세만 보는 상품(DETAIL_PRODUCTS)을 판매 중 회차에 넣는다.
  'detail-products': [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      () => ({
        body: {
          items: [
            { ...ROUND_OPEN, items: roundItems(ROUND_OPEN, [...PRODUCTS, ...DETAIL_PRODUCTS]) },
          ],
        },
      }),
    ],
  ],
  // 문구 택을 파는 회차. 상품 화면·장바구니·결제 화면이 함께 쓴다.
  'tag-text': [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      () => ({
        body: { items: [{ ...ROUND_OPEN, items: roundItems(ROUND_OPEN, TAG_ROUND_PRODUCTS) }] },
      }),
    ],
    [
      'POST',
      /^\/stores\/[^/]+\/orders\/validate-cart$/,
      ({ body }) => createCartValidationResponse(body, TAG_ROUND_PRODUCTS),
    ],
  ],
  scheduled: [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      ({ url }) => ({
        body: {
          items: publicRoundList(
            url,
            SALE_ROUNDS.filter((round) => round.status === 'SCHEDULED'),
          ),
        },
      }),
    ],
  ],
};

/** 공개 회차 목록만 바꾸는 상황. */
function publicRoundsRoute(rounds) {
  return [
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/public$/,
      ({ url }) => ({ body: { items: publicRoundList(url, rounds()) } }),
    ],
  ];
}

const notFound = (message) => ({ status: 404, body: { message } });
const publicRounds = SALE_ROUNDS;

/** 공개 회차 상세(상품 포함). 상세 경로와 목록 `?include=items` 응답이 같은 모양을 쓴다. */
function publicRoundDetail(round) {
  // 비교 기능(demand-signals): showDemandSignals 가게만 API가 붙여 준다.
  const items = roundItems(round).map((item) => {
    const previousRoundPrice =
      round.status === 'OPEN' ? PREVIOUS_ROUND_PRICES[item.productId] : undefined;
    return {
      ...item,
      demand: { remainingQuantity: Math.max(0, item.saleLimitQuantity - item.orderedQuantity) },
      ...(previousRoundPrice === undefined ? {} : { previousRoundPrice }),
    };
  });
  return { ...round, items, demand: { buyerCount: round.counters.orderedDeliveryAddresses } };
}

/**
 * 공개 회차 목록. 앱은 `?include=items&past=N`으로 판매 예정·판매 중 전부와 최신 지난 회차 N개를
 * 상품까지 한 번에 받는다(API sale-rounds.controller `include=items`). 그 밖에는 회차만 준다.
 */
function publicRoundList(url, rounds) {
  if (url.searchParams.get('include') !== 'items') return rounds;
  const past = Number(url.searchParams.get('past') ?? 0);
  const live = rounds.filter((r) => r.status === 'SCHEDULED' || r.status === 'OPEN');
  const closed = rounds
    .filter((r) => r.status === 'CLOSED' || r.status === 'COMPLETED')
    .sort((a, b) => b.schedule.orderOpenAt.localeCompare(a.schedule.orderOpenAt))
    .slice(0, past);
  return [...live, ...closed].map(publicRoundDetail);
}

/**
 * 주문 생성(POST /stores/:storeId/orders) 응답. 결제 버튼을 누른 화면이 이 응답으로 결제창(PortOne stub)을 연다.
 * 금액은 앱이 보낸 회차 상품·옵션으로 계산한다(앱은 장바구니 금액과 다르면 결제창을 열지 않는다).
 * orderId는 주문 완료·주문 상세 화면이 읽는 기존 주문을 돌려준다(결제 완료 뒤 이동 화면을 그대로 찍는다).
 */
function createOrderResponse(body) {
  let request = {};
  try {
    request = JSON.parse(body || '{}');
  } catch {
    /* 빈 본문 */
  }
  const lines = Array.isArray(request.roundItems)
    ? request.roundItems
    : [{ roundItemId: null, productId: request.productId, quantity: request.quantity }];
  let amount = 0;
  const names = [];
  for (const line of lines) {
    const index = line.roundItemId
      ? Number(String(line.roundItemId).split('-item-')[1]) - 1
      : PRODUCTS.findIndex((p) => p.id === line.productId);
    const product = PRODUCTS[index];
    if (!product) continue;
    const delta = (product.options ?? [])
      .flatMap((group) => group.choices)
      .filter((choice) => (line.optionChoiceIds ?? []).includes(choice.id))
      .reduce((sum, choice) => sum + choice.priceDelta, 0);
    amount += (product.price + delta) * Number(line.quantity ?? 0);
    names.push(product.name);
  }
  const name = names.length > 1 ? `${names[0]} 외 ${names.length - 1}건` : (names[0] ?? '주문');
  return {
    body: { orderId: 'order-round-accepted', portonePaymentParams: { name, amount } },
  };
}

/** 장바구니 검증(POST /orders/validate-cart) 응답. 요청의 회차 상품만 그대로 돌려준다. */
function createCartValidationResponse(body, products = PRODUCTS) {
  let request = {};
  try {
    request = JSON.parse(body || '{}');
  } catch {
    /* 빈 본문 */
  }
  const lines = Array.isArray(request.roundItems) ? request.roundItems : [];
  const items = lines.map((line) => {
    const index = Number(String(line.roundItemId).split('-item-')[1]) - 1;
    const product = products[index];
    const delta = (product?.options ?? [])
      .flatMap((group) => group.choices)
      .filter((choice) => (line.optionChoiceIds ?? []).includes(choice.id))
      .reduce((sum, choice) => sum + choice.priceDelta, 0);
    const unitPrice = (product?.price ?? 0) + delta;
    return {
      roundItemId: line.roundItemId,
      productId: product?.id,
      quantity: line.quantity,
      unitPrice,
      subtotalAmount: unitPrice * line.quantity,
    };
  });
  return {
    body: {
      ok: true,
      salesMode: 'round_direct',
      roundId: request.roundId ?? 'round-open',
      itemQuantityTotal: items.reduce((sum, item) => sum + item.quantity, 0),
      totalAmount: items.reduce((sum, item) => sum + item.subtotalAmount, 0),
      items,
    },
  };
}

function findOrder(id) {
  return [...ORDERS, ...DETAIL_ONLY_ORDERS, TAG_ORDER].find((o) => o.id === id);
}

/** [메서드, 경로 정규식, 처리 함수] — 첫 일치가 응답한다. 처리 함수는 { status?, body, delay? }를 돌려준다. */
export const routes = [
  // 장바구니·결제 화면이 읽는 서버 검증 응답(쓰기 요청이지만 화면이 응답 내용을 쓴다).
  // 화면이 보낸 회차 상품만 그대로 돌려준다(품절 상품을 빼고 보내면 응답에서도 빠진다).
  [
    'POST',
    /^\/stores\/[^/]+\/orders\/validate-cart$/,
    ({ body }) => createCartValidationResponse(body),
  ],
  ['POST', /^\/stores\/[^/]+\/orders$/, ({ body }) => createOrderResponse(body)],
  // 주문 상세의 결제·취소·구매 확정. 화면이 응답의 주문 번호·상태를 확인하므로 실제 API와 같은 모양으로 답한다.
  // 조회 응답은 그대로라 취소·구매 확정 뒤에는 "상태 재확인 필요"가 된다. 바뀐 상태는 steps의 scenario로 준다.
  [
    'POST',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/payment-resume$/,
    ({ params: [id] }) => {
      const order = findOrder(id);
      return {
        body: {
          orderId: id,
          portonePaymentParams: { name: order.productName, amount: order.totalAmount },
        },
      };
    },
  ],
  [
    'POST',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/redelivery-fee$/,
    ({ params: [id] }) => {
      const amount = findOrder(id).deliveryHold.redeliveryFee;
      const paymentId = 'order-charge-charge-visual';
      return {
        body: {
          id: 'charge-visual',
          orderId: id,
          storeId: STORE_ID,
          type: 'REDELIVERY_FEE',
          status: 'PENDING',
          amount,
          customerResponsible: true,
          portonePaymentId: paymentId,
          portonePaymentParams: { paymentId, amount, name: '고객 사유 재배송비' },
        },
      };
    },
  ],
  [
    'PATCH',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/cancel$/,
    ({ params: [id] }) => ({ body: { orderId: id, status: 'CANCELLED' } }),
  ],
  [
    'PATCH',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/review$/,
    ({ params: [id] }) => ({ body: { orderId: id, status: 'REVIEWED' } }),
  ],
  // 홈·하단 메뉴·상품 상세: 일반 상품만 둔다(공동구매 목록은 비움).
  [
    'GET',
    /^\/products$/,
    ({ url }) => ({ body: url.searchParams.get('saleType') === 'group' ? [] : PRODUCTS }),
  ],
  [
    'GET',
    /^\/products\/([^/]+)$/,
    ({ params: [id] }) => {
      const product = [...PRODUCTS, ...DETAIL_PRODUCTS, TAG_PRODUCT].find((p) => p.id === id);
      return product ? { body: product } : notFound('상품 없음');
    },
  ],
  [
    'GET',
    /^\/stores\/([^/]+)\/public-profile$/,
    ({ params: [id] }) => (id === STORE_ID ? { body: PUBLIC_PROFILE } : notFound('스토어 없음')),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/sale-rounds\/public$/,
    ({ url }) => ({ body: { items: publicRoundList(url, publicRounds) } }),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/sale-rounds\/public\/([^/]+)$/,
    ({ params: [id] }) => {
      const round = publicRounds.find((r) => r.id === id);
      return round ? { body: publicRoundDetail(round) } : notFound('회차 없음');
    },
  ],
  [
    'GET',
    /^\/varieties\/([^/]+)$/,
    ({ params: [id] }) => (id === VARIETY.id ? { body: VARIETY } : notFound('품종 없음')),
  ],
  ['GET', /^\/banner$/, () => ({ body: BANNER })],
  // MY 주문 목록·주문 상세·주문 완료
  ['GET', /^\/orders$/, () => ({ body: ORDERS })],
  [
    'GET',
    /^\/orders\/([^/]+)$/,
    ({ params: [id] }) => {
      const order = findOrder(id);
      return order ? { body: order } : notFound('주문 없음');
    },
  ],
  // 배송지(useAddresses는 /auth/me의 savedAddresses를 읽는다)
  ['GET', /^\/auth\/me$/, () => ({ body: ME })],
  ['GET', /^\/notifications\/me$/, () => ({ body: { items: NOTIFICATIONS } })],
  ...benchmarkRoutes,
];

// 결제 화면 "결제 직전 확인" 체크박스의 접근성 이름. 앱 글자와 같아야 한다
// (apps/consumer/src/app/checkout/_components/CheckoutForm.tsx의 Checkbox label).
const CHECKOUT_CONFIRM = '주문 상품·수량·회차 가격을 확인했어요(필수)';

// ── 판매자 앱이 여는 상품 상세 미리보기: 저장 전 값(packages/shared/src/product-preview.ts) ──
export const PREVIEW_FULL = {
  product: DETAIL_PRODUCTS[0],
  variety: VARIETY,
  roundNote: null,
  storeName: STORE_NAME,
};
// 막 등록하기 시작한 상품: 사진 한 장뿐이고 이름과 가격이 비었다.
export const PREVIEW_BARE = {
  product: { name: '', price: 0, images: DETAIL_PRODUCTS[1].images },
  variety: null,
  roundNote: null,
  storeName: STORE_NAME,
};

/**
 * 자동 캡처 대상 화면. id는 파일 이름, group은 보고서 묶음이다.
 * auth: false면 로그인 없이 연다.
 * preview: 판매자 앱 역할의 시험 페이지가 상품 상세 미리보기를 iframe으로 열고 보낼 값(preview-parent.mjs).
 * devLogin: true는 하네스 전용 이메일 로그인 칸(E2E_TEST)을 쓰는 화면이다. 운영 빌드(--prod)에는 그 칸이 없어
 * 정상 판정에서 빠진다(셀러 firestore: true 화면과 같은 처리). dev 촬영으로 비교한다.
 */
export const screens = [
  { id: 'home', group: '둘러보기', title: '홈 · 회차 진행 중', path: '/', auth: false },
  {
    id: 'product-round-open',
    group: '둘러보기',
    title: '상품 상세 · 진행 중 회차',
    path: '/products/product-1?round=round-open',
    auth: false,
  },
  {
    id: 'product-round-soldout',
    group: '둘러보기',
    title: '상품 · 회차 품절',
    path: '/products/product-2?round=round-open',
    auth: false,
  },
  {
    id: 'product-round-closed',
    group: '둘러보기',
    title: '상품 상세 · 마감된 회차',
    path: '/products/product-3?round=round-closed',
    auth: false,
  },
  {
    id: 'product-full',
    group: '둘러보기',
    title: '상품 상세 · 사진 다섯 종류와 모든 칸을 채움',
    path: '/products/product-full?round=round-open',
    auth: false,
    scenario: 'detail-products',
  },
  {
    id: 'product-bare',
    group: '둘러보기',
    title: '상품 상세 · 사진 한 장뿐이고 글이 없음',
    path: '/products/product-bare?round=round-open',
    auth: false,
    scenario: 'detail-products',
  },
  // 상품 상세의 나머지 모양: 사진 없음, 판매 예정, 방금 마감, 판매 종료, 회차 밖 상품, 조회 실패, 불러오는 중, legacy.
  {
    id: 'product-no-photo',
    group: '둘러보기',
    title: '상품 상세 · 사진과 고르는 기준 없음',
    path: '/products/product-3?round=round-open',
    auth: false,
  },
  {
    id: 'product-round-upcoming',
    group: '둘러보기',
    title: '상품 상세 · 판매 예정 회차',
    path: '/products/product-1?round=round-upcoming',
    auth: false,
    scenario: 'round-upcoming',
  },
  {
    id: 'product-round-just-closed',
    group: '둘러보기',
    title: '상품 상세 · 방금 주문 마감(배송 전)',
    path: '/products/product-1?round=round-just-closed',
    auth: false,
    scenario: 'round-closed',
  },
  {
    id: 'product-round-full',
    group: '둘러보기',
    title: '상품 상세 · 자리가 모두 참',
    path: '/products/product-1?round=round-open',
    auth: false,
    scenario: 'round-full',
  },
  {
    id: 'product-item-closed',
    group: '둘러보기',
    title: '상품 상세 · 판매 종료',
    path: '/products/product-1?round=round-open',
    auth: false,
    scenario: 'item-closed',
  },
  {
    id: 'product-not-in-round',
    group: '둘러보기',
    title: '상품 상세 · 회차에 없는 상품',
    path: '/products/product-1?round=round-gone',
    auth: false,
    expectedErrors: ['status of 404 \\(Not Found\\).*/sale-rounds/public/round-gone'],
  },
  {
    id: 'product-rounds-error',
    group: '둘러보기',
    title: '상품 상세 · 회차 조회 실패',
    path: '/products/product-1?round=round-open',
    auth: false,
    scenario: 'rounds-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/sale-rounds/public'],
  },
  {
    id: 'product-error',
    group: '둘러보기',
    title: '상품 상세 · 상품 조회 실패',
    path: '/products/product-failed',
    auth: false,
    scenario: 'product-failed',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/products/product-failed'],
  },
  {
    id: 'product-loading',
    group: '둘러보기',
    title: '상품 상세 · 불러오는 중',
    path: '/products/product-1?round=round-open',
    auth: false,
    scenario: 'rounds-slow',
    viewport: true,
  },
  {
    id: 'product-legacy',
    group: '둘러보기',
    title: '상품 상세 · 회차를 쓰지 않는 가게',
    path: '/products/product-1',
    auth: false,
    scenario: 'legacy-store',
  },
  {
    id: 'preview-full',
    group: '둘러보기',
    title: '상품 상세 미리보기 · 모든 칸을 채움',
    path: PREVIEW_PARENT_PATH,
    auth: false,
    preview: { data: PREVIEW_FULL, height: 4480 },
  },
  {
    id: 'preview-bare',
    group: '둘러보기',
    title: '상품 상세 미리보기 · 사진 한 장, 이름과 가격 없음',
    path: PREVIEW_PARENT_PATH,
    auth: false,
    preview: { data: PREVIEW_BARE, height: 1780 },
  },
  {
    id: 'preview-direct',
    group: '둘러보기',
    title: '상품 상세 미리보기 · 판매자 앱 밖에서 직접 엶',
    path: '/preview/product',
    auth: false,
  },
  {
    id: 'login',
    group: '둘러보기',
    // 하네스는 E2E_TEST=true로 띄워서 운영에 없는 이메일 입력칸이 함께 보인다.
    title: '로그인 (이메일 칸은 하네스 전용)',
    path: '/login',
    auth: false,
  },
  {
    id: 'login-error',
    group: '둘러보기',
    title: '로그인 · 이메일 로그인 실패 (하네스 전용 칸)',
    path: '/login',
    auth: false,
    devLogin: true,
    scenario: 'login-failed',
    steps: [
      { fill: { label: '이메일', value: 'wrong@example.com' } },
      { fill: { label: '비밀번호', value: 'wrong-password' } },
      { click: '로그인' },
    ],
  },
  { id: 'cart', group: '구매', title: '장바구니', path: '/cart', storage: true },
  {
    id: 'cart-empty',
    group: '구매',
    title: '장바구니 · 비어 있음',
    path: '/cart',
    storage: emptyCartStorage,
  },
  {
    id: 'cart-validation-loading',
    group: '구매',
    title: '장바구니 · 확인 중',
    path: '/cart',
    storage: true,
    scenario: 'cart-validation-slow',
  },
  {
    id: 'cart-validation-error',
    group: '구매',
    title: '장바구니 · 확인 실패',
    path: '/cart',
    storage: true,
    scenario: 'cart-validation-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/orders/validate-cart\\)$'],
  },
  {
    id: 'cart-excluded',
    group: '구매',
    title: '장바구니 · 품절 상품 결제 대상 제외',
    path: '/cart',
    storage: soldOutCartStorage,
    scenario: 'cart-excluded',
    expectedErrors: ['status of 409 \\(Conflict\\).*/orders/validate-cart\\)$'],
  },
  {
    id: 'cart-long',
    group: '구매',
    title: '장바구니 · 긴 이름과 큰 금액',
    path: '/cart',
    storage: longCartStorage,
  },
  {
    id: 'cart-round-closed',
    group: '구매',
    title: '장바구니 · 주문 마감된 회차',
    path: '/cart',
    storage: true,
    scenario: 'cart-round-closed',
    expectedErrors: ['status of 409 \\(Conflict\\).*/orders/validate-cart\\)$'],
  },
  {
    id: 'cart-round-full',
    group: '구매',
    title: '장바구니 · 자리가 모두 참',
    path: '/cart',
    storage: true,
    scenario: 'round-full',
    expectedErrors: ['status of 409 \\(Conflict\\).*/orders/validate-cart\\)$'],
  },
  {
    id: 'cart-legacy',
    group: '구매',
    title: '장바구니 · 회차가 아닌 상품',
    path: '/cart',
    storage: legacyCartStorage,
  },
  { id: 'checkout', group: '구매', title: '결제', path: '/checkout?from=cart', storage: true },
  {
    id: 'checkout-long',
    group: '구매',
    title: '결제 · 긴 이름과 큰 금액',
    path: '/checkout?from=cart',
    storage: longCartStorage,
  },
  {
    id: 'checkout-round-closed',
    group: '구매',
    title: '결제 · 주문 마감된 회차',
    path: '/checkout?from=cart',
    storage: true,
    scenario: 'cart-round-closed',
  },
  {
    id: 'checkout-round-full',
    group: '구매',
    title: '결제 · 자리가 모두 참',
    path: '/checkout?from=cart',
    storage: true,
    scenario: 'round-full',
  },
  {
    id: 'checkout-legacy',
    group: '구매',
    title: '결제 · 회차가 아닌 상품',
    path: '/checkout?from=cart',
    storage: legacyCartStorage,
  },
  {
    id: 'checkout-invalid',
    group: '구매',
    title: '결제 · 결제할 상품 정보 없음',
    path: '/checkout?from=cart',
  },
  {
    id: 'order-success',
    group: '구매',
    title: '주문 완료',
    path: '/order/success?orderId=order-round-accepted',
  },
  {
    id: 'order-success-pending',
    group: '구매',
    title: '주문 완료 · 결제 확인 중',
    path: '/order/success?orderId=order-round-accepted',
    scenario: 'order-pending',
  },
  {
    id: 'order-success-received',
    group: '구매',
    title: '주문 완료 · 이미 진행 중인 주문',
    path: '/order/success?orderId=order-round-delivering',
  },
  {
    id: 'order-success-cancelled',
    group: '구매',
    title: '주문 완료 · 결제 취소',
    path: '/order/success?orderId=order-round-cancelled',
  },
  {
    id: 'order-success-failed',
    group: '구매',
    title: '주문 완료 · 결제 실패 복귀',
    path: '/order/success?paymentId=order-round-accepted&code=FAILURE_TYPE_PG',
  },
  {
    id: 'order-success-error',
    group: '구매',
    title: '주문 완료 · 주문 정보 확인 실패',
    path: '/order/success?orderId=missing-order',
    expectedErrors: ['status of 404 \\(Not Found\\).*/orders/missing-order\\)$'],
  },
  // ── 결제 동선 단계(UI 교체 P5): 누르고 적은 뒤의 화면·쓰기 요청 본문·결제창 호출 인자·접근성 의미를 남긴다 ──
  {
    id: 'product-quantity',
    group: '결제 동선',
    title: '상품 상세 · 수량 2개',
    path: '/products/product-1?round=round-open',
    steps: [{ press: '수량 늘리기' }],
  },
  {
    // 상단 바 장바구니 아이콘도 이름이 '장바구니'라 두 번째(아래 담기 버튼)를 누른다.
    id: 'product-add-to-cart',
    group: '결제 동선',
    title: '상품 상세 · 장바구니 담기 → 장바구니',
    path: '/products/product-1?round=round-open',
    expectPath: '/cart',
    steps: [{ press: '수량 늘리기' }, { press: '장바구니', nth: -1 }, { waitPath: '/cart' }],
  },
  {
    id: 'cart-quantity',
    group: '결제 동선',
    title: '장바구니 · 첫 상품 수량 늘림',
    path: '/cart',
    storage: true,
    steps: [{ press: '동양란 빅립 수량 늘리기' }],
  },
  {
    id: 'cart-to-checkout',
    group: '결제 동선',
    title: '장바구니 → 결제',
    path: '/cart',
    storage: true,
    expectPath: '/checkout',
    steps: [{ press: '2개 상품 한 번에 결제' }, { waitPath: '/checkout' }],
  },
  {
    id: 'checkout-request-note',
    group: '결제 동선',
    title: '결제 · 요청사항 입력',
    path: '/checkout?from=cart',
    storage: true,
    steps: [{ fill: { label: '요청사항 (선택)', value: '받는 분 김그린 010-0000-0000 / 문구: 개업을 축하합니다' } }],
  },
  {
    id: 'checkout-ready',
    group: '결제 동선',
    title: '결제 · 결제 버튼 직전(변경 확인)',
    path: '/checkout?from=cart',
    storage: true,
    steps: [{ check: CHECKOUT_CONFIRM }],
  },
  {
    id: 'checkout-processing',
    group: '결제 동선',
    title: '결제 · 처리 중(주문 생성 응답 대기)',
    path: '/checkout?from=cart',
    storage: true,
    scenario: 'order-slow',
    portone: 'success',
    steps: [
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
    ],
  },
  {
    id: 'checkout-rejected',
    group: '결제 동선',
    title: '결제 · 주문 생성 거절 안내',
    path: '/checkout?from=cart',
    storage: true,
    scenario: 'order-reject',
    portone: 'success',
    expectedErrors: ['status of 409 \\(Conflict\\).*/stores/store-visual-0001/orders\\)$'],
    steps: [
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
    ],
  },
  {
    id: 'checkout-pay-cancelled',
    group: '결제 동선',
    title: '결제 · 결제창 취소 안내',
    path: '/checkout?from=cart',
    storage: true,
    portone: 'cancel',
    steps: [
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
    ],
  },
  {
    // 결제 완료 응답을 받으면 주문 완료 화면으로 바꾼다(router.replace).
    id: 'checkout-paid',
    group: '결제 동선',
    title: '결제 · 결제 완료 → 주문 완료',
    path: '/checkout?from=cart',
    storage: true,
    portone: 'success',
    expectPath: '/order/success',
    steps: [
      { fill: { label: '요청사항 (선택)', value: '문 앞에 두세요' } },
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
      { waitPath: '/order/success' },
    ],
  },
  {
    // 상품 상세 '바로 구매'는 그 상품 하나로 결제 화면을 연다. 버튼 글자는 총 금액을 앞에 붙인 "N원 바로 구매"다(정규식).
    id: 'product-buy-now',
    group: '결제 동선',
    title: '상품 상세 → 바로 구매',
    path: '/products/product-1?round=round-open',
    expectPath: '/checkout',
    steps: [{ press: /원 바로 구매$/ }, { waitPath: '/checkout' }],
  },
  { id: 'mypage', group: 'MY', title: 'MY', path: '/mypage' },
  {
    id: 'order-accepted',
    group: 'MY',
    title: '주문 상세 · 결제 완료',
    path: '/mypage/orders/order-round-accepted',
  },
  {
    id: 'order-delivering',
    group: 'MY',
    title: '주문 상세 · 배송 중',
    path: '/mypage/orders/order-round-delivering',
  },
  {
    id: 'order-cancelled',
    group: 'MY',
    title: '주문 상세 · 취소',
    path: '/mypage/orders/order-round-cancelled',
  },
  { id: 'addresses', group: 'MY', title: '배송지', path: '/mypage/addresses' },
  { id: 'notifications', group: 'MY', title: '알림', path: '/mypage/notifications' },
  {
    id: 'notification-settings',
    group: 'MY',
    title: '알림 설정',
    path: '/mypage/notifications/settings',
  },
  { id: 'withdraw', group: 'MY', title: '회원 탈퇴', path: '/mypage/withdraw' },
  {
    id: 'withdraw-checked',
    group: 'MY',
    title: '회원 탈퇴 · 확인 체크',
    path: '/mypage/withdraw',
    steps: [{ check: '위 내용을 확인했고 탈퇴합니다.' }],
  },
  {
    id: 'mypage-redelivery',
    group: 'MY',
    title: 'MY · 재배송 주문 상태별',
    path: '/mypage',
    scenario: 'mypage-redelivery',
  },
  {
    id: 'order-redelivery-unpaid',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 전(재배송일 있음)',
    path: '/mypage/orders/order-redelivery-unpaid',
  },
  {
    id: 'order-redelivery-paid',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 뒤(재배송일 있음)',
    path: '/mypage/orders/order-redelivery-paid',
  },
  {
    id: 'order-redelivery-no-date',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 뒤(재배송일 없음)',
    path: '/mypage/orders/order-redelivery-no-date',
  },
  {
    id: 'order-redelivery-delivering',
    group: 'MY',
    title: '주문 상세 · 재배송 중',
    path: '/mypage/orders/order-redelivery-delivering',
  },
  {
    id: 'order-redelivery-delivered',
    group: 'MY',
    title: '주문 상세 · 재배송 완료(예정일과 완료일이 다름)',
    path: '/mypage/orders/order-redelivery-delivered',
  },
  { id: 'mypage-empty', group: 'MY', title: 'MY · 주문 없음', path: '/mypage', scenario: 'mypage-empty' },
  {
    id: 'mypage-error',
    group: 'MY',
    title: 'MY · 주문 조회 실패',
    path: '/mypage',
    scenario: 'mypage-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/orders\\?'],
  },
  {
    id: 'addresses-empty',
    group: 'MY',
    title: '배송지 · 없음',
    path: '/mypage/addresses',
    scenario: 'addresses-empty',
  },
  {
    id: 'addresses-error',
    group: 'MY',
    title: '배송지 · 조회 실패',
    path: '/mypage/addresses',
    scenario: 'addresses-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/auth/me\\)$'],
  },
  // 배송지 추가·수정 창(UI 교체 P5 마이페이지 묶음): 열린 창을 지금 보이는 화면으로 찍는다.
  {
    id: 'modal-address-add',
    group: 'MY',
    title: '배송지 · 추가 창',
    path: '/mypage/addresses',
    steps: [{ click: '+ 배송지 추가' }],
    viewport: true,
  },
  {
    id: 'modal-address-filled',
    group: 'MY',
    title: '배송지 · 추가 창(입력)',
    path: '/mypage/addresses',
    steps: [
      { click: '+ 배송지 추가' },
      { fill: { label: '이름 *', value: '부모님 댁' } },
      { fill: { label: '우편번호 *', value: '48058' } },
      { fill: { label: '주소 *', value: '부산 해운대구 센텀중앙로 79' } },
    ],
    viewport: true,
  },
  {
    id: 'modal-address-error',
    group: 'MY',
    title: '배송지 · 추가 창(필수 입력 안내)',
    path: '/mypage/addresses',
    steps: [{ click: '+ 배송지 추가' }, { click: '저장' }],
    viewport: true,
  },
  {
    id: 'modal-address-edit',
    group: 'MY',
    title: '배송지 · 수정 창',
    path: '/mypage/addresses',
    steps: [{ click: '수정' }],
    viewport: true,
  },
  // 되돌릴 수 없는 동작의 확인창(주문 취소·배송지 삭제): 열린 창을 지금 보이는 화면으로 찍는다.
  // 버튼은 접근성 이름으로 누른다('삭제'는 배송지마다 있어 첫째를 누른다).
  {
    id: 'modal-order-cancel',
    group: 'MY',
    title: '주문 상세 · 주문 취소 확인창',
    path: '/mypage/orders/order-round-accepted',
    steps: [{ press: '주문 취소' }],
    viewport: true,
  },
  {
    id: 'modal-address-delete',
    group: 'MY',
    title: '배송지 · 삭제 확인창',
    path: '/mypage/addresses',
    steps: [{ press: '삭제' }],
    viewport: true,
  },
  {
    id: 'notifications-empty',
    group: 'MY',
    title: '알림 · 없음',
    path: '/mypage/notifications',
    scenario: 'notifications-empty',
  },
  {
    id: 'notifications-error',
    group: 'MY',
    title: '알림 · 조회 실패',
    path: '/mypage/notifications',
    scenario: 'notifications-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/notifications/me'],
  },
  // 주문 상세·MY의 나머지 상태(화면 전면 개편 R4). 쓰기 요청과 결제창 인자는 parity.mjs가 비교한다.
  {
    id: 'order-pending',
    group: 'MY',
    title: '주문 상세 · 결제 확인 중(이어서 결제)',
    path: '/mypage/orders/order-round-pending',
  },
  {
    id: 'order-preparing',
    group: 'MY',
    title: '주문 상세 · 상품 준비 중',
    path: '/mypage/orders/order-round-preparing',
  },
  {
    id: 'order-held-weather',
    group: 'MY',
    title: '주문 상세 · 배송 보류(날씨)',
    path: '/mypage/orders/order-round-weather',
  },
  {
    id: 'order-held-fee',
    group: 'MY',
    title: '주문 상세 · 배송 보류(재배송비 결제 전)',
    path: '/mypage/orders/order-round-held',
  },
  {
    id: 'order-held-fee-pending',
    group: 'MY',
    title: '주문 상세 · 배송 보류(재배송비 결제 계속하기·종결 경고)',
    path: '/mypage/orders/order-round-charge-pending',
  },
  {
    id: 'order-held-fee-paid',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 뒤 배송 재개 대기',
    path: '/mypage/orders/order-round-charge-paid',
  },
  {
    id: 'order-held-fee-failed',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 문제(고객센터)',
    path: '/mypage/orders/order-round-charge-failed',
  },
  {
    id: 'order-delivered',
    group: 'MY',
    title: '주문 상세 · 배송 완료(사진·구매 확정)',
    path: '/mypage/orders/order-round-photo',
  },
  {
    id: 'order-reviewed',
    group: 'MY',
    title: '주문 상세 · 구매 확정',
    path: '/mypage/orders/order-round-reviewed',
  },
  {
    id: 'order-closed-undelivered',
    group: 'MY',
    title: '주문 상세 · 배송 종결(환불 없음)',
    path: '/mypage/orders/order-round-closed-undelivered',
  },
  {
    id: 'order-cancelled-timeout',
    group: 'MY',
    title: '주문 상세 · 취소(결제 시간 지남)',
    path: '/mypage/orders/order-round-timeout',
  },
  {
    id: 'order-cancelled-mismatch',
    group: 'MY',
    title: '주문 상세 · 취소(결제 금액 불일치 환불)',
    path: '/mypage/orders/order-round-mismatch',
  },
  {
    id: 'order-cancelled-refund',
    group: 'MY',
    title: '주문 상세 · 취소(배송 후 환불)',
    path: '/mypage/orders/order-round-refunded',
  },
  {
    id: 'order-long',
    group: 'MY',
    title: '주문 상세 · 긴 이름·큰 금액·배송지 변경',
    path: '/mypage/orders/order-round-long',
  },
  {
    id: 'order-group',
    group: 'MY',
    title: '주문 상세 · 공동구매 모집 중(예전 판매)',
    path: '/mypage/orders/order-group-recruiting',
  },
  {
    id: 'order-hub',
    group: 'MY',
    title: '주문 상세 · 거점 도착·픽업 코드(예전 판매)',
    path: '/mypage/orders/order-hub-arrived',
  },
  {
    id: 'order-missing',
    group: 'MY',
    title: '주문 상세 · 없는 주문',
    path: '/mypage/orders/missing-order',
    expectedErrors: ['status of 404 \\(Not Found\\).*/orders/missing-order'],
  },
  {
    id: 'order-forbidden',
    group: 'MY',
    title: '주문 상세 · 볼 수 없는 주문',
    path: '/mypage/orders/order-round-accepted',
    scenario: 'order-forbidden',
    expectedErrors: ['status of 403 \\(Forbidden\\).*/orders/order-round-accepted'],
  },
  {
    id: 'order-read-error',
    group: 'MY',
    title: '주문 상세 · 조회 실패',
    path: '/mypage/orders/order-round-accepted',
    scenario: 'order-read-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/orders/order-round-accepted'],
  },
  {
    id: 'order-address-edit',
    group: 'MY',
    title: '주문 상세 · 배송지 변경 입력',
    path: '/mypage/orders/order-round-long',
    steps: [{ press: '배송지 변경' }],
  },
  {
    id: 'order-address-edit-error',
    group: 'MY',
    title: '주문 상세 · 배송지 변경 입력 오류',
    path: '/mypage/orders/order-round-long',
    steps: [
      { press: '배송지 변경' },
      { fill: { label: '우편번호', value: '12' } },
      { fill: { label: '배송 연락처 (받는 분 휴대폰)', value: '02-123' } },
      { press: '저장하기' },
    ],
  },
  {
    id: 'order-cancel-processing',
    // 처리 중에는 Esc·바깥 누름으로 닫지 않는다(ConfirmDialog가 막는다).
    closeBlocked: '처리 중 닫기 막음',
    group: 'MY',
    title: '주문 상세 · 취소 처리 중',
    path: '/mypage/orders/order-round-accepted',
    scenario: 'order-cancel-slow',
    steps: [{ press: '주문 취소' }, { press: '주문 취소하기' }],
    viewport: true,
  },
  {
    id: 'order-cancel-done',
    group: 'MY',
    title: '주문 상세 · 취소한 뒤',
    path: '/mypage/orders/order-round-accepted',
    steps: [
      { press: '주문 취소' },
      { scenario: 'order-now-cancelled' },
      { press: '주문 취소하기' },
    ],
  },
  {
    id: 'order-cancel-recheck',
    group: 'MY',
    title: '주문 상세 · 취소 접수 뒤 상태 재확인 필요',
    path: '/mypage/orders/order-round-accepted',
    steps: [{ press: '주문 취소' }, { press: '주문 취소하기' }],
  },
  {
    id: 'order-cancel-uncertain',
    group: 'MY',
    title: '주문 상세 · 취소 결과를 모르고 최신 조회도 실패',
    path: '/mypage/orders/order-round-accepted',
    steps: [
      { press: '주문 취소' },
      { scenario: 'order-cancel-uncertain' },
      { press: '주문 취소하기' },
      { press: '상태 다시 확인' },
    ],
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/orders/order-round-accepted'],
  },
  {
    id: 'order-review-done',
    group: 'MY',
    title: '주문 상세 · 구매 확정한 뒤',
    path: '/mypage/orders/order-round-photo',
    steps: [{ scenario: 'order-now-reviewed' }, { press: '구매 확정' }],
  },
  {
    id: 'order-review-recheck',
    group: 'MY',
    title: '주문 상세 · 구매 확정 접수 뒤 상태 재확인 필요',
    path: '/mypage/orders/order-round-photo',
    steps: [{ press: '구매 확정' }],
  },
  {
    id: 'order-resume-cancelled',
    group: 'MY',
    title: '주문 상세 · 이어서 결제 → 결제창 취소',
    path: '/mypage/orders/order-round-pending',
    portone: 'cancel',
    steps: [{ press: '이어서 결제하기' }],
  },
  {
    id: 'order-resume-paid',
    group: 'MY',
    title: '주문 상세 · 이어서 결제 → 주문 완료',
    path: '/mypage/orders/order-round-pending',
    portone: 'success',
    expectPath: '/order/success',
    steps: [{ press: '이어서 결제하기' }, { waitPath: '/order/success' }],
  },
  {
    id: 'order-redelivery-cancelled',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제창 취소',
    path: '/mypage/orders/order-round-held',
    portone: 'cancel',
    steps: [{ press: '재배송비 결제' }],
  },
  {
    id: 'order-redelivery-uncertain',
    group: 'MY',
    title: '주문 상세 · 재배송비 결제 뒤 확인 전',
    path: '/mypage/orders/order-round-charge-pending',
    portone: 'success',
    steps: [{ press: '재배송비 결제 계속하기' }],
  },
  {
    id: 'mypage-statuses',
    group: 'MY',
    title: 'MY · 모든 주문 상태',
    path: '/mypage',
    scenario: 'mypage-statuses',
  },
  {
    id: 'mypage-loading',
    group: 'MY',
    title: 'MY · 주문 불러오는 중',
    path: '/mypage',
    scenario: 'mypage-slow',
    viewport: true,
  },
  {
    id: 'addresses-long',
    group: 'MY',
    title: '배송지 · 긴 이름과 주소',
    path: '/mypage/addresses',
    scenario: 'addresses-long',
  },
  {
    id: 'notifications-kinds',
    group: 'MY',
    title: '알림 · 종류별 색과 긴 상품명',
    path: '/mypage/notifications',
    scenario: 'notifications-kinds',
  },
  {
    id: 'login-expired',
    group: '둘러보기',
    title: '로그인 · 로그인 만료 안내',
    path: '/login?reason=expired&callbackUrl=%2Fmypage',
    auth: false,
  },
  {
    id: 'login-failed-kakao',
    group: '둘러보기',
    title: '로그인 · 카카오 로그인 실패 안내',
    path: '/login?error=OAuthCallbackError',
    auth: false,
  },
  { id: 'category', group: '찾기', title: '상품 탭', path: '/category', auth: false },
  {
    id: 'category-closed',
    group: '찾기',
    title: '상품 탭 · 주문 마감(배송 전)',
    path: '/category',
    auth: false,
    scenario: 'round-closed',
  },
  {
    id: 'category-full',
    group: '찾기',
    title: '상품 탭 · 자리가 모두 참',
    path: '/category',
    auth: false,
    scenario: 'round-full',
  },
  {
    id: 'category-delivered',
    group: '찾기',
    title: '상품 탭 · 배송 끝',
    path: '/category',
    auth: false,
    scenario: 'round-delivered',
  },
  {
    id: 'category-upcoming',
    group: '찾기',
    title: '상품 탭 · 판매 예정',
    path: '/category',
    auth: false,
    scenario: 'round-upcoming',
  },
  {
    id: 'category-error',
    group: '찾기',
    title: '상품 탭 · 회차 조회 실패',
    path: '/category',
    auth: false,
    scenario: 'rounds-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/sale-rounds/public'],
  },
  {
    id: 'category-loading',
    group: '찾기',
    title: '상품 탭 · 불러오는 중',
    path: '/category',
    auth: false,
    scenario: 'rounds-slow',
    viewport: true,
  },
  {
    id: 'category-legacy',
    group: '찾기',
    title: '상품 탭 · 회차를 쓰지 않는 가게',
    path: '/category',
    auth: false,
    scenario: 'legacy-store',
  },
  { id: 'search', group: '찾기', title: '검색', path: '/search', auth: false },
  {
    id: 'search-result',
    group: '찾기',
    title: '검색 · 결과 "빅립"',
    path: '/search',
    auth: false,
    steps: [{ fill: '빅립' }],
  },
  {
    id: 'search-empty',
    group: '찾기',
    title: '검색 · 결과 없음',
    path: '/search',
    auth: false,
    steps: [{ fill: '없는꽃이름' }],
  },
  {
    id: 'search-error',
    group: '찾기',
    title: '검색 · 상품 조회 실패',
    path: '/search',
    auth: false,
    scenario: 'products-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/products(\\?[^)]*)?\\)$'],
    steps: [{ fill: '빅립' }],
  },
  // 가게가 회차 직배송(round_direct)이면 공동구매 화면은 홈으로 보낸다(apps/consumer/src/app/groupbuy/page.tsx).
  // 이 이동이 그대로인지를 확인하는 화면이다.
  {
    id: 'groupbuy',
    group: '찾기',
    title: '공동구매 → 홈(회차 직배송 가게)',
    path: '/groupbuy',
    expectPath: '/',
    auth: false,
  },
  {
    id: 'not-found',
    group: '안내',
    title: '없는 주소(404 안내)',
    path: '/no-such-page',
    auth: false,
    expectedErrors: ['status of 404 \\(Not Found\\).*/no-such-page'],
  },
  {
    id: 'render-error',
    group: '안내',
    title: '화면 오류 안내(error.tsx)',
    path: '/mypage',
    scenario: 'render-error',
    // 일부러 금액을 뺀 주문이라 React가 렌더 예외를 콘솔에 남긴다(error.tsx가 받는다).
    expectedErrors: ["Cannot read properties of undefined \\(reading 'toLocaleString'\\)"],
  },
  { id: 'terms', group: '안내', title: '이용약관', path: '/terms', auth: false },
  { id: 'privacy', group: '안내', title: '개인정보처리방침', path: '/privacy', auth: false },
  {
    id: 'terms-2026-08-19',
    group: '안내',
    title: '이용약관 · 2026-08-19 판',
    path: '/terms/2026-08-19',
    auth: false,
  },
  {
    id: 'terms-2026-08-30',
    group: '안내',
    title: '이용약관 · 2026-08-30 판',
    path: '/terms/2026-08-30',
    auth: false,
  },
  {
    id: 'privacy-2026-08-19',
    group: '안내',
    title: '개인정보처리방침 · 2026-08-19 판',
    path: '/privacy/2026-08-19',
    auth: false,
  },
  {
    id: 'privacy-2026-08-30',
    group: '안내',
    title: '개인정보처리방침 · 2026-08-30 판',
    path: '/privacy/2026-08-30',
    auth: false,
  },
  {
    id: 'privacy-2026-11-01',
    group: '안내',
    title: '개인정보처리방침 · 2026-11-01 판',
    path: '/privacy/2026-11-01',
    auth: false,
  },
  {
    id: 'privacy-2026-11-08',
    group: '안내',
    title: '개인정보처리방침 · 2026-11-08 판',
    path: '/privacy/2026-11-08',
    auth: false,
  },
  // 기능 플래그(NEXT_PUBLIC_GREENHUB_FEATURES)가 꺼져 있으면 404인 화면은 넣지 않는다:
  // /guarantee·/partner·/store/[storeId]·/mypage/wishlist·/mypage/purchase-history.
  // 운영 기본값이 비어 있어 지금은 모두 404다. 기능을 켠 모양은 benchmarkScreens가 찍는다.
  // 회차 상태별 홈.
  {
    id: 'home-closed',
    group: '둘러보기',
    title: '홈 · 주문 마감(배송 전)',
    path: '/',
    auth: false,
    scenario: 'round-closed',
  },
  {
    id: 'home-full',
    group: '둘러보기',
    title: '홈 · 자리가 모두 참',
    path: '/',
    auth: false,
    scenario: 'round-full',
  },
  {
    id: 'home-delivered',
    group: '둘러보기',
    title: '홈 · 배송 끝',
    path: '/',
    auth: false,
    scenario: 'round-delivered',
  },
  {
    id: 'home-upcoming',
    group: '둘러보기',
    title: '홈 · 판매 예정(주문 시작 전)',
    path: '/',
    auth: false,
    scenario: 'round-upcoming',
  },
  {
    id: 'home-error',
    group: '둘러보기',
    title: '홈 · 회차 조회 실패',
    path: '/',
    auth: false,
    scenario: 'rounds-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/sale-rounds/public'],
  },
];

/** 이번 회차 찜(wishlist)은 브라우저에만 있다. wish: true 화면은 열기 전에 이 값을 넣는다. */
export const wishStorage = {
  localStorage: { 'greenhub_round_wish:round-open': JSON.stringify(['product-1', 'product-3']) },
};

/**
 * 팔도감 벤치마킹 비교(수정 전·후)용 화면. features는 그 화면에서 보이는 기능 토글 키다.
 * - scenario: scenarioRoutes 이름(그 화면을 열 때만 경로를 바꾼다)
 * - storage: 장바구니·결제 대상, wish: 이번 회차 찜을 브라우저에 넣고 연다
 * - steps: 찍기 전에 차례로 할 일. { click: '글자' } 또는 { fill: { label, value } } / { fill: '첫 입력칸 값' }.
 *   누를 글자가 없으면(수정 전 화면) 거기서 멈추고 찍는다.
 * - viewport: true면 지금 보이는 화면만 찍는다(아래에서 올라오는 시트 등)
 */
export const benchmarkScreens = [
  {
    id: 'bm-home',
    group: '홈',
    title: '홈 · 회차 진행 중(로그인)',
    path: '/',
    wish: true,
    features: [
      'countdown-date', 'demand-signals', 'card-discount', 'reviews', 'seller-store', 'wishlist',
      'quality-guarantee', 'plant-search', 'partner-inquiry',
    ],
  },
  {
    id: 'bm-home-scheduled',
    group: '홈',
    title: '홈 · 다음 회차만 예정',
    path: '/',
    scenario: 'round-upcoming',
    features: ['open-alert', 'hide-empty-past', 'countdown-date'],
  },
  {
    id: 'bm-search-alias',
    group: '찾기',
    title: '검색 · 별칭으로 찾기 "개업 선물"',
    path: '/search',
    steps: [{ fill: '개업 선물' }],
    features: ['plant-search'],
  },
  {
    id: 'bm-search-empty',
    group: '찾기',
    title: '검색 · 결과 없음 "수국"',
    path: '/search',
    steps: [{ fill: '수국' }],
    features: ['product-request'],
  },
  {
    id: 'bm-category',
    group: '찾기',
    title: '상품 탭',
    path: '/category',
    features: ['category-round-label', 'product-request'],
  },
  {
    id: 'bm-product',
    group: '상품',
    title: '상품 상세 · 판매 중',
    path: '/products/product-1?round=round-open',
    wish: true,
    features: [
      'detail-images', 'size-info', 'care-guide', 'reviews', 'seller-store', 'quality-guarantee',
      'recommendations', 'card-discount', 'wishlist',
    ],
  },
  {
    id: 'bm-product-options',
    group: '상품',
    title: '상품 상세 · 옵션 시트(축하 토퍼 고르기)',
    path: '/products/product-1?round=round-open',
    viewport: true,
    steps: [
      { press: '장바구니', nth: -1 },
      { click: '祝 開業' },
    ],
    features: ['option-sheet'],
  },
  {
    id: 'bm-product-soldout',
    group: '상품',
    title: '상품 상세 · 품절',
    path: '/products/product-2?round=round-open',
    features: ['restock-alert'],
  },
  {
    id: 'bm-cart',
    group: '구매',
    title: '장바구니(로그인)',
    path: '/cart',
    storage: true,
    features: ['arrival-everywhere', 'icheon-precheck', 'cart-upsell'],
  },
  {
    id: 'bm-cart-guest',
    group: '구매',
    title: '장바구니(비로그인)',
    path: '/cart',
    storage: true,
    auth: false,
    features: ['guest-cart'],
  },
  {
    id: 'bm-login',
    group: '구매',
    title: '로그인',
    path: '/login?callbackUrl=%2Fcart',
    auth: false,
    features: ['guest-cart'],
  },
  {
    id: 'bm-checkout',
    group: '구매',
    title: '결제',
    path: '/checkout?from=cart',
    storage: true,
    features: ['arrival-everywhere'],
  },
  {
    id: 'bm-checkout-gift',
    group: '구매',
    title: '결제 · 선물로 보내요',
    path: '/checkout?from=cart',
    storage: true,
    steps: [
      { click: '선물로 보내요' },
      { fill: { label: '이름', value: '박엄마', nth: 0 } },
      { fill: { label: '이름', value: '김그린', nth: 1 } },
      { fill: { label: '카드 문구', value: '늘 고마워요. 건강하세요!' } },
    ],
    features: ['gift'],
  },
  {
    id: 'bm-checkout-package-label',
    group: '구매',
    title: '결제 · 포장 라벨 문구 넣기',
    path: '/checkout?from=cart',
    storage: true,
    steps: [{ click: '문구 넣기' }, { fill: { label: '라벨 문구', value: '祝 開業 그린상회' } }],
    features: ['option-sheet'],
  },
  {
    // 선물을 채워 결제까지 진행한다. 주문 생성 본문의 gift와 결제창 인자를 남긴다.
    // 선물을 켜면 포장 라벨 칸은 보내는 분 이름으로 합쳐져 보이지 않는다(#705).
    id: 'bm-checkout-gift-paid',
    group: '구매',
    title: '결제 · 선물 → 결제 완료',
    path: '/checkout?from=cart',
    storage: true,
    portone: 'success',
    expectPath: '/order/success',
    steps: [
      { click: '선물로 보내요' },
      { fill: { label: '이름', value: '박엄마', nth: 0 } },
      { fill: { label: '이름', value: '김그린', nth: 1 } },
      { fill: { label: '카드 문구', value: '늘 고마워요. 건강하세요!' } },
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
      { waitPath: '/order/success' },
    ],
    features: ['gift'],
  },
  {
    // 포장 라벨 문구를 넣고 결제까지 진행한다. 주문 생성 본문의 packageLabel을 남긴다.
    id: 'bm-checkout-label-paid',
    group: '구매',
    title: '결제 · 포장 라벨 → 결제 완료',
    path: '/checkout?from=cart',
    storage: true,
    portone: 'success',
    expectPath: '/order/success',
    steps: [
      { click: '문구 넣기' },
      { fill: { label: '라벨 문구', value: '祝 開業 그린상회' } },
      { check: CHECKOUT_CONFIRM },
      { press: '카카오페이로 결제하기' },
      { waitPath: '/order/success' },
    ],
    features: ['option-sheet'],
  },
  {
    // 옵션 시트에서 토퍼를 고르고 담는다. 장바구니에 담긴 옵션(optionChoiceIds)을 저장소 기록으로 남긴다.
    id: 'bm-product-options-added',
    group: '상품',
    title: '상품 상세 · 옵션 골라 담기 → 장바구니',
    path: '/products/product-1?round=round-open',
    expectPath: '/cart',
    steps: [
      { press: '장바구니', nth: -1 },
      { click: '祝 開業' },
      { click: '장바구니 담기' },
      { waitPath: '/cart' },
    ],
    features: ['option-sheet'],
  },
  {
    id: 'bm-success',
    group: '구매',
    title: '주문 완료',
    path: '/order/success?orderId=order-round-accepted',
    features: ['order-success-guide'],
  },
  {
    id: 'bm-success-cancelled',
    group: '구매',
    title: '주문 완료 화면 · 결제 취소(실패)',
    path: '/order/success?orderId=order-round-cancelled',
    features: ['payment-fail-stay'],
  },
  {
    id: 'bm-mypage',
    group: 'MY',
    title: 'MY',
    path: '/mypage',
    features: ['wishlist', 'purchase-history'],
  },
  {
    id: 'bm-wishlist',
    group: 'MY',
    title: 'MY · 이번 회차 찜',
    path: '/mypage/wishlist',
    wish: true,
    features: ['wishlist'],
  },
  {
    // 기존 주문 4건 재사용: 빅립 2건(접수·배송 완료)·만천홍 1건(취소 주문은 빠짐)·세 번째 상품 1건.
    id: 'bm-purchase-history',
    group: 'MY',
    title: 'MY · 구매한 꽃',
    path: '/mypage/purchase-history',
    features: ['purchase-history'],
  },
  {
    id: 'bm-order-delivered',
    group: 'MY',
    title: '주문 상세 · 배송 완료(옵션 문구·선물)',
    path: '/mypage/orders/order-round-delivered',
    features: ['reviews', 'care-guide', 'reorder', 'option-sheet', 'gift'],
  },
  {
    // 다음 회차가 예정이면 다시 주문 자리가 주문 시작 시각을 알린다.
    id: 'bm-order-delivered-scheduled',
    group: 'MY',
    title: '주문 상세 · 배송 완료(다음 회차 예정)',
    path: '/mypage/orders/order-round-delivered',
    scenario: 'round-upcoming',
    features: ['reorder'],
  },
  {
    id: 'bm-store',
    group: '가게·안내',
    title: '판매자 소개',
    path: '/store/store-visual-0001',
    auth: false,
    features: ['seller-store', 'reviews'],
  },
  {
    id: 'bm-guarantee',
    group: '가게·안내',
    title: '품질 보장 안내',
    path: '/guarantee',
    auth: false,
    features: ['quality-guarantee'],
  },
  {
    id: 'bm-partner',
    group: '가게·안내',
    title: '입점 문의',
    path: '/partner',
    auth: false,
    features: ['partner-inquiry'],
  },
  // 기능 플래그 화면(UI 교체 P5 E 묶음): 입점 문의 입력·보낸 뒤·거절, 찜·구매한 꽃 빈 상태·조회 실패.
  {
    id: 'bm-partner-filled',
    group: '가게·안내',
    title: '입점 문의 · 입력과 동의',
    path: '/partner',
    auth: false,
    features: ['partner-inquiry'],
    steps: [
      { fill: { label: '농가·화원 이름', value: '푸른난원' } },
      { fill: { label: '지역', value: '경기 용인' } },
      { fill: { label: '연락처', value: '010-0000-0000' } },
      { fill: { label: '소개와 문의 내용', value: '동양란을 30년째 기르고 있습니다.\n입점 상담을 받고 싶어요.' } },
      { check: '입점 상담을 위해 이름·지역·연락처를 받고, 문의일로부터 1년 뒤 지우는 데 동의합니다.' },
    ],
  },
  {
    id: 'bm-partner-done',
    group: '가게·안내',
    title: '입점 문의 · 보낸 뒤',
    path: '/partner',
    auth: false,
    features: ['partner-inquiry'],
    steps: [
      { fill: { label: '농가·화원 이름', value: '푸른난원' } },
      { fill: { label: '지역', value: '경기 용인' } },
      { fill: { label: '연락처', value: '010-0000-0000' } },
      { fill: { label: '소개와 문의 내용', value: '동양란을 30년째 기르고 있습니다.\n입점 상담을 받고 싶어요.' } },
      { check: '입점 상담을 위해 이름·지역·연락처를 받고, 문의일로부터 1년 뒤 지우는 데 동의합니다.' },
      { click: '문의 보내기' },
    ],
    // 보낸 뒤 화면으로 바뀔 때 Mantine Container(p·pb 함께 쓰던 style)가 남기는 React 개발 경고(수정 전 화면만).
    expectedErrors: ['Removing paddingBottom padding'],
  },
  {
    id: 'bm-partner-error',
    group: '가게·안내',
    title: '입점 문의 · 보내기 실패',
    path: '/partner',
    auth: false,
    scenario: 'partner-reject',
    features: ['partner-inquiry'],
    steps: [
      { fill: { label: '농가·화원 이름', value: '푸른난원' } },
      { fill: { label: '지역', value: '경기 용인' } },
      { fill: { label: '연락처', value: '010-0000-0000' } },
      { fill: { label: '소개와 문의 내용', value: '동양란을 30년째 기르고 있습니다.\n입점 상담을 받고 싶어요.' } },
      { check: '입점 상담을 위해 이름·지역·연락처를 받고, 문의일로부터 1년 뒤 지우는 데 동의합니다.' },
      { click: '문의 보내기' },
    ],
    expectedErrors: ['status of 400 \\(Bad Request\\).*/partner-inquiries'],
  },
  {
    id: 'bm-wishlist-empty',
    group: 'MY',
    title: 'MY · 이번 회차 찜 없음',
    path: '/mypage/wishlist',
    features: ['wishlist'],
  },
  {
    id: 'bm-purchase-history-empty',
    group: 'MY',
    title: 'MY · 구매한 꽃 없음',
    path: '/mypage/purchase-history',
    scenario: 'purchase-history-empty',
    features: ['purchase-history'],
  },
  {
    id: 'bm-purchase-history-error',
    group: 'MY',
    title: 'MY · 구매한 꽃 조회 실패',
    path: '/mypage/purchase-history',
    scenario: 'purchase-history-error',
    features: ['purchase-history'],
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/orders'],
  },
];

/**
 * 결제 수단이 여러 개(카카오페이·네이버페이·카드)일 때만 보이는 화면.
 * 결제 수단 목록은 빌드 때 채널 키로 정해지므로(apps/consumer/src/lib/payment-method-options.ts)
 * `start.mjs consumer --payment-methods all`로 띄운 서버에서 `shots.mjs consumer --set payment-methods`로 찍는다.
 * 기본 묶음(screens)은 카카오페이 하나라 이 화면들과 같은 서버로 찍지 않는다.
 */
export const paymentMethodScreens = [
  {
    id: 'checkout-payment-methods',
    group: '결제 동선',
    title: '결제 · 결제 수단 고르기(카카오페이·네이버페이·카드)',
    path: '/checkout?from=cart',
    storage: true,
    steps: [{ check: CHECKOUT_CONFIRM }],
  },
  {
    id: 'order-redelivery-fee',
    group: 'MY',
    title: '주문 상세 · 배송 보류 재배송비 결제(결제 수단 고르기)',
    path: '/mypage/orders/order-round-held',
  },
];

/**
 * 문구 택(2027-01-01 사용자 결정) 화면. 기본 묶음과 섞지 않는다.
 * `NEXT_PUBLIC_GREENHUB_FEATURES=option-sheet`로 띄운 서버에서 `shots.mjs consumer --set tag-text`로 찍는다.
 */
const tagLine = (label, value, nth = 0) => ({ fill: { label, value, nth } });
const tagCheckout = (id, title, quantity, steps) => ({
  id: `tag-checkout-${id}`,
  group: '문구 택',
  title: `결제 · ${title}`,
  path: '/checkout?from=cart',
  storage: tagCartStorage(quantity),
  scenario: 'tag-text',
  features: ['option-sheet'],
  steps,
});
export const tagTextScreens = [
  {
    id: 'tag-options',
    group: '문구 택',
    title: '상품 상세 · 옵션 시트(문구 택 고르기)',
    path: '/products/product-tag?round=round-open',
    viewport: true,
    scenario: 'tag-text',
    steps: [{ press: '장바구니', nth: -1 }, { click: '문구 택 달기' }],
    features: ['option-sheet'],
  },
  {
    id: 'tag-cart',
    group: '문구 택',
    title: '장바구니 · 문구 택을 고른 상품',
    path: '/cart',
    storage: tagCartStorage(3),
    scenario: 'tag-text',
    features: ['option-sheet'],
  },
  tagCheckout('one', '화분 하나', 1, [
    tagLine('큰 줄', '엄마 사랑해요'),
    tagLine('작은 줄', '늘 건강하고 행복하세요'),
  ]),
  tagCheckout('three', '화분 셋', 3, [
    tagLine('큰 줄', '엄마 사랑해요'),
    tagLine('작은 줄', '늘 건강하고 행복하세요'),
    tagLine('큰 줄', '축 개업', 1),
  ]),
  tagCheckout('same', '모든 화분에 같은 문구로', 3, [
    tagLine('큰 줄', '축 개업'),
    { check: '모든 화분에 같은 문구로' },
  ]),
  tagCheckout('problems', '고칠 점', 3, [
    tagLine('큰 줄', '할머니 생신 축하드려요'),
    tagLine('작은 줄', '늘 건강하세요 ❤'),
    tagLine('큰 줄', '축', 1),
    tagLine('큰 줄', '', 1),
  ]),
  {
    id: 'tag-order',
    group: '문구 택',
    title: '주문 상세 · 화분마다 새긴 문구',
    path: '/mypage/orders/order-round-tag',
    features: ['option-sheet'],
  },
];
