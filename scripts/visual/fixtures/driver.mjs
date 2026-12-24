// 기사 앱 화면 확인용 고정 데이터.
// 응답 모양은 API DriverService.projectOrder(apps/api/src/driver/driver.service.ts)의 투영을 따른다.
// 전화번호는 실제 규칙대로 배정 기사에게 보이는 단계에서만 넣는다
// (판매자 전화: 준비 중, 손님 전화: 직배송 배송 중·보류).
import { hoursFromNow } from '../clock.mjs';

const STORE_ID = 'store-visual-0001';
const DRIVER_ID = 'driver-visual-0001';

// 승인된 기사 계정 — 기사 앱 로컬 로그인(authorizeLocalDriver)은 role=driver·driverApproved=true만 받는다.
export const user = {
  id: DRIVER_ID,
  email: 'visual-driver@local.test',
  name: '검증 기사',
  role: 'driver',
  driverApproved: true,
  storeId: null,
};

const NO_REDELIVERY = {
  required: false,
  holdAt: null,
  chargeId: null,
  status: 'NOT_REQUIRED',
  canPay: false,
  paid: false,
  requiresRecovery: false,
};

function driverOrder(id, extra) {
  return {
    id,
    storeId: STORE_ID,
    schemaVersion: 2,
    roundId: 'round-open',
    deliveryMethod: 'direct',
    buyerName: '김그린',
    address: '경기도 이천시 부발읍 경충대로 2091',
    deliveryAddress: { address: '경기도 이천시 부발읍 경충대로 2091' },
    hubName: null,
    hubAddress: null,
    productName: '동양란 빅립',
    quantity: 1,
    preparedAt: '2026-10-05T21:00:00.000Z',
    updatedAt: '2026-10-05T21:00:00.000Z',
    lat: null,
    lng: null,
    redeliveryPayment: NO_REDELIVERY,
    ...extra,
  };
}

const ORDERS = [
  driverOrder('order-prep-1', {
    status: 'PREPARING',
    productName: '동양란 빅립',
    sellerPhone: '010-4452-2104',
    requestNote: '경비실에 맡겨 주세요',
  }),
  driverOrder('order-prep-2', {
    status: 'PREPARING',
    buyerName: '이난초',
    address: '경기도 이천시 증포동 403',
    deliveryAddress: { address: '경기도 이천시 증포동 403' },
    productName: '동양란 만천홍',
    quantity: 2,
    preparedAt: '2026-10-05T21:10:00.000Z',
    sellerPhone: '010-4452-2104',
  }),
  driverOrder('order-deliv-1', {
    status: 'DELIVERING',
    buyerName: '박화분',
    // 동·호수(상세 주소)가 붙은 전체 주소와 기본 주소가 갈리는 주문 — 기사 화면은 동·호수를 크게 쓴다.
    address: '경기도 이천시 증포동 새봄마을아파트 103동 1204호',
    deliveryAddress: { address: '경기도 이천시 증포동 새봄마을아파트' },
    productName: '동양란 v3',
    preparedAt: '2026-10-05T20:50:00.000Z',
    buyerPhone: '010-1234-5678',
    requestNote: '도착 전에 전화 주세요',
  }),
  driverOrder('order-held-1', {
    status: 'DELIVERY_HELD',
    buyerName: '최꽃님',
    address: '경기도 이천시 마장면 서이천로 578',
    deliveryAddress: { address: '경기도 이천시 마장면 서이천로 578' },
    productName: '동양란 빅립',
    preparedAt: '2026-10-05T20:40:00.000Z',
    buyerPhone: '010-9876-5432',
    deliveryHold: {
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '두 번 전화했지만 받지 않음',
      customerResponsible: true,
      redeliveryFee: 3000,
      nextContactAt: '2026-10-06T01:00:00.000Z',
      nextDeliveryAt: null,
    },
    redeliveryPayment: {
      required: true,
      holdAt: '2026-10-06T00:30:00.000Z',
      chargeId: 'charge-visual-0001',
      status: 'PENDING',
      canPay: true,
      paid: false,
      requiresRecovery: false,
    },
  }),
];

/** 목록은 상세 전용 필드(전화·요청사항·보류 사유 등)를 빼고 돌려준다(API view=list와 같게).
 *  기본 주소(deliveryAddress.address)는 API처럼 전체 주소가 있는 행에 싣는다(driver-order-read-model.ts). */
function listView(order) {
  const {
    storeId: _s,
    schemaVersion: _v,
    roundId: _r,
    requestNote: _n,
    deliveryHold: _h,
    sellerPhone: _sp,
    buyerPhone: _bp,
    ...rest
  } = order;
  return rest;
}

export const routes = [
  ['GET', /^\/driver\/orders$/, () => ({ body: ORDERS.map(listView) })],
  // 작업 보드 진행 줄의 "오늘 완료 n곳"(GET /driver/summary). 없으면 보드 캡처가 fixture 없음으로 빠진다.
  ['GET', /^\/driver\/summary$/, () => ({ body: { completedToday: 0 } })],
  [
    'GET',
    /^\/driver\/orders\/([^/]+)$/,
    ({ params: [id] }) => {
      const order = ORDERS.find((o) => o.id === id);
      return order ? { body: order } : { status: 404, body: { message: '주문 없음' } };
    },
  ],
];

/** 화면별 상황(shots.mjs가 그 화면을 열 때만 고른다). */
// 배송 중인 곳이 많은 배송판(첫 화면에 다 들어가지 않아 "남은 n곳 더 보기"가 보이는 상태).
const MANY_DELIVERING = [
  ...ORDERS,
  ...Array.from({ length: 8 }, (_, index) =>
    driverOrder(`order-deliv-${index + 2}`, {
      status: 'DELIVERING',
      buyerName: ['정수선', '한목련', '오동백', '윤국화', '서난실', '문소철', '장백합', '임매화'][index],
      address: `경기도 이천시 증포동 새봄마을아파트 ${104 + index}동 ${301 + index * 100}호`,
      deliveryAddress: { address: '경기도 이천시 증포동 새봄마을아파트' },
      productName: index % 2 === 0 ? '동양란 만천홍' : '서양란 호접 2대',
      quantity: (index % 3) + 1,
      preparedAt: `2026-10-05T20:${String(10 + index).padStart(2, '0')}:00.000Z`,
    }),
  ),
];

// 배송 중인 하루(완료 2·보류 1·남음 4): 동·호수 있는 곳, 상세 주소가 없는 도로명·지번 주소, 아주 긴 주소와 요청사항.
const NO_UNIT_ORDER = driverOrder('order-deliv-road', {
  status: 'DELIVERING',
  buyerName: '이난초',
  productName: '핑크 줄무늬',
  items: [{ productName: '핑크 줄무늬', quantity: 1 }],
  buyerPhone: '010-2222-3333',
});
const LONG_ORDER = driverOrder('order-deliv-long', {
  status: 'DELIVERING',
  buyerName: '남궁한그린마을주민대표',
  address:
    '경기도 이천시 대월면 사동로 123번길 45-67 이천한그린마을힐스테이트센트럴파크2단지아파트 관리사무소 옆 별관 지하 1층 B101-2호(택배 보관실 맞은편)',
  deliveryAddress: {
    address: '경기도 이천시 대월면 사동로 123번길 45-67 이천한그린마을힐스테이트센트럴파크2단지아파트',
  },
  productName: '순백 호접란 쌍대',
  quantity: 6,
  items: [
    { productName: '순백 호접란 쌍대 특대형 도자기 화분 포함 선물 포장', quantity: 3 },
    { productName: '만천홍', quantity: 2 },
    { productName: '분갈이 흙', quantity: 1 },
  ],
  buyerPhone: '010-3333-4444',
  requestNote:
    '공동현관 비밀번호는 전화로 물어봐 주세요.\n아기가 자고 있어서 초인종은 누르지 말고 문 앞 의자 위에 올려 주세요. 화분이 넘어지지 않게 벽 쪽으로 붙여 주시면 감사하겠습니다.',
});
const PROGRESS_ORDERS = [
  ...ORDERS.filter((o) => o.status === 'DELIVERING'),
  NO_UNIT_ORDER,
  driverOrder('order-deliv-lot', {
    status: 'DELIVERING',
    buyerName: '김그린',
    address: '경기도 이천시 증포동 403',
    deliveryAddress: { address: '경기도 이천시 증포동 403' },
    productName: '만천홍',
    buyerPhone: '010-4444-5555',
  }),
  LONG_ORDER,
  ...ORDERS.filter((o) => o.status === 'DELIVERY_HELD'),
];
const progressRoutes = (orders, completedToday) => [
  ['GET', /^\/driver\/orders$/, () => ({ body: orders.map(listView) })],
  ['GET', /^\/driver\/summary$/, () => ({ body: { completedToday } })],
  [
    'GET',
    /^\/driver\/orders\/(order-deliv-(?:road|lot|long))$/,
    ({ params: [id] }) => ({ body: PROGRESS_ORDERS.find((o) => o.id === id) }),
  ],
];

// 배정 여부·수거 장소가 있는 수거 대기(내 수거 2 + 맡을 수 있는 1). API 목록 투영(driver-order-read-model.ts)처럼
// 수거 대기 주문에 assignedToMe·pickupStoreName·pickupAddress를, 회차 직배송 주문에 deliveryDate(회차 배송 시작)와
// storeId를 싣는다. 한 번에 수거(여러 주문 한 번에 배송 시작)는 내 수거 중 회차 직배송이고 storeId가 있는 주문만 고른다.
const PICKUP_STORE = {
  pickupStoreName: '그린러브 이천점',
  pickupAddress: '경기도 이천시 신둔면 도자예술로 5',
};
const PICKUP_ORDERS = [
  ...ORDERS.map((o) =>
    o.status === 'PREPARING' ? { ...o, assignedToMe: true, ...PICKUP_STORE } : o,
  ),
  // 맡을 수 있는(배정 전) 주문은 API처럼 받는 분 이름·기본 주소 없이 동 단위 지역만 싣는다(2026-12-02 사용자 결정).
  driverOrder('order-prep-3', {
    status: 'PREPARING',
    buyerName: undefined,
    address: '경기도 이천시 관고동',
    deliveryAddress: undefined,
    // API는 배정 전 주문의 좌표를 소수 둘째 자리(약 1km)로 줄여 싣는다.
    lat: 37.28,
    lng: 127.44,
    productName: '서양란 호접 2대',
    quantity: 3,
    preparedAt: '2026-10-05T21:20:00.000Z',
    assignedToMe: false,
    ...PICKUP_STORE,
  }),
];
// 오늘 회차(기준 시각 1시간 전 배송 시작)라 목록 행에 배송일을 쓰지 않는다.
const pickupListView = (order) =>
  order.status === 'PREPARING'
    ? { ...listView(order), storeId: order.storeId, deliveryDate: hoursFromNow(-1) }
    : listView(order);

// 오늘 완료 내역(GET /driver/completed-today). 배송 완료·구매확정(사진 없음)·환불됨 한 건씩.
const COMPLETED_TODAY = {
  date: '2026-10-06',
  orders: [
    {
      id: 'done-1',
      status: 'DELIVERED',
      deliveredAt: '2026-10-06T00:40:00.000Z',
      address: '경기도 이천시 증포동 새봄마을아파트 101동 702호',
      deliveryAddress: {
        address: '경기도 이천시 증포동 새봄마을아파트',
        addressDetail: '101동 702호',
      },
      productName: '동양란 빅립',
      quantity: 1,
      hasPhoto: true,
    },
    {
      id: 'done-2',
      status: 'REVIEWED',
      deliveredAt: '2026-10-06T00:10:00.000Z',
      address: '경기도 이천시 부발읍 경충대로 2091',
      productName: '서양란 호접 2대',
      quantity: 2,
      items: [{ productName: '서양란 호접 2대', quantity: 2 }],
      hasPhoto: false,
    },
    {
      id: 'done-3',
      status: 'CANCELLED',
      deliveredAt: '2026-10-05T23:50:00.000Z',
      address: '경기도 이천시 마장면 서이천로 578',
      productName: '동양란 만천홍',
      quantity: 1,
      hasPhoto: true,
    },
  ],
};

export const scenarioRoutes = {
  // 재배송비를 결제한 보류 주문: 재개 버튼이 켜지고 재개 확인 창을 연다(API projectRedeliveryPayment의 결제 완료 모양).
  'held-paid': [
    [
      'GET',
      /^\/driver\/orders\/order-held-1$/,
      () => ({
        body: {
          ...ORDERS.find((o) => o.id === 'order-held-1'),
          redeliveryPayment: {
            required: true,
            holdAt: '2026-10-06T00:30:00.000Z',
            chargeId: 'charge-visual-0001',
            status: 'PAID',
            canPay: false,
            paid: true,
            requiresRecovery: false,
          },
        },
      }),
    ],
  ],
  // 수거 대기 탭 두 묶음·수거 장소·한 번에 수거(목록과 수거 대기 상세가 같은 주문을 본다).
  'pickup-groups': [
    ['GET', /^\/driver\/orders$/, () => ({ body: PICKUP_ORDERS.map(pickupListView) })],
    [
      'GET',
      /^\/driver\/orders\/(order-prep-[0-9])$/,
      ({ params: [id] }) => ({ body: PICKUP_ORDERS.find((o) => o.id === id) }),
    ],
  ],
  progress: progressRoutes(PROGRESS_ORDERS, 2),
  // 상세 주소가 없는 주문이 다음 배송지인 경우.
  'progress-road': progressRoutes([NO_UNIT_ORDER, LONG_ORDER], 0),
  empty: progressRoutes([], 0),
  'all-done': progressRoutes([], 5),
  'list-error': [
    ['GET', /^\/driver\/orders$/, () => ({ status: 500, body: { message: '화면 확인용 오류' } })],
  ],
  'completed-today': [['GET', /^\/driver\/completed-today$/, () => ({ body: COMPLETED_TODAY })]],
  'many-delivering': [['GET', /^\/driver\/orders$/, () => ({ body: MANY_DELIVERING.map(listView) })]],
  // 주문 다시 읽기를 0.8초 늦춘다. 처음 열 때도 늦지만 화면은 같다.
  'slow-order-read': [
    [
      'GET',
      /^\/driver\/orders\/order-prep-1$/,
      () => ({ body: ORDERS.find((o) => o.id === 'order-prep-1'), delay: 800 }),
    ],
  ],
};

/** 자동 캡처 대상 화면. 지도 화면의 카카오맵은 외부 스크립트라 하네스에서는 그려지지 않는다. */
export const screens = [
  { id: 'login', group: '기사', title: '로그인', path: '/login', auth: false },
  { id: 'board', group: '기사', title: '배송판', path: '/board?tab=preparing' },
  {
    id: 'board-preparing',
    group: '기사',
    title: '주문 상세 · 준비 중',
    path: '/board/order-prep-1',
  },
  {
    id: 'board-delivering',
    group: '기사',
    title: '주문 상세 · 배송 중',
    path: '/board/order-deliv-1',
  },
  { id: 'board-held', group: '기사', title: '주문 상세 · 배송 보류', path: '/board/order-held-1' },
  // 맡을 수 있는(배정 전) 주문: 받는 분·상세 주소 대신 공개 시점 안내, 지도 링크 없음(2026-12-02 사용자 결정).
  {
    id: 'board-preassign',
    group: '기사',
    title: '주문 상세 · 배정 전',
    path: '/board/order-prep-3',
    scenario: 'pickup-groups',
  },
  {
    id: 'board-delivering-tab',
    group: '기사',
    title: '배송판 · 배송 중 탭',
    path: '/board?tab=delivering',
  },
  {
    id: 'board-delivering-many',
    group: '기사',
    title: '배송판 · 배송 중 탭 · 배송지 많음',
    path: '/board?tab=delivering',
    scenario: 'many-delivering',
  },
  {
    id: 'board-progress',
    group: '기사',
    title: '배송 목록 · 완료·보류·남음',
    path: '/board?tab=delivering',
    scenario: 'progress',
  },
  {
    id: 'board-progress-road',
    group: '기사',
    title: '배송 목록 · 다음 배송지에 동·호수 없음',
    path: '/board?tab=delivering',
    scenario: 'progress-road',
  },
  { id: 'board-empty', group: '기사', title: '배송 목록 · 없음', path: '/board?tab=preparing', scenario: 'empty' },
  {
    id: 'board-all-done',
    group: '기사',
    title: '배송 목록 · 모두 끝남',
    path: '/board?tab=delivering',
    scenario: 'all-done',
  },
  {
    id: 'board-error',
    group: '기사',
    title: '배송 목록 · 불러오지 못함',
    path: '/board?tab=preparing',
    scenario: 'list-error',
    expectedErrors: ['500'],
  },
  {
    id: 'board-delivering-road',
    group: '기사',
    title: '배송지 · 동·호수·요청사항 없음',
    path: '/board/order-deliv-road',
    scenario: 'progress',
  },
  {
    id: 'board-delivering-long',
    group: '기사',
    title: '배송지 · 긴 주소·긴 요청사항·여러 상품',
    path: '/board/order-deliv-long',
    scenario: 'progress',
  },
  {
    id: 'board-order-missing',
    group: '기사',
    title: '배송지 · 주문 없음',
    path: '/board/order-none-1',
    expectedErrors: ['404'],
  },
  { id: 'map-empty', group: '기사', title: '지도 · 없음', path: '/map', scenario: 'empty' },
  // 모달·전체 화면 덮개·알림은 지금 보이는 화면이 중요해 화면 크기 그대로 찍는다(viewport: true).
  {
    id: 'modal-hold',
    group: '기사',
    title: '배송 보류 모달',
    path: '/board/order-deliv-1',
    steps: [{ click: '배송 못 함 · 보류하기' }],
    viewport: true,
  },
  {
    id: 'photo-round-direct',
    group: '기사',
    title: '배송 완료 사진 촬영',
    path: '/board/order-deliv-1/photo/round-direct',
    viewport: true,
  },
  // 헤드리스 브라우저에는 카메라가 없어 getUserMedia가 거절된다 → 앱이 권한 안내 문구를 띄운다(화면을 열 때 바로 켜 보므로
  // 위 촬영 화면에도 같은 안내가 보인다).
  {
    id: 'photo-camera-denied',
    group: '기사',
    title: '배송 완료 사진 · 카메라 권한 없음',
    path: '/board/order-deliv-1/photo/round-direct',
    steps: [{ click: '카메라 촬영' }],
    viewport: true,
  },
  // 알림(toast): 가짜 API는 상태 변경 PATCH에 200 {}을 돌려준다. 앱은 ACK(orderId·status)가 맞지 않으므로
  // 다시 보내지 않고 주문을 다시 읽는다(불확실 수렴). 다시 읽어도 준비 중이라 "확실하지 않음"·"아직 처리되지 않음"
  // 두 알림이 뜬다(apps/driver/src/app/board/[orderId]/page.tsx). 두 알림이 거의 같이 뜨면 쌓이는 위치가
  // 캡처마다 소수점 픽셀만큼 달라져서(운영 빌드에서 확인), 다시 읽기를 늦춰 첫 알림이 자리 잡은 뒤 둘째가 뜨게 한다.
  {
    id: 'toast-status-uncertain',
    group: '기사',
    title: '알림 · 상태 변경 확인 못 함',
    path: '/board/order-prep-1',
    scenario: 'slow-order-read',
    // 배송 시작은 손님 알림이 가는 동작이라 확인 창을 거친다. 창의 「배송 시작」까지 눌러야 요청이 나간다.
    steps: [{ click: '수거 완료 / 배송 시작' }, { press: '배송 시작' }],
    viewport: true,
  },
  {
    id: 'board-pickup-groups',
    group: '기사',
    title: '배송판 · 수거 대기 탭 · 내 수거·맡을 수 있는 주문',
    path: '/board?tab=preparing',
    scenario: 'pickup-groups',
  },
  {
    id: 'board-batch-select',
    group: '기사',
    title: '배송판 · 여러 주문 한 번에 배송 시작 · 고르기',
    path: '/board?tab=preparing',
    scenario: 'pickup-groups',
    steps: [
      { click: '여러 주문 한 번에 배송 시작' },
      { clickSelector: 'section[aria-label="내 수거"] li:nth-child(1) input' },
      { clickSelector: 'section[aria-label="내 수거"] li:nth-child(2) input' },
    ],
    viewport: true,
  },
  {
    id: 'modal-batch-start',
    group: '기사',
    title: '여러 주문 한 번에 배송 시작 확인 창',
    path: '/board?tab=preparing',
    scenario: 'pickup-groups',
    steps: [
      { click: '여러 주문 한 번에 배송 시작' },
      { clickSelector: 'section[aria-label="내 수거"] li:nth-child(1) input' },
      { clickSelector: 'section[aria-label="내 수거"] li:nth-child(2) input' },
      { click: '2곳 배송 시작' },
    ],
    viewport: true,
  },
  {
    id: 'board-preparing-pickup',
    group: '기사',
    title: '주문 상세 · 준비 중 · 수거 장소',
    path: '/board/order-prep-1',
    scenario: 'pickup-groups',
  },
  {
    id: 'modal-start-confirm',
    group: '기사',
    title: '배송 시작 확인 창',
    path: '/board/order-prep-1',
    scenario: 'pickup-groups',
    steps: [{ click: '수거 완료 / 배송 시작' }],
    viewport: true,
  },
  {
    id: 'completed-today',
    group: '기사',
    title: '오늘 완료 내역',
    path: '/board/completed',
    scenario: 'completed-today',
  },
  {
    id: 'board-held-paid',
    group: '기사',
    title: '주문 상세 · 배송 보류 · 재배송비 결제 완료',
    path: '/board/order-held-1',
    scenario: 'held-paid',
  },
  {
    id: 'modal-resume-confirm',
    group: '기사',
    title: '배송 재개 확인 창',
    path: '/board/order-held-1',
    scenario: 'held-paid',
    steps: [{ click: '배송 재개' }],
    viewport: true,
  },
  { id: 'map', group: '기사', title: '지도', path: '/map' },
  // 맡을 수 있는(배정 전) 주문 행은 지도 버튼 없이 공개 시점 안내를 쓴다(2026-12-02 사용자 결정).
  {
    id: 'map-preassign',
    group: '기사',
    title: '지도 · 배정 전 주문',
    path: '/map',
    scenario: 'pickup-groups',
  },
  { id: 'profile', group: '기사', title: '내 정보', path: '/profile' },
];
