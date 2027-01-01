// 셀러 앱(어드민 포함) 화면 확인용 고정 데이터.
// 2026-09-28 프론트 PR #314~#320 육안 확인에 쓴 데이터를 옮겼다. 화면을 추가할 때 경로를 여기에 더한다.
import { readFileSync } from 'node:fs';
import { hoursFromNow } from '../clock.mjs';
import { listPhotos, photoUrls } from '../photos.mjs';
import { adminWorkFixtures, adminWorkScreens } from './admin-work.mjs';

const STORE_ID = 'store-visual-0001';

// 상품 사진(photos.mjs). 소비자 fixture와 같게 빅립은 여러 장, v3는 사진이 없다.
const PRODUCT_IMAGES = {
  'product-1': photoUrls(0, 2),
  'product-2': photoUrls(1),
  'product-3': [],
  'product-4': photoUrls(2),
};

// 겸직(어드민 + 셀러) 계정 — 셀러 화면과 /admin 화면을 한 로그인으로 모두 볼 수 있다.
export const user = {
  id: 'admin-visual-0001',
  email: 'visual-admin@local.test',
  name: '검증 관리자',
  role: 'admin',
  storeId: STORE_ID,
};

const adminWork = adminWorkFixtures({ storeId: STORE_ID });

// ── 셀러 주문 ──
function sellerOrder(id, orderNumber, extra) {
  return {
    id,
    orderNumber,
    schemaVersion: 1,
    storeId: STORE_ID,
    userId: 'consumer-0001',
    productId: 'product-0001',
    productName: '장미 꽃다발',
    quantity: 1,
    saleType: 'normal',
    status: 'ACCEPTED',
    deliveryMethod: 'direct',
    deliveryFee: 3000,
    deliveryAddress: {
      address: '서울시 강남구 테헤란로 1',
      addressDetail: '101호',
      zipCode: '06000',
    },
    isMetropolitan: true,
    hubId: null,
    pickupCode: null,
    totalAmount: 33000,
    requestedDeliveryDate: '2026-09-29',
    preparedAt: null,
    cancelReason: null,
    groupBuyConsent: null,
    createdAt: '2026-09-28T01:00:00.000Z',
    updatedAt: '2026-09-28T01:00:00.000Z',
    ...extra,
  };
}
// 상세 주소로만 여는 주문(목록·회차 건수에는 넣지 않는다). 배송 보류 모달처럼 특정 상태가 필요한 화면용.
const DETAIL_ONLY_ORDERS = [
  roundOrder('order-round-preparing', '20261001-000009', 'PREPARING', [['빅립', 43000, 1]]),
  // 배송이 끝난 회차 주문: 도착 사진과 완료 시각.
  roundOrder('order-round-delivered', '20261001-000012', 'DELIVERED', [['빅립', 43000, 1]], {
    deliveredAt: '2026-10-05T21:12:00.000Z',
    deliveryPhotoUrl: photoUrls(2)[0],
  }),
  // 환불이 끝나지 않은 취소: 처리 중과 멈춤.
  roundOrder('order-cancel-progress', '20261001-000010', 'ACCEPTED', [['빅립', 30000, 1]], {
    cancellationProgress: 'in_progress',
  }),
  roundOrder('order-cancel-stopped', '20261001-000011', 'ACCEPTED', [['만천홍', 25000, 2]], {
    cancellationProgress: 'stopped',
  }),
];
/** API가 상세에만 싣는 칸. 결제 전 재배송비 보류는 금액 고치기·받지 않기·결제 다시 요청을 할 수 있다. */
const DETAIL_EXTRAS = {
  'order-round-held': {
    redeliveryFeeActions: {
      canChangeAmount: true,
      canWaive: true,
      canRequestPayment: true,
      requestsLeftToday: 3,
    },
  },
};
const SELLER_ORDERS = [
  sellerOrder('order-with-contact', '20260928-000101', {
    buyerName: '김그린',
    deliveryPhone: '010-1234-5678',
  }),
  sellerOrder('order-no-contact', '20260928-000102', { buyerName: null, deliveryPhone: null }),
  // 판매 중 회차(round-open) 주문: 여러 상품 주문·상태별 한 건씩(회차 상세 "이 회차 주문"·상품별 수량 확인용).
  roundOrder('order-round-multi', '20261001-000001', 'ACCEPTED', [
    ['빅립', 30000, 1],
    ['만천홍', 25000, 2],
  ]),
  roundOrder('order-round-single', '20261001-000002', 'ACCEPTED', [['v3', 45000, 1]]),
  // 비교 기능(옵션·축하 토퍼·포장 라벨·선물)이 담긴 회차 주문 — 포장할 때 옵션·라벨 문구와 선물 카드를 봐야 한다.
  roundOrder('order-round-gift', '20261002-000007', 'ACCEPTED', [['빅립', 43000, 1]], {
    orderItems: [
      {
        roundItemId: 'round-open-item-1',
        productId: 'product-1',
        productName: '동양란 빅립',
        productImageUrl: PRODUCT_IMAGES['product-1'][0],
        unitPrice: 43000,
        quantity: 1,
        subtotalAmount: 43000,
        selectedOptions: [
          {
            groupId: 'g1',
            groupName: '화분',
            choiceId: 'c2',
            choiceLabel: '백자 도자기 화분',
            priceDelta: 8000,
          },
          {
            groupId: 'g2',
            groupName: '축하 토퍼',
            choiceId: 'c5',
            choiceLabel: '祝 生辰',
            priceDelta: 5000,
          },
        ],
      },
    ],
    totalAmount: 43000,
    gift: {
      recipientName: '박엄마',
      recipientPhone: '010-2345-6789',
      senderName: '김그린',
      cardMessage: '늘 고마워요. 건강하세요!',
    },
    packageLabel: '김그린',
  }),
  // 문구 택을 고른 화분 두 개 — 화분마다 새길 글을 봐야 한다.
  roundOrder('order-round-tag', '20261002-000008', 'ACCEPTED', [['빅립', 35000, 2]], {
    orderItems: [
      {
        roundItemId: 'round-open-item-1',
        productId: 'product-1',
        productName: '동양란 빅립',
        productImageUrl: null,
        unitPrice: 35000,
        quantity: 2,
        subtotalAmount: 70000,
        selectedOptions: [
          {
            groupId: 'g3',
            groupName: '문구 택',
            choiceId: 'c7',
            choiceLabel: '문구 택',
            priceDelta: 5000,
          },
        ],
        tagTexts: [
          { main: '생신 축하드려요', sub: '사랑하는 딸 지은, 사위 민호' },
          { main: '사랑해요', sub: '' },
        ],
      },
    ],
    totalAmount: 70000,
  }),
  roundOrder('order-round-preparing', '20261001-000003', 'PREPARING', [['빅립', 30000, 2]]),
  // 배송 보류 주문(주문 상세 보류 운영·재배송비 결제 패널, UI 교체 P4).
  roundOrder('order-round-held', '20261001-000004', 'DELIVERY_HELD', [['만천홍', 25000, 1]], {
    deliveryHold: {
      heldAt: '2026-10-05T23:30:00.000Z',
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '받는 분 연락이 닿지 않아 문 앞에 둘 수 없음',
      customerResponsible: true,
      redeliveryFee: 5000,
      nextContactAt: '2026-10-06T01:00:00.000Z',
      nextDeliveryAt: '2026-10-07T00:00:00.000Z',
      resolvedAt: null,
    },
    redeliveryPayment: {
      required: true,
      holdAt: '2026-10-05T23:30:00.000Z',
      chargeId: 'charge-visual-0001',
      status: 'PENDING',
      canPay: true,
      paid: false,
      requiresRecovery: false,
    },
  }),
  roundOrder('order-round-pending', '20261001-000005', 'PENDING', [
    ['빅립', 30000, 1],
    ['만천홍', 25000, 1],
  ]),
  // 주문 목록 탭별 카드(UI 교체 P4): 배송 중·거점 도착(픽업 코드)·공동구매 모집 중(예전 방식 가게에서만 보인다).
  sellerOrder('order-delivering', '20260928-000103', {
    status: 'DELIVERING',
    buyerName: '박배송',
    deliveryPhone: '010-3456-7890',
  }),
  sellerOrder('order-hub-arrived', '20260928-000104', {
    status: 'HUB_ARRIVED',
    deliveryMethod: 'hub',
    hubId: 'hub-0001',
    pickupCode: '482915',
    buyerName: '최픽업',
    deliveryPhone: '010-4567-8901',
  }),
  // 오늘 배송 주문(준비 물량 "오늘 준비 물량" 칸, UI 교체 P4). 기준 시각(한국 0시)의 날짜다.
  sellerOrder('order-today', '20260928-000106', {
    buyerName: '한오늘',
    deliveryPhone: '010-6789-0123',
    requestedDeliveryDate: new Date(Date.parse(hoursFromNow(12)) + 9 * 3600_000)
      .toISOString()
      .slice(0, 10),
  }),
  sellerOrder('order-recruiting', '20260928-000105', {
    status: 'RECRUITING',
    saleType: 'group',
    productId: 'product-1',
    buyerName: '정공구',
    deliveryPhone: '010-5678-9012',
  }),
];

// 끝난 주문(완료·취소 탭, scope=archive): 첫 쪽 뒤에 다음 쪽이 있다. 다음 쪽은 늦게 답해 "불러오는 중"을 찍는다.
const ARCHIVED_ORDERS = [
  sellerOrder('order-delivered', '20260920-000201', {
    status: 'DELIVERED',
    buyerName: '김완료',
    createdAt: '2026-09-20T01:00:00.000Z',
    updatedAt: '2026-09-22T01:00:00.000Z',
  }),
  sellerOrder('order-cancelled', '20260921-000202', {
    status: 'CANCELLED',
    buyerName: '이취소',
    cancelReason: '손님 요청',
    createdAt: '2026-09-21T01:00:00.000Z',
    updatedAt: '2026-09-21T05:00:00.000Z',
  }),
];
const ARCHIVED_ORDERS_MORE = [
  sellerOrder('order-delivered-old', '20260910-000203', {
    status: 'REVIEWED',
    buyerName: '오구매',
    createdAt: '2026-09-10T01:00:00.000Z',
    updatedAt: '2026-09-12T01:00:00.000Z',
  }),
];

/** 회차 포장 목록 행(서버 round-packing-read-model과 같은 모양). 결제 대기·취소·종결 주문은 빠진다. */
function packingRows(orders) {
  return orders
    .filter((order) => !['PENDING', 'CANCELLED', 'CLOSED_UNDELIVERED'].includes(order.status))
    .map((order) => ({
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      cancelling: order.cancelling === true,
      createdAt: order.createdAt,
      buyerName: order.buyerName,
      recipientName: order.gift?.recipientName ?? null,
      addressLabel: order.deliveryAddress.addressDetail || order.deliveryAddress.address,
      address: order.deliveryAddress.address,
      packageLabel: order.packageLabel ?? null,
      requestNote: order.requestNote ?? null,
      items: order.orderItems.map((item) => ({
        roundItemId: item.roundItemId,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        options: (item.selectedOptions ?? []).map(
          (option) => `${option.groupName}: ${option.choiceLabel}`,
        ),
        ...(item.tagTexts ? { tagTexts: item.tagTexts } : {}),
      })),
    }));
}

function roundOrder(id, orderNumber, status, items, extra = {}) {
  const orderItems = items.map(([name, unitPrice, quantity]) => {
    const index = ['빅립', '만천홍', 'v3'].indexOf(name) + 1;
    return {
      roundItemId: `round-open-item-${index}`,
      productId: `product-${index}`,
      productName: `동양란 ${name}`,
      productImageUrl: PRODUCT_IMAGES[`product-${index}`][0] ?? null,
      unitPrice,
      quantity,
      subtotalAmount: unitPrice * quantity,
    };
  });
  return sellerOrder(id, orderNumber, {
    schemaVersion: 2,
    roundId: 'round-open',
    status,
    buyerName: '이천손님',
    deliveryPhone: '010-2345-6789',
    productId: orderItems[0].productId,
    productName: orderItems[0].productName,
    quantity: orderItems.reduce((sum, item) => sum + item.quantity, 0),
    orderItems,
    deliveryFee: 0,
    totalAmount: orderItems.reduce((sum, item) => sum + item.subtotalAmount, 0),
    deliveryAddress: {
      address: '경기도 이천시 중리천로 1',
      addressDetail: '2층',
      zipCode: '17379',
    },
    isMetropolitan: false,
    requestedDeliveryDate: '2026-10-06',
    createdAt: '2026-10-01T02:00:00.000Z',
    updatedAt: '2026-10-01T02:00:00.000Z',
    ...extra,
  });
}

// ── 셀러 정산 ──
/** 고정 시각에서 days일 뒤의 한국 날짜(YYYY-MM-DD). 서버가 주는 payableDate와 같은 모양이다. */
const kstDay = (days) =>
  new Date(Date.parse(hoursFromNow(24 * days)) + 9 * 3600_000).toISOString().slice(0, 10);
/** 서버처럼 정산 줄에 이체할 수 있는 상태와 첫날을 붙인다(docs/specs/api/settlements.md §6). */
const withPayout = (row) => {
  const held = row.payoutState === 'held' || Boolean(row.holdReason);
  const unpaid = row.status === 'pending' || row.status === 'confirmed';
  const payoutState = !unpaid
    ? null
    : held
      ? 'held'
      : row.status === 'confirmed'
        ? 'ready'
        : 'scheduled';
  return {
    ...row,
    payoutState,
    payableDate: payoutState === 'scheduled' ? (row.payableDate ?? kstDay(5)) : null,
  };
};
const SELLER_SETTLEMENTS = [
  {
    id: 'settle-0001',
    orderId: 'order-settle-0001-abcdef',
    roundId: 'round-closed',
    totalAmount: 33000,
    platformFee: 3300,
    netAmount: 29700,
    status: 'paid',
    settledAt: '2026-09-27T15:00:00.000Z',
    paidAt: '2026-10-06T02:00:00.000Z',
  },
  // UI 교체 P4: 상태별 배지 색(대기·확정·취소)과 "더 보기"를 찍는다.
  {
    id: 'settle-0002',
    orderId: 'order-settle-0002-abcdef',
    roundId: 'round-closed',
    totalAmount: 25000,
    platformFee: 2500,
    netAmount: 22500,
    status: 'confirmed',
    settledAt: '2026-09-26T15:00:00.000Z',
  },
  {
    id: 'settle-0003',
    orderId: 'order-settle-0003-abcdef',
    roundId: 'round-closed',
    totalAmount: 18000,
    platformFee: 1800,
    netAmount: 16200,
    status: 'pending',
    settledAt: '2026-09-25T15:00:00.000Z',
  },
  {
    id: 'settle-0004',
    orderId: 'order-settle-0004-abcdef',
    roundId: 'round-closed',
    totalAmount: 12000,
    platformFee: 1200,
    netAmount: 10800,
    status: 'cancelled',
    settledAt: '2026-09-24T15:00:00.000Z',
  },
  // 결제사 확인이 끝나지 않아 지급이 보류된 정산(OPERATION_ISSUES의 issue-visual-hold).
  {
    id: 'settle-0006',
    orderId: 'order-settle-0006-abcdef',
    roundId: 'round-closed',
    totalAmount: 30000,
    platformFee: 3000,
    netAmount: 27000,
    status: 'pending',
    payoutState: 'held',
    settledAt: '2026-09-24T14:00:00.000Z',
  },
].map(withPayout);
// 정산 "더 보기" 다음 쪽. 불러오는 중 모양을 찍도록 늦게 답한다.
const SELLER_SETTLEMENTS_MORE = [
  {
    id: 'settle-0005',
    orderId: 'order-settle-0005-abcdef',
    totalAmount: 15000,
    platformFee: 1500,
    netAmount: 13500,
    status: 'paid',
    settledAt: '2026-09-23T15:00:00.000Z',
  },
].map(withPayout);

// ── 어드민 주문: 회차(R-)·일반(L-) 주문을 상태별로 한 건씩 ──
function adminOrder(num, status, round) {
  return {
    id: `admin-order-${num}`,
    orderNumber: num,
    storeId: STORE_ID,
    userId: 'consumer-0001',
    status,
    totalAmount: 30000,
    deliveryMethod: 'direct',
    createdAt: '2026-09-28T01:00:00.000Z',
    ...(round ? { schemaVersion: 2, roundId: 'round-0001' } : { schemaVersion: 1, roundId: null }),
  };
}
const ADMIN_ORDERS = [
  adminOrder('R-PENDING', 'PENDING', true),
  adminOrder('R-HELD', 'DELIVERY_HELD', true),
  adminOrder('R-ACCEPTED', 'ACCEPTED', true),
  adminOrder('R-DELIVERING', 'DELIVERING', true),
  adminOrder('R-DELIVERED', 'DELIVERED', true),
  adminOrder('R-CANCELLED', 'CANCELLED', true),
  adminOrder('L-RECRUITING', 'RECRUITING', false),
  adminOrder('L-ACCEPTED', 'ACCEPTED', false),
  adminOrder('L-CONFIRMED', 'CONFIRMED', false),
  adminOrder('L-PREPARING', 'PREPARING', false),
  adminOrder('L-DELIVERING', 'DELIVERING', false),
  adminOrder('L-DELIVERED', 'DELIVERED', false),
  adminOrder('L-CANCELLED', 'CANCELLED', false),
  // 배송 완료 회차 주문(배송 후 환불 버튼)·고객·상품·가게 이름·요청사항, 환불 진행 중·실패 배지.
  {
    ...adminOrder('R-DELIVERED-NOTE', 'DELIVERED', true),
    buyerName: '김그린',
    productSummary: '동양란 만천홍 외 1개',
    storeName: '디어 오키드',
    requestNote:
      '리본 문구: 개업을 축하합니다\n보내는 분: 그린상사 임직원 일동\n오전 중 배송 부탁드립니다\n문 앞에 두세요',
  },
  { ...adminOrder('R-REFUNDING', 'CANCELLED', true), cancellationStatus: 'REFUNDING' },
  { ...adminOrder('R-REFUND-FAILED', 'CANCELLED', true), cancellationStatus: 'REFUND_FAILED' },
  // 상품·주문자·가게 이름이 있는 주문(개편 R8). 위 주문은 이름이 없는 옛 주문의 표시를 확인하는 데 쓴다.
  {
    ...adminOrder('GH-20260928-0142', 'DELIVERY_HELD', true),
    buyerName: '박소담',
    productSummary: '호접란 화이트 2분',
    storeName: '디어 오키드',
    totalAmount: 58000,
  },
  {
    ...adminOrder('GH-20260928-0143', 'CONFIRMED', true),
    buyerName: '이하늘',
    productSummary: '심비디움 만천홍 · 서양란 카틀레야 모둠 외 3개',
    storeName: '새싹 농원',
    totalAmount: 1284000,
  },
];

const ADMIN_SETTLEMENTS = [
  {
    id: 'admin-settle-0001',
    storeId: STORE_ID,
    orderId: 'order-settle-0001-abcdef',
    totalAmount: 33000,
    platformFee: 3300,
    netAmount: 29700,
    status: 'confirmed',
    settledAt: '2026-09-27T15:00:00.000Z',
    confirmedAt: '2026-09-27T15:00:00.000Z',
    paidAt: null,
    // 지급 대상 행에만 오는 정산 계좌(지급 완료 기록 버튼·가린 번호·복사).
    payoutAccount: {
      bankName: '국민은행',
      accountHolder: '디어오키드',
      accountNumber: '123456-01-987654',
    },
  },
  // 상태별 배지·회수 필요(빨강 채움)·지급 보류(주황)·가게 이름·주문번호.
  {
    id: 'admin-settle-0002',
    storeId: STORE_ID,
    storeName: '디어 오키드',
    orderId: 'order-settle-0002-abcdef',
    orderNumber: 'R-SETTLE-PENDING',
    totalAmount: 52000,
    platformFee: 5200,
    netAmount: 46800,
    status: 'pending',
    settledAt: '2026-09-28T15:00:00.000Z',
  },
  {
    id: 'admin-settle-0003',
    storeId: 'store-pending-0002',
    storeName: '새싹 농원',
    orderId: 'order-settle-0003-abcdef',
    orderNumber: 'R-SETTLE-HOLD',
    totalAmount: 41000,
    platformFee: 4100,
    netAmount: 36900,
    status: 'confirmed',
    holdReason: 'PROVIDER_REVERSAL',
    settledAt: '2026-09-26T15:00:00.000Z',
    confirmedAt: '2026-09-26T15:00:00.000Z',
  },
  {
    id: 'admin-settle-0004',
    storeId: STORE_ID,
    storeName: '디어 오키드',
    orderId: 'order-settle-0004-abcdef',
    orderNumber: 'R-SETTLE-RECOVERY',
    totalAmount: 28000,
    platformFee: 2800,
    netAmount: 25200,
    status: 'paid',
    recoveryRequired: true,
    recoveryAmount: 25200,
    settledAt: '2026-09-20T15:00:00.000Z',
    paidAt: '2026-09-22T01:00:00.000Z',
  },
  {
    id: 'admin-settle-0005',
    storeId: STORE_ID,
    orderId: 'order-settle-0005-abcdef',
    totalAmount: 19000,
    platformFee: 1900,
    netAmount: 17100,
    status: 'cancelled',
    settledAt: '2026-09-18T15:00:00.000Z',
  },
].map(withPayout);
// 정산 "더 보기" 다음 쪽. 불러오는 중 모양을 찍도록 늦게 답한다.
const ADMIN_SETTLEMENTS_MORE = [
  {
    id: 'admin-settle-0006',
    storeId: STORE_ID,
    storeName: '디어 오키드',
    orderId: 'order-settle-0006-abcdef',
    totalAmount: 15000,
    platformFee: 1500,
    netAmount: 13500,
    status: 'paid',
    settledAt: '2026-09-10T15:00:00.000Z',
    paidAt: '2026-09-12T01:00:00.000Z',
  },
].map(withPayout);

const ADMIN_USERS = [
  {
    id: 'consumer-with-info-0001',
    email: 'green.kim@example.test',
    name: '김그린',
    phone: '010-1234-5678',
    suspended: false,
    createdAt: '2026-09-27T15:00:00.000Z',
  },
  { id: 'consumer-empty-0002', email: 'no.info@example.test', name: '정보없음', suspended: false },
];

const ADMIN_INVITES = [
  {
    token: 'VALID001',
    createdBy: user.id,
    usedAt: null,
    usedBy: null,
    expiresAt: '2026-12-31T00:00:00.000Z',
    createdAt: '2026-09-28T00:00:00.000Z',
  },
  {
    token: 'USED0002',
    createdBy: user.id,
    usedAt: '2026-09-20T00:00:00.000Z',
    usedBy: 'seller-0002',
    expiresAt: '2026-12-31T00:00:00.000Z',
    createdAt: '2026-09-19T00:00:00.000Z',
  },
  {
    token: 'EXPIRED3',
    createdBy: user.id,
    usedAt: null,
    usedBy: null,
    expiresAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2025-12-25T00:00:00.000Z',
  },
  // 취소된 초대(취소됨 배지)와 받는 사람을 지정한 초대(UI 교체 P2b).
  {
    token: 'REVOKED4',
    createdBy: user.id,
    usedAt: null,
    usedBy: null,
    revokedAt: '2026-09-15T00:00:00.000Z',
    revokedBy: user.id,
    recipientEmail: 'new.seller@example.test',
    expiresAt: '2026-12-31T00:00:00.000Z',
    createdAt: '2026-09-14T00:00:00.000Z',
  },
];

// ── 회차: 예정·진행·마감·임시저장 한 건씩. 일정은 파일럿 첫 회차(목 10:00 오픈 → 일 24:00 마감) 형태 ──
function saleRound(id, name, status, schedule, counters = {}, overrides = {}) {
  return {
    id,
    storeId: STORE_ID,
    name,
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
    createdAt: '2026-09-28T15:00:00.000Z',
    updatedAt: '2026-09-28T15:00:00.000Z',
    ...overrides,
  };
}
const SALE_ROUNDS = [
  // 다가오는 회차는 고정 시각(clock.mjs) 기준 상대값이다. 날짜가 지나도 "예정" 화면이 그대로 찍힌다.
  saleRound('round-scheduled', '11월 3일 배송 회차', 'SCHEDULED', {
    orderOpenAt: hoursFromNow(-14),
    orderCloseAt: hoursFromNow(72),
    auctionAt: hoursFromNow(80),
    deliveryStartAt: hoursFromNow(96),
    deliveryEndAt: hoursFromNow(105),
  }),
  saleRound(
    'round-open',
    '10월 6일 배송 회차',
    'OPEN',
    {
      orderOpenAt: '2026-10-01T01:00:00.000Z',
      orderCloseAt: '2026-10-04T15:00:00.000Z',
      auctionAt: '2026-10-04T23:00:00.000Z',
      deliveryStartAt: '2026-10-05T15:00:00.000Z',
      deliveryEndAt: '2026-10-06T00:00:00.000Z',
    },
    {
      reservedDeliveryAddresses: 1,
      reservedItemQuantity: 2,
      orderedDeliveryAddresses: 6,
      orderedItemQuantity: 11,
      heldOrderCount: 1,
    },
  ),
  saleRound(
    'round-closed',
    '9월 29일 배송 회차',
    'CLOSED',
    {
      orderOpenAt: '2026-09-24T01:00:00.000Z',
      orderCloseAt: '2026-09-27T15:00:00.000Z',
      auctionAt: '2026-09-27T23:00:00.000Z',
      deliveryStartAt: '2026-09-28T15:00:00.000Z',
      deliveryEndAt: '2026-09-29T00:00:00.000Z',
    },
    { orderedDeliveryAddresses: 15, orderedItemQuantity: 27 },
  ),
  saleRound('round-draft', '11월 10일 배송 회차(작성 중)', 'DRAFT', {
    orderOpenAt: hoursFromNow(154),
    orderCloseAt: hoursFromNow(240),
    auctionAt: hoursFromNow(248),
    deliveryStartAt: hoursFromNow(264),
    deliveryEndAt: hoursFromNow(273),
  }),
  // 회차 상태 분기(배송 완료·취소·취소 멈춤)도 목록·상세에서 보이게 한 건씩 둔다(UI 교체 P4).
  saleRound(
    'round-completed',
    '9월 22일 배송 회차',
    'COMPLETED',
    {
      orderOpenAt: '2026-09-17T01:00:00.000Z',
      orderCloseAt: '2026-09-20T15:00:00.000Z',
      auctionAt: '2026-09-20T22:00:00.000Z',
      deliveryStartAt: '2026-09-21T15:00:00.000Z',
      deliveryEndAt: '2026-09-22T00:00:00.000Z',
    },
    { orderedDeliveryAddresses: 12, orderedItemQuantity: 20 },
    { closeReason: 'CAPACITY', completedAt: '2026-09-22T09:00:00.000Z' },
  ),
  saleRound(
    'round-cancelled',
    '9월 15일 배송 회차',
    'CANCELLED',
    {
      orderOpenAt: '2026-09-10T01:00:00.000Z',
      orderCloseAt: '2026-09-13T15:00:00.000Z',
      auctionAt: '2026-09-13T22:00:00.000Z',
      deliveryStartAt: '2026-09-14T15:00:00.000Z',
      deliveryEndAt: '2026-09-15T00:00:00.000Z',
    },
    {},
    {
      cancellation: {
        status: 'COMPLETED',
        reason: '경매 일정 취소',
        failedOrderId: null,
        updatedAt: '2026-09-12T03:00:00.000Z',
        completedAt: '2026-09-12T03:00:00.000Z',
      },
      cancelledAt: '2026-09-12T03:00:00.000Z',
    },
  ),
  saleRound(
    'round-cancel-stuck',
    '11월 17일 배송 회차',
    'SCHEDULED',
    {
      orderOpenAt: hoursFromNow(322),
      orderCloseAt: hoursFromNow(408),
      auctionAt: hoursFromNow(416),
      deliveryStartAt: hoursFromNow(432),
      deliveryEndAt: hoursFromNow(441),
    },
    {},
    {
      cancellation: {
        status: 'LOCAL_FAILED',
        reason: '경매 일정 취소',
        failedOrderId: null,
        updatedAt: '2026-10-29T03:00:00.000Z',
        completedAt: null,
      },
    },
  ),
];
// 상품별 수량은 회차 counters 합계와 맞춘다(판매 중 11개·결제 중 2개, 마감 27개).
const ROUND_ITEM_QUANTITIES = {
  OPEN: { ordered: [4, 5, 2], reserved: [1, 1, 0] },
  CLOSED: { ordered: [10, 10, 7], reserved: [0, 0, 0] },
};
function roundItems(round) {
  const quantities = ROUND_ITEM_QUANTITIES[round.status] ?? {
    ordered: [0, 0, 0],
    reserved: [0, 0, 0],
  };
  return [
    ['빅립', 30000, 10],
    ['만천홍', 25000, 10],
    ['v3', 45000, 10],
  ].map(([name, price, limit], i) => ({
    id: `${round.id}-item-${i + 1}`,
    roundId: round.id,
    storeId: STORE_ID,
    productId: `product-${i + 1}`,
    productNameSnapshot: `동양란 ${name}`,
    productImageUrlSnapshot: PRODUCT_IMAGES[`product-${i + 1}`][0] ?? null,
    roundPrice: price,
    saleLimitQuantity: limit,
    reservedQuantity: quantities.reserved[i],
    orderedQuantity: quantities.ordered[i],
    displayOrder: i,
    status: 'ACTIVE',
    ...(i === 0 ? { roundNote: '꽃대가 두 줄기 이상 곧게 올라온 아이들만 골라 올게요.' } : {}),
    createdAt: round.createdAt,
    updatedAt: round.updatedAt,
  }));
}

// ── 운영 확인 기록(가게 전체 목록·주문 상세) ──
function operationIssue(id, type, severity, status, orderId, updatedAt) {
  return {
    id,
    storeId: STORE_ID,
    orderId,
    paymentId: orderId,
    type,
    severity,
    status,
    createdAt: updatedAt,
    updatedAt,
    resolvedAt: status === 'OPEN' ? null : updatedAt,
    latestSnapshot: { orderStatus: 'CANCELLED', paymentStatus: 'UNKNOWN' },
    actions: [],
  };
}
const OPERATION_ISSUES = [
  operationIssue(
    'issue-visual-hold',
    'PROVIDER_REVERSAL_DETECTED',
    'critical',
    'OPEN',
    'order-settle-0006-abcdef',
    '2026-09-28T01:10:00.000Z',
  ),
  operationIssue(
    'issue-visual-0001',
    'FINALIZATION_REFUND_FAILED',
    'critical',
    'OPEN',
    'order-with-contact',
    '2026-10-06T01:10:00.000Z',
  ),
  operationIssue(
    'issue-visual-0002',
    'CUSTOMER_NOTICE_FAILED',
    'warning',
    'OPEN',
    'order-no-contact',
    '2026-10-06T02:30:00.000Z',
  ),
  // 보류 주문의 자동 환불 실패(환불 재시도 버튼)와 조치 기록(UI 교체 P4).
  {
    ...operationIssue(
      'issue-visual-0004',
      'AUTO_REFUND_FAILED',
      'critical',
      'OPEN',
      'order-round-held',
      '2026-10-06T03:00:00.000Z',
    ),
    actions: [
      {
        actorId: 'admin-visual-0001',
        actionType: 'RETRY_REFUND',
        performedAt: '2026-10-06T02:40:00.000Z',
        status: 'FAILED',
        failureReason: '결제사 응답 지연',
      },
      {
        actorId: 'admin-visual-0001',
        actionType: 'RESEND_SMS',
        performedAt: '2026-10-06T02:50:00.000Z',
        status: 'SUCCEEDED',
      },
    ],
  },
  // 사람이 메모와 함께 닫은 기록(운영 확인 전체 탭의 해결 경위, UI 교체 P4).
  {
    ...operationIssue(
      'issue-visual-0003',
      'AUTO_REFUND_FAILED',
      'warning',
      'RESOLVED',
      'order-with-contact',
      '2026-10-05T09:00:00.000Z',
    ),
    resolution: {
      method: 'MANUAL',
      actorId: 'admin-visual-0001',
      actorRole: 'admin',
      memo: '결제사 화면에서 환불 완료를 확인했어요',
      resolvedAt: '2026-10-05T09:00:00.000Z',
    },
  },
];

// ── 어드민 기사·배너 ──
const ADMIN_DRIVERS = [
  {
    id: 'driver-approved-0001',
    name: '박배송',
    email: 'driver.park@example.test',
    driverApproved: true,
    suspended: false,
    createdAt: '2026-09-20T01:00:00.000Z',
  },
  {
    id: 'driver-pending-0002',
    name: '이대기',
    email: null,
    driverApproved: false,
    suspended: false,
    createdAt: '2026-09-27T01:00:00.000Z',
  },
  {
    id: 'driver-suspended-0003',
    name: '최정지',
    email: 'driver.choi@example.test',
    driverApproved: true,
    suspended: true,
    createdAt: '2026-09-10T01:00:00.000Z',
  },
];
const ADMIN_STORES = [
  {
    id: STORE_ID,
    name: '디어 오키드',
    ownerId: user.id,
    status: 'active',
    commissionRate: 0.1,
    createdAt: '2026-08-01T01:00:00.000Z',
  },
  {
    id: 'store-pending-0002',
    name: '새싹 농원',
    ownerId: 'seller-0002',
    status: 'invited',
    createdAt: '2026-09-25T01:00:00.000Z',
  },
  {
    id: 'store-archived-0003',
    name: '정리된 가게',
    ownerId: 'seller-0003',
    status: 'archived',
    createdAt: '2026-07-01T01:00:00.000Z',
  },
];
const ADMIN_BANNER = {
  tagText: '이번 주 회차',
  headline: '경매에서 막 나온 동양란',
  subText: '목요일 10시 주문 시작 · 화요일 아침 배송',
  cta1: { label: '회차 보기', href: '/' },
  isActive: true,
};

const byStatus = (items, url) => {
  const st = url.searchParams.get('status');
  return items.filter((x) => !st || x.status === st);
};

/** [메서드, 경로 정규식, 처리 함수] — 첫 일치가 응답한다. 처리 함수는 { status?, body, delay? }를 돌려준다. */
// ── Firestore 에뮬레이터 시드 ──
// 셀러 상품·준비 화면은 브라우저가 Firestore products를 직접 구독한다. start.mjs가 이 값을 에뮬레이터에 넣는다.
// 저장소 firestore.rules가 그대로 적용되므로 읽기 조건(users 문서 role·storeId, stores.ownerId, 토큰 클레임)을 함께 맞춘다.
// 상품 id는 회차 항목(roundItems)의 product-1~3과 같다.
function storeProduct(name, price, extra = {}) {
  return {
    storeId: STORE_ID,
    name,
    images: [],
    price,
    category: 'orchid',
    saleType: 'normal',
    deliverySize: 'medium',
    isActive: true,
    createdAt: '2026-09-01T01:00:00.000Z',
    updatedAt: '2026-09-28T01:00:00.000Z',
    selection: {
      colors: ['핑크'],
      stemType: '외대',
      fragrance: 'light',
      bloomCondition: 'half',
      bundleUnit: '1분',
      careLevel: 'easy',
    },
    ...extra,
  };
}

export const firestoreSeed = {
  users: {
    [user.id]: {
      role: user.role,
      storeId: STORE_ID,
      suspended: false,
      name: user.name,
      email: user.email,
    },
  },
  stores: {
    [STORE_ID]: { ownerId: user.id, name: '디어 오키드' },
  },
  products: {
    // 셀러 주문 fixture(sellerOrder)가 쓰는 예전 일반 판매 상품 — 준비 물량 화면이 상품 이름을 찾는다.
    'product-0001': storeProduct('장미 꽃다발', 30000, {
      category: 'cut_flower',
      createdAt: '2026-08-10T01:00:00.000Z',
    }),
    'product-1': storeProduct('동양란 빅립', 30000, {
      images: PRODUCT_IMAGES['product-1'],
      createdAt: '2026-09-03T01:00:00.000Z',
      // 비교 기능 상품 추가 정보(소비자 fixture와 같은 값)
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
        {
          id: 'g3',
          name: '문구 택',
          choices: [
            { id: 'c6', label: '택 없음', priceDelta: 0 },
            { id: 'c7', label: '문구 택', priceDelta: 5000, asksTagText: true },
          ],
        },
      ],
      guaranteed: true,
      aliases: ['빅립 동양란', 'Big lip'],
    }),
    'product-2': storeProduct('동양란 만천홍', 25000, {
      images: PRODUCT_IMAGES['product-2'],
      createdAt: '2026-09-02T01:00:00.000Z',
    }),
    'product-3': storeProduct('동양란 v3', 45000, {
      createdAt: '2026-09-01T01:00:00.000Z',
    }),
    'product-4': storeProduct('오렌지 글로우', 38000, {
      images: PRODUCT_IMAGES['product-4'],
      isActive: false,
      createdAt: '2026-08-20T01:00:00.000Z',
    }),
    // 긴 상품 이름과 큰 금액이 줄바꿈·넘침 없이 보이는지 찍는다.
    'product-5': storeProduct(
      '개업 축하용 대형 호접란 화이트 핑크 투톤 5대 도자기 화분 세트(리본 문구 포함)',
      12850000,
      { isActive: false, createdAt: '2026-08-19T01:00:00.000Z' },
    ),
  },
};

/** Auth 에뮬레이터 커스텀 토큰 클레임 — firestore.rules의 currentRole·currentSellerFor가 읽는다. */
export const firebaseClaims = { role: user.role, storeId: STORE_ID };

// ── 상품 등록·수정 화면 ──
// 수정 화면은 API /stores/:storeId/products/:id/owner로 상품을 읽고, 등록 화면은 /varieties로 품종을 고른다.
const VARIETIES = [
  ['variety-biglip', '빅립', 'cymbidium', ['핑크', '레드']],
  ['variety-mancheonhong', '만천홍', 'cymbidium', ['레드']],
  ['variety-orange-glow', '오렌지 글로우', 'cymbidium', ['오렌지', '옐로우']],
].map(([id, name, subCategory, typicalColors]) => ({
  id,
  name,
  category: 'orchid',
  subCategory,
  flowerSize: 'medium',
  plantSize: 'medium',
  availableStemTypes: ['외대'],
  hasFragrance: true,
  fragranceLevel: 'light',
  bloomDuration: '60~90일',
  careLevel: 'easy',
  typicalColors,
  notes: '',
  createdAt: '2026-08-01T01:00:00.000Z',
}));

// 감사 기록(/admin/audit) — 종류 이름은 화면의 ACTION_LABEL과 맞춘다.
// actorName·targetName은 실제 API(admin.service getAuditLogs)가 읽을 때 붙이는 지금 이름이다. 마지막 기록은 대상을
// 찾지 못한 경우(targetName null)라 화면이 ID를 그대로 보인다.
const ADMIN_AUDIT_LOGS = [
  {
    id: 'audit-1',
    action: 'admin.driver.approved',
    actorId: 'admin-visual-0001',
    actorName: '김운영',
    targetType: 'driver',
    targetId: 'driver-visual-0002',
    targetName: '이대기',
    // 실제 API(admin.service approveDriver)와 같은 모양: driverApproved 참·거짓.
    before: { driverApproved: false },
    after: { driverApproved: true },
    reason: null,
    createdAt: '2026-10-05T01:20:00.000Z',
  },
  {
    id: 'audit-2',
    action: 'admin.order.force_refunded',
    actorId: 'admin-visual-0001',
    actorName: '김운영',
    targetType: 'order',
    targetId: 'order-round-multi',
    targetName: '20261001-000001',
    // 실제 API(admin.service forceRefund)와 같은 모양: 강제환불 뒤 상태는 CANCELLED.
    before: { status: 'ACCEPTED' },
    after: { status: 'CANCELLED' },
    reason: '꽃 상태 불량으로 손님 요청',
    createdAt: '2026-10-04T08:05:00.000Z',
  },
  {
    id: 'audit-3',
    action: 'store.payout_account.updated',
    actorId: 'admin-visual-0001',
    actorName: '김운영',
    targetType: 'store',
    targetId: STORE_ID,
    targetName: null,
    before: null,
    after: { bankName: '농협은행', accountNumberLast4: '7788' },
    reason: null,
    createdAt: '2026-10-02T03:00:00.000Z',
  },
];
// 옵션 재고(/settings/option-stocks) — 직접 출력한 화분 등.
const OPTION_STOCKS = [
  {
    id: 'stock-1',
    storeId: STORE_ID,
    name: '3D 출력 화분 · 흰색 중형',
    stockQuantity: 20,
    reservedQuantity: 2,
    orderedQuantity: 7,
    remainingQuantity: 11,
  },
  {
    id: 'stock-2',
    storeId: STORE_ID,
    name: '3D 출력 화분 · 연두 소형',
    stockQuantity: 10,
    reservedQuantity: 0,
    orderedQuantity: 10,
    remainingQuantity: 0,
  },
];
const HUB_ARRIVED_ORDERS = [
  {
    id: 'order-hub-1',
    status: 'HUB_ARRIVED',
    totalAmount: 38000,
    createdAt: '2026-10-05T02:10:00.000Z',
    items: [
      { name: '호접란 2대', quantity: 1 },
      { name: '스투키', quantity: 1 },
    ],
    customerName: '김*연',
    pickupCode: '4821',
  },
];
const DELIVERY_CONFIG = {
  directFee: 3000,
  hubFee: 1000,
  parcelFee: 4000,
  freeThresholdDirect: 50000,
  freeThresholdHub: 30000,
  freeThresholdParcel: 50000,
  weatherRestrictionActive: false,
};
function adminSettlementsSummary() {
  const sum = (list, key) => list.reduce((total, s) => total + (s[key] ?? 0), 0);
  const payable = ADMIN_SETTLEMENTS.filter((s) => s.status === 'confirmed');
  const paid = ADMIN_SETTLEMENTS.filter((s) => s.status === 'paid');
  const held = payable.filter((s) => s.payoutState === 'held');
  const recovery = ADMIN_SETTLEMENTS.filter((s) => (s.recoveryAmount ?? 0) > 0);
  return {
    count: ADMIN_SETTLEMENTS.length,
    payable: { count: payable.length, netAmount: sum(payable, 'netAmount') },
    held: { count: held.length, netAmount: sum(held, 'netAmount') },
    paid: { count: paid.length, netAmount: sum(paid, 'netAmount') },
    platformFee: sum(ADMIN_SETTLEMENTS, 'platformFee'),
    recovery: { count: recovery.length, amount: sum(recovery, 'recoveryAmount') },
    truncated: false,
  };
}
const HUBS = [
  {
    id: 'hub-0001',
    name: '이천 부발 픽업점',
    address: '경기도 이천시 부발읍 경충대로 2091',
    addressDetail: '1층 꽃집',
    operatingHours: '평일 10:00~19:00',
    isActive: true,
  },
  {
    id: 'hub-0002',
    name: '증포동 거점',
    address: '경기도 이천시 증포동 403',
    addressDetail: null,
    operatingHours: null,
    isActive: false,
  },
];

// ── 팔도감 벤치마킹 비교 기능(고객 반응·입점 문의) ──
const STORE_REVIEWS = [
  [
    'review-1',
    'product-1',
    5,
    '꽃대가 사진보다 튼실하게 왔어요. 화요일 아침에 정확히 문 앞에 있었습니다.',
    '이*연',
    '2026-09-30T02:00:00.000Z',
  ],
  [
    'review-2',
    'product-1',
    5,
    '도자기 화분으로 골랐는데 선물하기 좋네요.',
    '정*호',
    '2026-09-23T05:00:00.000Z',
  ],
  [
    'review-3',
    'product-2',
    4,
    '반쯤 핀 상태로 와서 일주일 뒤에 활짝 폈어요.',
    '최*은',
    '2026-09-16T08:00:00.000Z',
  ],
].map(([id, productId, rating, text, authorName, createdAt]) => ({
  id,
  productId,
  rating,
  text,
  authorName,
  createdAt,
}));
// 판매자가 숨긴 후기(숨김 배지·사유, UI 교체 P4).
STORE_REVIEWS.push({
  id: 'review-4',
  productId: 'product-1',
  rating: 1,
  text: '다른 가게 홍보 글입니다',
  authorName: '광*고',
  createdAt: '2026-09-10T02:00:00.000Z',
  hidden: true,
  hiddenReasonCode: 'spam',
  hiddenNote: '다른 가게 홍보',
  hiddenByRole: 'seller',
  hiddenAt: '2026-09-11T03:00:00.000Z',
});
const benchmarkRoutes = [
  ['GET', /^\/stores\/[^/]+\/reviews$/, () => ({ body: STORE_REVIEWS })],
  [
    'GET',
    /^\/stores\/[^/]+\/restock-subscriptions\/summary$/,
    () => ({
      body: [
        { productId: 'product-2', productName: '동양란 만천홍', count: 7 },
        { productId: 'product-4', productName: '오렌지 글로우', count: 3 },
      ],
    }),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/product-requests$/,
    () => ({
      body: [
        { id: 'request-1', text: '흰 호접란 큰 화분', createdAt: '2026-10-02T03:00:00.000Z' },
        { id: 'request-2', text: '수국', createdAt: '2026-10-01T09:00:00.000Z' },
        { id: 'request-3', text: '개업 축하용 금전수', createdAt: '2026-09-29T01:00:00.000Z' },
      ],
    }),
  ],
  [
    'GET',
    /^\/admin\/partner-inquiries$/,
    () => ({
      body: [
        {
          id: 'inquiry-1',
          farmName: '여주 햇살농원',
          region: '경기 여주',
          contact: '010-9876-5432',
          message: '호접란 2,000분 규모로 재배합니다. 주 1회 납품 가능합니다.',
          createdAt: '2026-10-02T05:00:00.000Z',
        },
        // UI 교체 P2b: 연락 전·이메일 연락처 카드(배지·링크 모양).
        {
          id: 'inquiry-2',
          farmName: '제주 동백정원',
          region: '제주 서귀포',
          contact: 'camellia@example.test',
          message: '동백 분재를 소량 납품하고 싶습니다.\n사진은 메일로 보내 드릴게요.',
          contactedAt: null,
          createdAt: '2026-10-01T02:00:00.000Z',
        },
      ],
    }),
  ],
  // 숨긴 후기(/admin/reviews, 기능 플래그 reviews). 사진은 외부 주소라 넣지 않는다.
  [
    'GET',
    /^\/admin\/reviews\/hidden$/,
    () => ({
      body: {
        reviews: [
          {
            id: 'hidden-review-1',
            productId: 'product-1',
            storeId: 'store-visual-0001',
            storeName: '디어 오키드',
            productName: '호접란 화이트',
            rating: 1,
            text: '연락처 010-0000-0000으로 전화 주세요. 꽃이 금방 시들었어요.',
            authorName: '김*린',
            createdAt: '2026-10-03T01:00:00.000Z',
            hidden: true,
            hiddenReasonCode: 'privacy',
            hiddenNote: '전화번호가 적혀 있음',
            hiddenAt: '2026-10-03T05:00:00.000Z',
            hiddenByRole: 'seller',
          },
          {
            id: 'hidden-review-2',
            productId: 'product-2',
            storeId: 'store-visual-0001',
            storeName: '디어 오키드',
            productName: null,
            rating: 2,
            text: '광고 문구',
            authorName: '이*수',
            createdAt: '2026-10-02T01:00:00.000Z',
            hidden: true,
            hiddenAt: '2026-10-02T03:00:00.000Z',
            hiddenByRole: 'admin',
          },
        ],
        hasMore: true,
        limit: 100,
      },
    }),
  ],
];

const packingRow = (seq, addressLabel, buyerName, items, over = {}) => ({
  orderId: `order-label-${seq}`,
  orderNumber: `20261001-${String(seq).padStart(6, '0')}`,
  status: 'PREPARING',
  cancelling: false,
  createdAt: '2026-10-01T01:00:00.000Z',
  buyerName,
  recipientName: null,
  addressLabel,
  packageLabel: null,
  requestNote: null,
  items: items.map(([productName, quantity, options = [], tagTexts]) => ({
    roundItemId: null,
    productId: null,
    productName,
    quantity,
    options,
    ...(tagTexts ? { tagTexts } : {}),
  })),
  ...over,
});
// 회차 라벨 인쇄 화면. 화분 여럿, 문구가 있는 주문, 취소 중·배송이 끝난 주문을 섞었다.
const ROUND_PACKING_ROWS = [
  packingRow(11, '101동 1203호', '김민지', [['만천홍', 1]], {
    recipientName: '박서연',
    packageLabel: '김민지',
  }),
  packingRow(12, '203동 502호', '이준호', [['빅립', 2, ['화분: 백자']]], {
    packageLabel: '(주)그린로지스 대표이사 이준호',
  }),
  packingRow(13, '힐스테이트이천역2단지 1203동 2501호', '최유진', [
    ['대만에서 온 큰 꽃 호접란 만천홍 두 줄기', 1, ['화분: 손으로 빚은 백자']],
    [
      '만천홍',
      2,
      ['문구 택: 문구 택'],
      [
        { main: '생신 축하드려요', sub: '사랑하는 딸 지은, 사위 민호' },
        { main: '사랑해요', sub: '' },
      ],
    ],
  ]),
  packingRow(14, '305동 101호', '정하늘', [['만천홍', 1]], { cancelling: true }),
  packingRow(15, '102동 804호', '한지우', [['빅립', 1]], { status: 'DELIVERED' }),
];

export const routes = [
  ...adminWork.routes,
  ...benchmarkRoutes,
  [
    'GET',
    /^\/stores\/[^/]+\/orders$/,
    ({ url }) => {
      if (url.searchParams.get('scope') !== 'archive') return { body: SELLER_ORDERS };
      return url.searchParams.get('cursor')
        ? { body: { orders: ARCHIVED_ORDERS_MORE, hasMore: false, nextCursor: null }, delay: 8000 }
        : { body: { orders: ARCHIVED_ORDERS, hasMore: true, nextCursor: 'visual-archive-2' } };
    },
  ],
  // 주문 목록의 전화번호·주소 검색. 응답은 목록과 같은 모양이다.
  [
    'POST',
    /^\/stores\/[^/]+\/orders\/search$/,
    ({ body }) => {
      const query = String(JSON.parse(body).query).replace(/\s/g, '');
      const matches = ({ deliveryPhone, deliveryAddress: { address, addressDetail } }) =>
        `${address}${addressDetail}`.replace(/\s/g, '').includes(query) ||
        (deliveryPhone ?? '').includes(query);
      return { body: [...SELLER_ORDERS, ...ARCHIVED_ORDERS].filter(matches) };
    },
  ],
  // 회차 포장 라벨 CSV(회차 상세 "포장 라벨 CSV 내려받기"). 주문 상세 경로보다 먼저 둔다.
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/package-labels$/,
    () => ({
      body: [
        {
          orderId: 'order-round-gift',
          orderNumber: '20261001-000011',
          buyerName: '김민지',
          recipientName: '박서연',
          packageLabel: '김민지',
          items: [{ productName: '만천홍', quantity: 1, options: [] }],
        },
        {
          orderId: 'order-round-label',
          orderNumber: '20261001-000012',
          buyerName: '이준호',
          recipientName: null,
          packageLabel: '(주)그린로지스 대표이사 이준호',
          items: [{ productName: '빅립', quantity: 2, options: ['화분: 백자'] }],
        },
      ],
    }),
  ],
  // 회차 포장 목록(판매자 앱 /packing/[회차]). 주문 상세 경로보다 먼저 둔다.
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/packing-list$/,
    ({ url }) => ({
      body: packingRows(
        SELLER_ORDERS.filter((order) => order.roundId === url.searchParams.get('roundId')),
      ),
    }),
  ],
  // 회차 문구 택 CSV(회차 상세 "택 문구 CSV 내려받기"). 주문 상세 경로보다 먼저 둔다.
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/tag-texts$/,
    () => ({
      body: [
        ['생신 축하드려요', '사랑하는 딸 지은, 사위 민호'],
        ['사랑해요', ''],
      ].map(([main, sub], index) => ({
        orderId: 'order-round-tag',
        orderNumber: '20261002-000008',
        productName: '동양란 빅립',
        potNumber: index + 1,
        potCount: 2,
        main,
        sub,
      })),
    }),
  ],
  // 홈의 끝난 주문 건수(완료·취소 탭). 주문 상세 경로보다 먼저 둔다(summary를 주문 id로 읽지 않게).
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/summary$/,
    () => ({
      body: { archivedStatusCounts: { DELIVERED: 12, PICKED_UP: 1, REVIEWED: 3, CANCELLED: 2 } },
    }),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/([^/]+)$/,
    ({ params: [id] }) => {
      const o = [
        ...SELLER_ORDERS,
        ...DETAIL_ONLY_ORDERS,
        ...ARCHIVED_ORDERS,
        ...ARCHIVED_ORDERS_MORE,
      ].find((x) => x.id === id);
      return o
        ? { body: { ...o, ...DETAIL_EXTRAS[id] } }
        : { status: 404, body: { message: '주문 없음' } };
    },
  ],
  // 고객 사유 종결 판정(주문 상세). 보류 주문(order-round-held)은 고객 책임·재배송비 5,000원 미결제이고
  // 보류 시각(2026-10-05T23:30Z)으로 계산한 결제 마지막 날(10월 9일)이 지났고 결제 요청도 24시간을 넘겨
  // API 판정(customer-fault-closure.service.ts)이 OK다. 그 밖의 주문은 보류가 아니라 NOT_HELD다.
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/customer-fault-closure$/,
    ({ params: [id] }) => ({
      body:
        id === 'order-round-held'
          ? {
              eligible: true,
              reason: 'OK',
              closureReasonCode: 'REDELIVERY_FEE_UNPAID',
              eligibleAt: '2026-10-09T15:00:00.000Z',
              paymentDeadlineDate: '2026-10-09',
              redeliveryFee: 5000,
            }
          : {
              eligible: false,
              reason: 'NOT_HELD',
              closureReasonCode: null,
              eligibleAt: null,
              paymentDeadlineDate: null,
              redeliveryFee: null,
            },
    }),
  ],
  // 배송 후 환불 가능 여부(주문 상세, UI 교체 P4): 배송 완료는 기간 안, 구매 확정은 정산 지급 뒤라 막힘.
  [
    'GET',
    /^\/stores\/[^/]+\/orders\/([^/]+)\/post-delivery-refund$/,
    ({ params: [id] }) => ({
      body:
        id === 'order-delivered'
          ? { eligible: true, reason: 'OK', deadline: '2026-11-05T14:59:00.000Z', amount: 33000 }
          : { eligible: false, reason: 'SETTLEMENT_PAID', deadline: null, amount: 33000 },
    }),
  ],
  // 경매 시세(회차·준비 화면의 상품별 참고 시세). fixture 상품은 시세 연결이 없어 비어 있다(지어낸 시세를 두지 않는다).
  ['GET', /^\/stores\/[^/]+\/market-prices$/, () => ({ body: { summaries: {} } })],
  ['GET', /^\/stores\/[^/]+\/operation-issues$/, () => ({ body: { items: OPERATION_ISSUES } })],
  // 조치(문자 재발송·환불 재시도) 뒤 앱이 기록 한 건을 다시 읽는다.
  [
    'GET',
    /^\/stores\/[^/]+\/operation-issues\/([^/]+)$/,
    ({ params: [id] }) => {
      const issue = OPERATION_ISSUES.find((i) => i.id === id);
      return issue ? { body: issue } : { status: 404, body: { message: '기록 없음' } };
    },
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/settlements\/summary$/,
    ({ url }) => ({
      body: {
        date: url.searchParams.get('date') ?? '2026-09-28',
        count: 4,
        totalAmount: 88000,
        totalPlatformFee: 8800,
        totalNetAmount: 79200,
        byStatus: { pending: 1, confirmed: 1, paid: 1, cancelled: 1 },
      },
    }),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/settlements$/,
    ({ url }) =>
      url.searchParams.get('cursor')
        ? {
            body: { settlements: byStatus(SELLER_SETTLEMENTS_MORE, url), hasMore: false },
            delay: 8000,
          }
        : {
            body: {
              settlements: byStatus(SELLER_SETTLEMENTS, url),
              // "더 보기"는 조건 없는 목록에서만 찍는다. 합계는 기간·상태별로 끝까지 받아 기다리게 된다.
              ...(url.searchParams.get('from') || url.searchParams.get('status')
                ? { hasMore: false }
                : { hasMore: true, nextCursor: 'visual-more' }),
            },
          },
  ],
  ['GET', /^\/admin\/orders$/, ({ url }) => ({ body: { orders: byStatus(ADMIN_ORDERS, url) } })],
  [
    'GET',
    /^\/admin\/settlements$/,
    ({ url }) =>
      url.searchParams.get('cursor')
        ? { body: { settlements: ADMIN_SETTLEMENTS_MORE, hasMore: false }, delay: 8000 }
        : { body: { settlements: ADMIN_SETTLEMENTS, hasMore: true, nextCursor: 'visual-more' } },
  ],
  // 합계 카드는 같은 목록에서 계산한다(서버 계산과 같은 모양).
  ['GET', /^\/admin\/settlements\/summary$/, () => ({ body: adminSettlementsSummary() })],
  // 새로고침 시 '불러오는 중...'을 볼 수 있게 약간 늦춘다.
  ['GET', /^\/admin\/users$/, () => ({ body: { users: ADMIN_USERS }, delay: 700 })],
  ['GET', /^\/admin\/invite$/, () => ({ body: ADMIN_INVITES })],
  ['GET', /^\/admin\/stores$/, () => ({ body: { stores: ADMIN_STORES } })],
  ['GET', /^\/stores\/[^/]+\/sale-rounds$/, () => ({ body: { items: SALE_ROUNDS } })],
  [
    'GET',
    /^\/stores\/[^/]+\/sale-rounds\/([^/]+)$/,
    ({ params: [id] }) => {
      const round = SALE_ROUNDS.find((r) => r.id === id);
      return round
        ? { body: { ...round, items: roundItems(round) } }
        : { status: 404, body: { message: '회차 없음' } };
    },
  ],
  // 공용 더 보기(LoadMoreFooter)를 찍으려고 다음 쪽이 있다고 답한다. 다음 쪽은 늦게 답해 불러오는 중을 찍는다.
  [
    'GET',
    /^\/admin\/drivers$/,
    ({ url }) => {
      // 어드민 사이드바 할 일 수(승인 대기)는 status=pending으로 묻는다. API와 같은 기준(미승인·미정지)으로 거른다.
      if (url.searchParams.get('status') === 'pending') {
        const drivers = ADMIN_DRIVERS.filter((d) => !d.driverApproved && !d.suspended);
        return { body: { drivers, total: drivers.length, hasMore: false, nextCursor: null } };
      }
      return url.searchParams.get('cursor')
        ? { body: { drivers: [], hasMore: false }, delay: 8000 }
        : { body: { drivers: ADMIN_DRIVERS, hasMore: true, nextCursor: 'visual-more' } };
    },
  ],
  ['GET', /^\/admin\/banner$/, () => ({ body: ADMIN_BANNER })],
  ['GET', /^\/stores\/[^/]+\/delivery-config$/, () => ({ body: DELIVERY_CONFIG })],
  // 설정 · 배송비 화면은 판매자 전용 조회 경로를 쓴다.
  ['GET', /^\/stores\/[^/]+\/delivery-config\/owner$/, () => ({ body: DELIVERY_CONFIG })],
  // 이번 달 몇몇 날짜에 한도를 넣는다(보는 달이 바뀌어도 같은 날짜 모양이 보이게 from의 연·월을 따른다).
  [
    'GET',
    /^\/stores\/[^/]+\/daily-caps$/,
    ({ url }) => {
      const month = (url.searchParams.get('from') ?? '2026-10-01').slice(0, 7);
      return {
        body: {
          caps: [
            { date: `${month}-10`, totalCap: 20, usedSlots: 12 },
            { date: `${month}-11`, totalCap: 20, usedSlots: 20 },
            { date: `${month}-17`, totalCap: 15, usedSlots: 3 },
          ],
        },
      };
    },
  ],
  ['GET', /^\/stores\/[^/]+\/hubs$/, () => ({ body: { hubs: HUBS } })],
  [
    'GET',
    /^\/stores\/[^/]+\/hubs\/([^/]+)$/,
    ({ params: [id] }) => {
      const hub = HUBS.find((h) => h.id === id);
      return hub ? { body: hub } : { status: 404, body: { message: '거점 없음' } };
    },
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/hubs\/([^/]+)\/orders$/,
    () => ({ body: { orders: HUB_ARRIVED_ORDERS } }),
  ],
  ['GET', /^\/admin\/audit-logs$/, () => ({ body: ADMIN_AUDIT_LOGS })],
  ['GET', /^\/stores\/[^/]+\/option-stocks$/, () => ({ body: { stocks: OPTION_STOCKS } })],
  [
    'GET',
    /^\/stores\/[^/]+\/payout-account$/,
    () => ({
      body: {
        account: {
          bankName: '농협은행',
          accountHolder: '검증 판매자',
          accountNumberMasked: '351-****-****-7788',
          accountNumberLast4: '7788',
        },
      },
    }),
  ],
  [
    'GET',
    /^\/stores\/([^/]+)$/,
    ({ params: [id] }) => ({
      body: {
        id,
        name: '그린러브 검증 가게',
        ceoName: '김농부',
        phone: '010-4452-2104',
        address: '경기도 이천시 부발읍 경충대로 2091',
        businessNumber: '123-45-67890',
        logoUrl: '',
      },
    }),
  ],
  // 파일럿 가게와 같은 회차 판매 가게 — 설정에서 예전 방식 메뉴(배송비·배송 슬롯·거점)가 숨는다.
  [
    'GET',
    /^\/stores\/([^/]+)\/public-profile$/,
    ({ params: [id] }) => ({
      body: {
        id,
        name: '그린러브 검증 가게',
        logoUrl: null,
        salesMode: 'round_direct',
        // 비교 기능: 가게 소개·품질 보장·남은 수량 공개
        intro: '매주 경매에서 직접 골라 보내는 이천 꽃집',
        story: '매주 경매에서 상태 좋은 동양란만 골라 들여옵니다.',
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
      },
    }),
  ],
  [
    'GET',
    /^\/stores\/[^/]+\/products\/([^/]+)\/owner$/,
    ({ params: [id] }) => {
      const product = firestoreSeed.products[id];
      return product
        ? { body: { id, ...product } }
        : { status: 404, body: { message: '상품 없음' } };
    },
  ],
  [
    'GET',
    /^\/varieties$/,
    ({ url }) => ({
      body: VARIETIES.filter(
        (v) => !url.searchParams.get('category') || v.category === url.searchParams.get('category'),
      ),
    }),
  ],
  [
    'GET',
    /^\/varieties\/([^/]+)$/,
    ({ params: [id] }) => {
      const variety = VARIETIES.find((v) => v.id === id);
      return variety ? { body: variety } : { status: 404, body: { message: '품종 없음' } };
    },
  ],
];

// 상세페이지 화면: 여덟 칸을 모두 채운 상품(사진 다섯 칸, 크기, 고르는 기준, 도감). 사진은 예시 사진을 나눠 쓴다.
const DETAIL_FULL_IMAGES = [0, 1, 2, 0, 1].map((slot, index) => `${photoUrls(slot)}&copy=${index}`);
const DETAIL_FULL_ROUTES = [
  [
    'GET',
    /^\/stores\/[^/]+\/products\/([^/]+)\/owner$/,
    ({ params: [id] }) => ({
      body: {
        id,
        ...firestoreSeed.products['product-2'],
        varietyId: 'variety-mancheonhong',
        images: DETAIL_FULL_IMAGES,
        photoByKind: Object.fromEntries(
          ['whole', 'closeup', 'scale', 'packed', 'placed'].map((kind, index) => [
            kind,
            DETAIL_FULL_IMAGES[index],
          ]),
        ),
        size: { heightCm: 60, widthCm: 40, potDiameterCm: 12, bloomCount: 14 },
        pickCriteria: ['꽃대가 두 줄기인 화분', '잎이 단단하고 반점이 없는 화분'],
      },
    }),
  ],
  [
    'GET',
    /^\/varieties\/([^/]+)$/,
    () => ({
      body: {
        ...VARIETIES[1],
        intro: '진한 자홍색 꽃이 피는 난이에요. 두 줄기 꽃대에 꽃이 나란히 피어 선물하기 좋아요.',
        careGuide: {
          watering: '화분 속이 마르면 아침에 미지근한 물을 흠뻑 주세요.',
          light: '직사광선만 피하면 어디든 좋아요.',
          temperature: '낮 21~27도, 밤 16도 이상이 좋아요.',
        },
        occasions: ['parents', 'holiday', 'celebration'],
      },
    }),
  ],
];

/** 어드민 빈 목록·조회 오류 화면(개편 R8). */
const ADMIN_LIST_PAGES = [
  ['orders', '주문', true],
  ['settlements', '정산', true],
  ['drivers', '기사', true],
  ['stores', '판매자', true],
  ['users', '고객', true],
  ['invite', '초대', true],
  ['varieties', '품종 도감', true],
  ['banner', '배너', false],
  ['audit', '감사 기록', true],
];
function adminStateScreens() {
  return ADMIN_LIST_PAGES.flatMap(([page, name, hasEmpty]) => [
    ...(hasEmpty
      ? [
          {
            id: `admin-${page}-none`,
            group: '어드민 · 상태',
            title: `${name} · 빈 목록`,
            path: `/admin/${page}`,
            scenario: 'admin-empty',
          },
        ]
      : []),
    {
      id: `admin-${page}-error`,
      group: '어드민 · 상태',
      title: `${name} · 조회 오류`,
      path: `/admin/${page}`,
      scenario: 'admin-error',
      expectedErrors: ['status of 500 \\(Internal Server Error\\).*/(admin|varieties)'],
    },
  ]);
}

/** 어드민 쓰기 요청(확정까지 누름) — 작업 전·후 요청 본문이 같은지 parity.mjs로 비교한다(개편 R8). */
function adminSubmitScreens() {
  const submit = (id, title, page, steps) => ({
    id: `admin-submit-${id}`,
    group: '어드민 · 확정',
    title,
    path: `/admin/${page}`,
    steps,
    viewport: true,
  });
  const menu = (target, item) => [
    { clickSelector: `button[aria-label="${target} 동작 더 보기"]:visible` },
    { clickSelector: `[role="menuitem"]:has-text("${item}")` },
  ];
  // 확정 버튼은 확인창의 마지막 버튼이다.
  const confirm = { clickSelector: '[role="dialog"] button >> nth=-1' };
  const check = { clickSelector: '[role="dialog"] input[type="checkbox"]' };
  return [
    submit('refund', '주문 · 배송 보류 환불', 'orders', [
      { clickSelector: 'button[aria-label="주문 GH-20260928-0142 환불"]:visible' },
      { fill: { label: '환불 사유 (선택)', value: '주소 확인 불가' } },
      check,
      confirm,
    ]),
    submit('refund-menu', '주문 · 메뉴 환불', 'orders', [
      ...menu('주문 R-ACCEPTED', '환불'),
      check,
      confirm,
    ]),
    submit('post-delivery-refund', '주문 · 배송 후 환불', 'orders', [
      ...menu('주문 R-DELIVERED-NOTE', '배송 후 환불'),
      { click: '꽃 상함' },
      { fill: { label: '메모 (고객에게는 보이지 않음, 필수)', value: '꽃잎이 상해 도착' } },
      confirm,
    ]),
    submit('pay', '정산 · 지급 완료 기록', 'settlements', [
      {
        clickSelector: 'button[aria-label="주문 order-settle-0001-abcdef 지급 완료 기록"]:visible',
      },
      check,
      confirm,
    ]),
    submit('driver-approve', '기사 · 승인', 'drivers', [
      { clickSelector: 'button[aria-label="기사 이대기 승인"]' },
      confirm,
    ]),
    submit('driver-suspend', '기사 · 정지', 'drivers', [...menu('기사 박배송', '정지'), confirm]),
    submit('driver-unsuspend', '기사 · 정지 풀기', 'drivers', [
      ...menu('기사 최정지', '정지 풀기'),
      confirm,
    ]),
    submit('user-suspend', '고객 · 정지', 'users', [...menu('고객 김그린', '정지'), confirm]),
    submit('store-archive', '판매자 · 정리하기', 'stores', [
      ...menu('판매자 디어 오키드', '정리하기'),
      confirm,
    ]),
    submit('store-restore', '판매자 · 복구', 'stores?status=all', [
      ...menu('판매자 정리된 가게', '복구하기'),
      confirm,
    ]),
    submit('store-sales-mode', '판매자 · 판매 방식 바꾸기', 'stores', [
      ...menu('판매자 디어 오키드', '회차 판매로 바꾸기'),
      confirm,
    ]),
    submit('store-commission', '판매자 · 수수료 저장', 'stores', [
      ...menu('판매자 디어 오키드', '수수료 바꾸기'),
      { press: '저장' },
    ]),
    submit('invite-create', '초대 · 만들기', 'invite', [
      { fill: { label: '받는 사람 이메일', value: 'new.seller@example.test' } },
      { click: '새 초대 링크 만들기' },
    ]),
    submit('invite-revoke', '초대 · 취소', 'invite', [
      ...menu('초대 VALID001', '초대 취소'),
      confirm,
    ]),
    submit('banner', '배너 · 저장', 'banner', [
      { fill: { label: '헤드라인', value: '새 헤드라인' } },
      { click: '저장하기' },
    ]),
    submit('variety', '품종 도감 · 저장', 'varieties', [
      { click: '만천홍' },
      { fill: { label: '물 주기', value: '10일에 한 번' } },
      { click: '저장하기' },
    ]),
  ];
}

/**
 * 자동 캡처 대상 화면. id는 파일 이름, group은 보고서 묶음이다.
 * auth: false면 로그인 없이 연다. 회차·상품 같은 fixture가 없는 화면은 빈 상태나 오류로 찍히고,
 * 캡처 기록(missing)에 빠진 API 경로가 남는다.
 * firestore: true는 브라우저가 Firestore `products`를 직접 구독하는 화면(useStoreProducts)이다. 에뮬레이터가
 * 없으면(운영 빌드 --prod) 데이터 없이 "연결 중"·로딩으로 찍히므로 shots.mjs가 정상 판정에서 뺀다.
 */
/** 상세페이지 파일(docs/specs/frontend/detail-package.md)을 고르는 단계. 사진은 예시 사진이다. */
function pickPackage(name) {
  const photos = listPhotos().map(({ file }, index) => ({
    kind: ['whole', 'closeup', 'scale'][index],
    mime: 'image/jpeg',
    base64: readFileSync(file).toString('base64'),
  }));
  const value = {
    format: 'greenlove.detail-package',
    version: 1,
    createdAt: '2026-10-05T15:20:00+09:00',
    product: {
      name,
      colors: ['핑크', '화이트'],
      stemType: '쌍대',
      size: { heightCm: 60, potDiameterCm: 12, bloomCount: 14 },
      pickCriteria: ['꽃대가 두 줄기인 화분', '봉오리가 절반쯤 열린 것'],
    },
    variety: {
      name: name.replace('동양란 ', ''),
      intro: '진분홍 꽃잎이 꽃대를 따라 줄지어 피는 호접란이에요.',
      careGuide: { watering: '겉흙이 마르면 7~10일에 한 번', light: '커튼 너머 밝은 창가' },
      occasions: ['housewarming', 'interior'],
    },
    roundNote: '봉오리가 많은 꽃으로 골라 올게요.',
    photos,
  };
  return { file: { label: '상세페이지 파일', name: `${name}.json`, text: JSON.stringify(value) } };
}

export const screens = [
  { id: 'login', group: '판매자', title: '로그인', path: '/login', auth: false },
  { id: 'home', group: '판매자', title: '홈', path: '/', firestore: true },
  { id: 'onboarding', group: '판매자', title: '사업자 프로필 수정', path: '/onboarding' },
  { id: 'orders', group: '판매자', title: '주문 목록', path: '/orders' },
  // 주문 목록 상태별(UI 교체 P4): 탭·하위 필터·날짜 직접 입력·검색·회차 필터·끝난 주문 더 보기·공동구매 모집.
  {
    id: 'orders-held',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 배송 보류만',
    path: '/orders',
    steps: [
      { clickSelector: 'button[aria-controls="orders-filter-panel"]' },
      { clickSelector: '#orders-filter-panel button:has-text("배송 보류")' },
    ],
  },
  {
    id: 'orders-waiting',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 준비 중만',
    path: '/orders',
    steps: [
      { clickSelector: 'button[aria-controls="orders-filter-panel"]' },
      { clickSelector: '#orders-filter-panel button:has-text("준비 중")' },
    ],
  },
  {
    id: 'orders-in-delivery',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 배송 중 탭(픽업 코드)',
    path: '/orders',
    steps: [{ clickSelector: '[aria-label="주문 상태"] button:has-text("배송 중")' }],
  },
  {
    id: 'orders-in-delivery-hub',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 배송 중 탭 · 거점 도착',
    path: '/orders',
    steps: [
      { clickSelector: '[aria-label="주문 상태"] button:has-text("배송 중")' },
      { clickSelector: 'button[aria-controls="orders-filter-panel"]' },
      { clickSelector: '#orders-filter-panel button:has-text("거점 도착")' },
    ],
  },
  {
    id: 'orders-done',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 끝난 주문 탭(더 보기)',
    path: '/orders',
    steps: [{ clickSelector: '[aria-label="주문 상태"] button:has-text("끝난 주문")' }],
  },
  {
    id: 'orders-done-loading',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 끝난 주문 탭 · 더 불러오는 중',
    path: '/orders',
    steps: [
      { clickSelector: '[aria-label="주문 상태"] button:has-text("끝난 주문")' },
      { click: '지난 주문 더 보기' },
    ],
  },
  {
    id: 'orders-cancelled',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 취소만',
    path: '/orders',
    steps: [
      { clickSelector: '[aria-label="주문 상태"] button:has-text("끝난 주문")' },
      { clickSelector: 'button[aria-controls="orders-filter-panel"]' },
      { clickSelector: '#orders-filter-panel button:has-text("취소")' },
    ],
  },
  {
    id: 'orders-date-custom',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 날짜 직접 입력',
    path: '/orders',
    steps: [
      { clickSelector: 'button[aria-controls="orders-filter-panel"]' },
      { click: '직접 입력' },
    ],
  },
  {
    id: 'orders-search-empty',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 검색 결과 없음',
    path: '/orders',
    steps: [{ fill: { label: '주문 검색', value: '없는손님' } }],
  },
  {
    id: 'orders-search-phone',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 전화번호 검색(찾지 못함)',
    path: '/orders',
    steps: [{ fill: { label: '주문 검색', value: '010-9999-0000' } }],
  },
  {
    id: 'orders-search-address',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 동·호수 검색',
    path: '/orders',
    steps: [{ fill: { label: '주문 검색', value: '101호' } }],
  },
  {
    id: 'orders-round-filter',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 회차 주문만',
    path: '/orders?round=round-open',
  },
  // 화면 전면 개편 R5 — 회차 단계마다 달라지는 첫 화면(오늘)과 주문 빈 목록·오류·불러오는 중.
  ...[
    ['scheduled', '주문 시작 전'],
    ['open', '주문받는 중'],
    ['auction', '마감 뒤 경매 전'],
    ['prepare', '경매 뒤 포장·준비'],
    ['ready', '기사 수거 대기'],
    ['delivering', '배송 중'],
    ['finished', '배송 끝남'],
    ['cancelling', '취소 처리 중·멈춤'],
    ['cancel-left', '취소가 멈춘 주문만 남음'],
    ['no-round', '회차 없음'],
    ['setup', '가게 준비 덜 됨'],
    ['order-error', '주문 조회 오류'],
  ].map(([stage, title]) => ({
    id: `today-${stage}`,
    group: '판매자 · 오늘',
    title: `오늘 · ${title}`,
    path: '/',
    scenario: `today-${stage}`,
    firestore: true,
    ...(stage === 'order-error' ? { expectedErrors: ['status of 500'] } : {}),
  })),
  {
    id: 'orders-cancelling',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 취소 처리 중·멈춤',
    path: '/orders',
    scenario: 'today-cancelling',
  },
  {
    id: 'orders-empty',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 주문 없음',
    path: '/orders',
    scenario: 'today-no-round',
  },
  {
    id: 'orders-error',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 조회 오류',
    path: '/orders',
    scenario: 'today-order-error',
    expectedErrors: ['status of 500'],
  },
  {
    id: 'orders-loading',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 불러오는 중',
    path: '/orders',
    scenario: 'orders-slow',
  },
  {
    id: 'orders-group',
    group: '판매자 · 주문 목록',
    title: '주문 목록 · 공동구매(예전 방식 가게)',
    path: '/orders',
    scenario: 'legacy-store',
    steps: [{ click: '공동구매' }],
  },
  {
    id: 'order-contact',
    group: '판매자',
    title: '주문 상세 · 손님 정보 있음',
    path: '/orders/order-with-contact',
  },
  {
    id: 'order-no-contact',
    group: '판매자',
    title: '주문 상세 · 손님 정보 없음',
    path: '/orders/order-no-contact',
  },
  {
    id: 'order-round',
    group: '판매자',
    title: '회차 주문 상세(여러 상품)',
    path: '/orders/order-round-multi',
  },
  { id: 'prep', group: '판매자', title: '준비', path: '/prep', firestore: true },
  { id: 'operations', group: '판매자', title: '운영 확인', path: '/operations' },
  { id: 'sale-rounds', group: '판매자', title: '회차 목록', path: '/sale-rounds' },
  {
    id: 'sale-round-open',
    group: '판매자',
    title: '회차 상세 · 진행 중',
    path: '/sale-rounds/round-open',
    firestore: true,
  },
  // 결제 완료 주문을 한꺼번에 준비 시작: 확인 창과 확인 뒤 보내는 요청(건마다 PATCH)을 남긴다.
  {
    id: 'modal-round-bulk-prepare',
    group: '판매자 · 모달',
    title: '포장 목록 · 모두 준비 시작 확인',
    path: '/packing/round-today',
    scenario: 'packing',
    steps: [{ clickSelector: 'button:has-text("모두 준비 시작")' }],
    viewport: true,
  },
  {
    id: 'round-bulk-prepare-submit',
    group: '판매자',
    title: '포장 목록 · 모두 준비 시작 실행',
    path: '/packing/round-today',
    scenario: 'packing',
    steps: [
      { clickSelector: 'button:has-text("모두 준비 시작")' },
      { clickSelector: '[role="dialog"] button:has-text("건 준비 시작")' },
    ],
  },
  {
    id: 'today-purchase-entry',
    group: '판매자 · 오늘',
    title: '오늘 · 산 꽃 적는 중',
    path: '/',
    scenario: 'packing',
    firestore: true,
    steps: [
      { clickSelector: 'button:has-text("산 꽃 적기")' },
      { clickSelector: 'button[aria-label="동양란 빅립 다 샀어요"]' },
      { clickSelector: 'button[aria-label="동양란 만천홍 하나 더하기"]' },
    ],
  },
  {
    id: 'shortage',
    group: '판매자 · 포장',
    title: '모자란 꽃',
    path: '/packing/round-today/shortage?product=product-1',
    scenario: 'packing',
  },
  ...[
    ['mixed', '취소 중·나간 주문 섞임'],
    ['prepared', '모두 준비 시작한 뒤'],
    ['empty', '주문 없음'],
    ['round-cancelled', '취소된 회차'],
    ['slow', '불러오는 중'],
    ['error', '조회 오류'],
  ].map(([state, title]) => ({
    id: `packing-${state}`,
    group: '판매자 · 포장',
    title: `포장 목록 · ${title}`,
    path: '/packing/round-today',
    scenario: `packing-${state}`,
    ...(state === 'error' ? { expectedErrors: ['status of 500'] } : {}),
  })),
  {
    id: 'sale-round-scheduled',
    group: '판매자',
    title: '회차 상세 · 예정',
    path: '/sale-rounds/round-scheduled',
    firestore: true,
  },
  {
    id: 'sale-round-closed',
    group: '판매자',
    title: '회차 상세 · 주문 마감',
    path: '/sale-rounds/round-closed',
    firestore: true,
  },
  {
    id: 'sale-round-labels',
    group: '판매자',
    title: '회차 라벨 인쇄',
    path: '/sale-rounds/round-closed/labels',
    scenario: 'round-labels',
  },
  {
    id: 'sale-round-draft',
    group: '판매자',
    title: '회차 상세 · 작성 중',
    path: '/sale-rounds/round-draft',
    firestore: true,
  },
  {
    id: 'sale-round-completed',
    group: '판매자',
    title: '회차 상세 · 배송 완료',
    path: '/sale-rounds/round-completed',
    firestore: true,
  },
  {
    id: 'sale-round-cancelled',
    group: '판매자',
    title: '회차 상세 · 취소',
    path: '/sale-rounds/round-cancelled',
    firestore: true,
  },
  {
    id: 'sale-round-cancel-stuck',
    group: '판매자',
    title: '회차 상세 · 취소 멈춤',
    path: '/sale-rounds/round-cancel-stuck',
    firestore: true,
  },
  {
    id: 'sale-round-new',
    group: '판매자',
    title: '새 회차',
    path: '/sale-rounds/new',
    firestore: true,
  },
  { id: 'products', group: '판매자', title: '상품 목록', path: '/products', firestore: true },
  { id: 'product-new', group: '판매자', title: '상품 등록', path: '/products/new' },
  { id: 'product-edit', group: '판매자', title: '상품 수정', path: '/products/product-1/edit' },
  // 상세페이지 파일 불러오기: 다 채운 뒤, 틀린 파일, 다른 꽃의 파일을 물을 때.
  {
    id: 'product-new-package',
    group: '판매자',
    title: '상품 등록 · 상세페이지 파일로 채움',
    path: '/products/new',
    steps: [pickPackage('빅립'), { see: '불러왔어요.' }],
  },
  {
    id: 'product-detail-package',
    group: '판매자',
    title: '상세페이지 채우기 · 상세페이지 파일로 채움',
    path: '/products/product-2/detail-page',
    steps: [pickPackage('동양란 만천홍'), { see: '불러왔어요.' }],
  },
  {
    id: 'product-detail-package-failed',
    group: '판매자',
    title: '상세페이지 채우기 · 읽을 수 없는 상세페이지 파일',
    path: '/products/product-2/detail-page',
    steps: [{ file: { label: '상세페이지 파일', name: '사진.json', text: '{}' } }],
  },
  {
    id: 'product-detail-package-other',
    group: '판매자 · 창',
    title: '상세페이지 채우기 · 다른 꽃의 상세페이지 파일',
    path: '/products/product-2/detail-page',
    steps: [pickPackage('빅립')],
    viewport: true,
  },
  // 상세페이지 채우기: 운영처럼 이름 없는 사진 1장뿐인 상품, 모두 채운 상품.
  {
    id: 'product-detail-page',
    group: '판매자',
    title: '상세페이지 채우기 · 이름 없는 사진 1장',
    path: '/products/product-2/detail-page',
  },
  {
    id: 'product-detail-page-full',
    group: '판매자',
    title: '상세페이지 채우기 · 모두 채움',
    path: '/products/product-2/detail-page',
    scenario: 'detail-page-full',
  },
  // 상품 등록 품종 선택 Select 열린 목록(카테고리 난, 묶음·자리표시), 하나 고른 뒤 다시 연 목록(체크·지우기 버튼).
  {
    id: 'product-new-variety-open',
    group: '판매자 · 목록',
    title: '상품 등록 · 품종 목록 열림',
    path: '/products/new',
    steps: [{ click: '난' }, { clickSelector: 'input[placeholder="품종 선택 (선택사항)"]' }],
    viewport: true,
  },
  {
    id: 'product-new-variety-picked-open',
    group: '판매자 · 목록',
    title: '상품 등록 · 품종 고른 뒤 목록 열림',
    path: '/products/new',
    steps: [
      { click: '난' },
      { clickSelector: 'input[placeholder="품종 선택 (선택사항)"]' },
      { clickSelector: '[role="option"]:has-text("만천홍")' },
      { clickSelector: 'input[placeholder="품종 선택 (선택사항)"]' },
    ],
    viewport: true,
  },
  {
    // 예전 방식(legacy) 가게에서만 공동구매 선택이 보인다(#696). 공동구매를 골라 설정 칸까지 연다.
    id: 'product-edit-group',
    group: '판매자',
    title: '상품 수정 · 공동구매(예전 방식 가게)',
    path: '/products/product-1/edit',
    scenario: 'legacy-store',
    steps: [{ click: '공동구매' }],
  },
  { id: 'settlements', group: '판매자', title: '정산', path: '/settlements' },
  {
    id: 'settlements-period',
    group: '판매자',
    title: '정산 · 기간별 조회',
    path: '/settlements',
    click: '기간별 조회',
  },
  {
    id: 'settlements-orders',
    group: '판매자',
    title: '정산 · 주문별 상세',
    path: '/settlements',
    click: '주문별 상세',
  },
  {
    id: 'settlements-period-list',
    group: '판매자',
    title: '정산 · 기간별 조회 결과',
    path: '/settlements',
    click: '기간별 조회',
    steps: [{ click: '조회' }],
  },
  {
    id: 'settlements-orders-load-more',
    group: '판매자',
    title: '정산 · 주문별 상세 더 보기 불러오는 중',
    path: '/settlements',
    click: '주문별 상세',
    steps: [{ click: '더 보기' }],
  },
  ...[
    ['empty', '내역 없음'],
    ['error', '조회 오류'],
    ['large', '큰 금액'],
  ].flatMap(([state, name]) =>
    [
      ['', '요약', undefined],
      ['-orders', '주문별 상세', '주문별 상세'],
    ].map(([suffix, tab, click]) => ({
      id: `settlements-${state}${suffix}`,
      group: '판매자 · 상태',
      title: `정산 · ${tab} · ${name}`,
      path: '/settlements',
      scenario: `settlements-${state}`,
      ...(click ? { click } : {}),
      ...(state === 'error' ? { expectedErrors: ['status of 500'] } : {}),
    })),
  ),
  ...[
    ['one-date', '입금할 수 있는 날 하나'],
    ['many-dates', '입금할 수 있는 날 여럿'],
    ['ready', '지금 입금할 수 있음'],
    ['waiting', '배송이 끝나지 않은 주문만'],
    ['old-api', '날짜를 모르는 이전 API'],
  ].map(([state, name]) => ({
    id: `settlements-${state}`,
    group: '판매자 · 상태',
    title: `정산 · 요약 · ${name}`,
    path: '/settlements',
    scenario: `settlements-${state}`,
  })),
  { id: 'more', group: '판매자', title: '더보기', path: '/more' },
  { id: 'settings', group: '판매자', title: '설정', path: '/settings' },
  {
    id: 'settings-delivery',
    group: '판매자',
    title: '설정 · 배송비',
    path: '/settings/delivery',
  },
  {
    id: 'settings-daily-caps',
    group: '판매자',
    title: '설정 · 배송 한도',
    path: '/settings/daily-caps',
  },
  { id: 'hubs', group: '판매자', title: '거점', path: '/hubs' },
  ...adminWorkScreens,
  { id: 'admin-orders', group: '어드민', title: '주문', path: '/admin/orders' },
  { id: 'admin-settlements', group: '어드민', title: '정산', path: '/admin/settlements' },
  { id: 'admin-users', group: '어드민', title: '소비자', path: '/admin/users' },
  { id: 'admin-invite', group: '어드민', title: '초대', path: '/admin/invite' },
  { id: 'admin-stores', group: '어드민', title: '판매자', path: '/admin/stores' },
  { id: 'admin-drivers', group: '어드민', title: '기사', path: '/admin/drivers' },
  { id: 'admin-banner', group: '어드민', title: '배너', path: '/admin/banner' },
  // 2026-10-30 UI 교체 P0.5: 촬영 목록에 없던 화면을 채운다(ui-stack-migration-plan.md P0.5-1).
  // 기능 플래그가 꺼진 후기·입점 문의·고객 반응·가게 소개는 지금 404라 넣지 않는다(기능을 켠 모양은 benchmarkScreens).
  { id: 'admin-audit', group: '어드민', title: '감사 기록', path: '/admin/audit' },
  {
    id: 'admin-varieties',
    group: '어드민',
    title: '품종 도감 · 품종 고름',
    path: '/admin/varieties',
    steps: [{ click: '만천홍' }],
  },
  {
    id: 'admin-varieties-package',
    group: '어드민',
    title: '품종 도감 · 상세페이지 파일로 채움',
    path: '/admin/varieties',
    steps: [pickPackage('만천홍')],
  },
  {
    id: 'admin-varieties-package-failed',
    group: '어드민',
    title: '품종 도감 · 읽을 수 없는 상세페이지 파일',
    path: '/admin/varieties',
    steps: [{ file: { label: '상세페이지 파일', name: '사진.json', text: '{}' } }],
  },
  ...adminStateScreens(),
  ...adminSubmitScreens(),
  { id: 'hub-detail', group: '판매자', title: '거점 상세', path: '/hubs/hub-0001' },
  { id: 'hub-edit', group: '판매자', title: '거점 수정', path: '/hubs/hub-0001/edit' },
  // 주문 ID(orderId) 없이 연 거점 픽업 주소 — 화면은 "주문 주소가 올바르지 않습니다" 안내다(#687 처음부터 그랬다).
  // 코드 입력 정상 화면은 hub-pickup-order가 찍는다. 이전 촬영과 이어 비교하도록 id는 그대로 둔다.
  {
    id: 'hub-pickup',
    group: '판매자',
    title: '거점 픽업 · 주문 없는 주소(안내)',
    path: '/hubs/hub-0001/pickup',
  },
  {
    id: 'hub-detail-inactive',
    group: '판매자',
    title: '거점 상세 · 비활성',
    path: '/hubs/hub-0002',
  },
  {
    id: 'hub-pickup-order',
    group: '판매자',
    title: '거점 픽업 · 코드 입력',
    path: '/hubs/hub-0001/pickup?orderId=order-hub-1',
  },
  { id: 'hub-new', group: '판매자', title: '거점 추가', path: '/hubs/new' },
  {
    id: 'settings-option-stocks',
    group: '판매자',
    title: '설정 · 옵션 재고',
    path: '/settings/option-stocks',
  },
  {
    id: 'settings-payout-account',
    group: '판매자',
    title: '설정 · 정산 계좌',
    path: '/settings/payout-account',
  },
  {
    id: 'invite-token',
    group: '판매자',
    title: '초대 수락',
    path: '/invite/visualInviteToken0001',
    auth: false,
  },
  {
    id: 'invite-token-invalid',
    group: '판매자',
    title: '초대 수락 · 잘못된 링크',
    path: '/invite/visual-invalid-token',
    auth: false,
  },
  { id: 'login-error', group: '판매자', title: '로그인 오류', path: '/login/error', auth: false },
  // 주문 상세 상태별(UI 교체 P4): 보류 운영·재배송비·자동 환불 실패 기록, 준비 중, 거점 도착(픽업 코드),
  // 준비 시작 폼(시각 고름·회차 주문).
  {
    id: 'order-held',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 배송 보류(보류 운영·운영 기록)',
    path: '/orders/order-round-held',
  },
  {
    id: 'order-round-delivered',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 도착 사진과 완료 시각',
    path: '/orders/order-round-delivered',
  },
  {
    id: 'order-cancel-progress',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 취소 처리 중',
    path: '/orders/order-cancel-progress',
  },
  {
    id: 'order-cancel-stopped',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 취소가 멈춤',
    path: '/orders/order-cancel-stopped',
  },
  {
    id: 'modal-redelivery-fee',
    group: '판매자 · 주문 상세',
    title: '재배송비 고치기 창(결제 전)',
    path: '/orders/order-round-held',
    steps: [{ press: '금액 고치기' }],
    viewport: true,
  },
  {
    id: 'order-preparing',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 준비 중',
    path: '/orders/order-round-preparing',
  },
  {
    id: 'order-hub-arrived',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 거점 도착(픽업 코드)',
    path: '/orders/order-hub-arrived',
  },
  {
    id: 'order-prepare-form',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 준비 시작(수거 시각 고름)',
    path: '/orders/order-with-contact',
    steps: [{ click: '준비 시작' }, { click: '오늘 오후 4시' }],
  },
  {
    id: 'order-round-prepare-form',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 회차 주문 준비 시작',
    path: '/orders/order-round-multi',
    steps: [{ click: '준비 시작' }],
  },
  // 주문 상세 동작 버튼 — 누른 뒤 화면과 가짜 API 요청 기록(mock-api.log)을 main과 비교한다.
  {
    id: 'order-prepare-submit',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 준비 시작 확인 누름',
    path: '/orders/order-with-contact',
    steps: [{ click: '준비 시작' }, { click: '오늘 오후 4시' }, { click: '준비 시작 확인' }],
  },
  {
    id: 'order-round-prepare-submit',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 회차 주문 준비 시작 확인 누름',
    path: '/orders/order-round-multi',
    steps: [{ click: '준비 시작' }, { click: '준비 시작 확인' }],
  },
  {
    id: 'order-ops-resend',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 문자 재발송 누름',
    path: '/orders/order-no-contact',
    steps: [{ click: '문자 재발송' }],
  },
  {
    id: 'order-ops-retry-refund',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 환불 재시도 누름',
    path: '/orders/order-round-held',
    // 조치 기록에도 '환불 재시도' 글자가 있어 버튼을 고른다.
    steps: [{ clickSelector: 'button:has-text("환불 재시도")' }],
  },
  // 주문 상세 끝난 주문(UI 교체 P4): 배송 중 안내, 배송 후 환불(가능·막힘), 취소 사유.
  {
    id: 'order-delivering',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 배송 중(취소·환불 안내)',
    path: '/orders/order-delivering',
  },
  {
    id: 'order-delivered',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 배송 완료(배송 후 환불)',
    path: '/orders/order-delivered',
  },
  {
    id: 'order-reviewed',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 구매 확정(직접 환불 막힘)',
    path: '/orders/order-delivered-old',
  },
  {
    id: 'order-cancelled',
    group: '판매자 · 주문 상세',
    title: '주문 상세 · 취소(취소 사유)',
    path: '/orders/order-cancelled',
  },
  {
    id: 'modal-order-cancel-short',
    group: '판매자 · 모달',
    title: '주문 상세 · 주문 취소(사유 5자 미만)',
    path: '/orders/order-with-contact',
    steps: [{ click: '주문 취소' }, { fill: '짧음' }],
    viewport: true,
  },
  {
    id: 'modal-order-cancel-held',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 보류 주문 취소·환불',
    path: '/orders/order-round-held',
    steps: [{ click: '주문 취소·환불' }],
    viewport: true,
  },
  {
    id: 'modal-order-post-delivery-refund',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 후 환불',
    path: '/orders/order-delivered',
    steps: [{ click: '배송 후 환불' }],
    viewport: true,
  },
  {
    id: 'modal-order-post-delivery-refund-filled',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 후 환불(사유·메모 입력)',
    path: '/orders/order-delivered',
    steps: [
      { click: '배송 후 환불' },
      { click: '꽃 상함' },
      { fill: { label: '메모 (고객에게는 보이지 않아요)', value: '꽃잎이 시들어 도착' } },
    ],
    viewport: true,
  },
  // 확인창 동작 버튼 — 누른 뒤 화면과 가짜 API 요청 기록(mock-api.log)을 main과 비교한다.
  {
    id: 'order-cancel-submit',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 주문 취소 확정 누름',
    path: '/orders/order-with-contact',
    steps: [{ click: '주문 취소' }, { fill: '손님이 취소를 요청함' }, { click: '취소 확정' }],
  },
  {
    id: 'order-post-delivery-refund-submit',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 배송 후 환불 확정 누름',
    path: '/orders/order-delivered',
    steps: [
      { click: '배송 후 환불' },
      { click: '꽃 상함' },
      { fill: { label: '메모 (고객에게는 보이지 않아요)', value: '꽃잎이 시들어 도착' } },
      { click: '전액 환불 확정' },
    ],
  },
  // 운영 확인(UI 교체 P4): 전체 탭(해결 경위), 해결로 닫기 창(빈 메모·입력), 해결로 닫기 누름(요청 비교).
  {
    id: 'operations-all',
    group: '판매자 · 운영 확인',
    title: '운영 확인 · 전체',
    path: '/operations',
    steps: [{ clickSelector: 'button:has-text("전체")' }],
  },
  {
    id: 'modal-operations-resolve',
    group: '판매자 · 모달',
    title: '운영 확인 · 해결로 닫기',
    path: '/operations',
    steps: [{ clickSelector: 'button:has-text("해결로 닫기")' }],
    viewport: true,
  },
  {
    id: 'modal-operations-resolve-filled',
    group: '판매자 · 모달',
    title: '운영 확인 · 해결로 닫기(메모 입력)',
    path: '/operations',
    steps: [
      { clickSelector: 'button:has-text("해결로 닫기")' },
      { fill: { label: '닫는 이유 메모', value: '고객과 통화해 배송 사진을 다시 확인했어요' } },
    ],
    viewport: true,
  },
  {
    id: 'operations-resolve-submit',
    group: '판매자 · 운영 확인 동작',
    title: '운영 확인 · 해결로 닫기 누름',
    path: '/operations',
    steps: [
      { clickSelector: 'button:has-text("해결로 닫기")' },
      { fill: { label: '닫는 이유 메모', value: '고객과 통화해 배송 사진을 다시 확인했어요' } },
      { clickSelector: '[role="dialog"] button:has-text("해결로 닫기")' },
    ],
  },
  // 모달이 열린 상태 — 같이 쓰는 기간의 CSS 우선순위 회귀는 열린 상태에서 드러난다(P2a 판정 범위).
  {
    id: 'modal-order-hold',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 보류',
    path: '/orders/order-round-preparing',
    steps: [{ click: '배송 보류' }],
    viewport: true,
  },
  // 배송 보류 창 입력(UI 교체 P4): 고객 책임인데 재배송비 없음(안내), 모두 입력, 보류 저장 누름(요청 비교).
  {
    id: 'modal-order-hold-customer',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 보류(고객 책임·재배송비 안내)',
    path: '/orders/order-round-preparing',
    steps: [{ click: '배송 보류' }, { click: '고객 연락 불가' }, { click: '고객 책임' }],
    viewport: true,
  },
  {
    id: 'modal-order-hold-filled',
    group: '판매자 · 모달',
    title: '주문 상세 · 배송 보류(모두 입력)',
    path: '/orders/order-round-preparing',
    steps: [
      { click: '배송 보류' },
      { click: '고객 연락 불가' },
      { click: '고객 책임' },
      { fill: { label: '보류 사유', value: '받는 분 연락이 닿지 않음' } },
      { fill: { label: '재배송비', value: '5000' } },
      { fill: { label: '다음 연락 예정', value: '2026-10-06T10:00' } },
      { fill: { label: '새 배송 예정', value: '2026-10-07T09:00' } },
    ],
    viewport: true,
  },
  {
    id: 'order-hold-submit',
    group: '판매자 · 주문 상세 동작',
    title: '주문 상세 · 배송 보류 저장 누름',
    path: '/orders/order-round-preparing',
    steps: [
      { click: '배송 보류' },
      { click: '고객 연락 불가' },
      { click: '고객 책임' },
      { fill: { label: '보류 사유', value: '받는 분 연락이 닿지 않음' } },
      { fill: { label: '재배송비', value: '5000' } },
      { fill: { label: '새 배송 예정', value: '2026-10-07T09:00' } },
      { click: '보류 저장' },
    ],
  },
  {
    id: 'modal-order-cancel',
    group: '판매자 · 모달',
    title: '주문 상세 · 주문 취소',
    path: '/orders/order-with-contact',
    steps: [{ click: '주문 취소' }],
    viewport: true,
  },
  // 어드민 주문 필터 — 가게 검색 Select(열림·거름·맞는 가게 없음), 상태 Select 열림, 고른 상태의 주문 없음.
  {
    id: 'admin-orders-store-open',
    group: '어드민 · 필터',
    title: '주문 · 가게 선택 열림',
    path: '/admin/orders',
    steps: [{ clickSelector: 'input[aria-label="가게 선택"]' }],
    viewport: true,
  },
  {
    id: 'admin-orders-store-search',
    group: '어드민 · 필터',
    title: '주문 · 가게 검색',
    path: '/admin/orders',
    steps: [
      { clickSelector: 'input[aria-label="가게 선택"]' },
      { fill: { label: '가게 선택', value: '농원' } },
    ],
    viewport: true,
  },
  {
    id: 'admin-orders-store-nothing',
    group: '어드민 · 필터',
    title: '주문 · 가게 검색 · 맞는 가게 없음',
    path: '/admin/orders',
    steps: [
      { clickSelector: 'input[aria-label="가게 선택"]' },
      { fill: { label: '가게 선택', value: '없는 가게' } },
    ],
    viewport: true,
  },
  // ② 방향(D7): 주문 상태는 표 위 탭 한 줄이다(상태 선택 Select를 없앴다).
  {
    id: 'admin-orders-tab-held',
    group: '어드민 · 필터',
    title: '주문 · 배송 보류 탭',
    path: '/admin/orders',
    steps: [{ clickSelector: '[aria-label="주문 상태"] button:has-text("배송 보류")' }],
  },
  {
    id: 'admin-orders-empty',
    group: '어드민 · 필터',
    title: '주문 · 고른 상태의 주문 없음',
    path: '/admin/orders',
    steps: [{ clickSelector: '[aria-label="주문 상태"] button:has-text("준비 중")' }],
  },
  {
    id: 'admin-orders-row-menu',
    group: '어드민 · 필터',
    title: '주문 · 행 ⋮ 메뉴 열림',
    path: '/admin/orders',
    steps: [{ clickSelector: 'button[aria-label="주문 R-ACCEPTED 동작 더 보기"]:visible' }],
    viewport: true,
  },
  // 어드민 기사 승인·정지 확인창(ConfirmModal, 정지는 사유 입력칸 포함).
  // 승인은 표 위 승인 대기 상자의 "승인…", 정지는 표 행 끝 ⋮ 메뉴(D7)에서 연다.
  {
    id: 'modal-driver-approve',
    group: '어드민 · 모달',
    title: '기사 · 승인 확인',
    path: '/admin/drivers',
    steps: [{ clickSelector: 'button[aria-label="기사 이대기 승인"]' }],
    viewport: true,
  },
  {
    id: 'modal-driver-suspend',
    group: '어드민 · 모달',
    title: '기사 · 정지 확인(사유)',
    path: '/admin/drivers',
    steps: [
      { clickSelector: 'button[aria-label="기사 박배송 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("정지")' },
    ],
    // 메뉴 항목은 창이 열리면 사라지므로 닫은 뒤 초점은 ⋮ 메뉴 버튼으로 돌아와야 한다(focus-trap returnFocus).
    returnFocus: 'button[aria-label="기사 박배송 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'admin-drivers-row-menu',
    group: '어드민 · 필터',
    title: '기사 · 행 ⋮ 메뉴 열림',
    path: '/admin/drivers',
    steps: [{ clickSelector: 'button[aria-label="기사 최정지 동작 더 보기"]:visible' }],
    viewport: true,
  },
  // 어드민 판매자·소비자. 표와 휴대폰 행이 같은 버튼을 함께 그려 보이는 것만 누른다.
  {
    id: 'admin-stores-all',
    group: '어드민',
    title: '판매자 · 전체(치운 판매자 포함)',
    path: '/admin/stores?status=all',
  },
  {
    id: 'admin-stores-no-match',
    group: '어드민',
    title: '판매자 · 검색 결과 없음',
    path: '/admin/stores?keyword=%EC%97%86%EB%8A%94%EA%B0%80%EA%B2%8C',
  },
  {
    // 검색어 입력 → 300ms 뒤 URL 반영(지연 호출, P6-b @mantine/hooks 걷어 내기).
    id: 'admin-stores-search',
    group: '어드민',
    title: '판매자 · 검색어 입력',
    path: '/admin/stores',
    steps: [{ fill: { label: '이 목록에서 찾기', value: '농원' } }],
  },
  {
    id: 'admin-stores-commission-edit',
    group: '어드민',
    title: '판매자 · 수수료율 입력',
    path: '/admin/stores',
    steps: [
      { clickSelector: 'button[aria-label="판매자 디어 오키드 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("수수료 바꾸기")' },
    ],
  },
  {
    // 상태 Select를 숫자 탭으로 바꿨으므로(D7) 열린 목록 대신 행 끝 ⋮ 메뉴를 찍는다.
    id: 'admin-stores-row-menu',
    group: '어드민 · 필터',
    title: '판매자 · 행 ⋮ 메뉴 열림',
    path: '/admin/stores',
    steps: [{ clickSelector: 'button[aria-label="판매자 디어 오키드 동작 더 보기"]:visible' }],
    viewport: true,
  },
  // 어드민 판매자 정리하기·복구 확인창(② D7). 행 끝 ⋮ 메뉴에서 열고, 닫으면 초점은 ⋮ 메뉴 버튼으로 돌아온다.
  {
    id: 'modal-store-archive',
    group: '어드민 · 모달',
    title: '판매자 · 정리하기 확인',
    path: '/admin/stores',
    steps: [
      { clickSelector: 'button[aria-label="판매자 디어 오키드 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("정리하기")' },
    ],
    returnFocus: 'button[aria-label="판매자 디어 오키드 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'modal-store-restore',
    group: '어드민 · 모달',
    title: '판매자 · 복구 확인',
    path: '/admin/stores?status=all',
    steps: [
      { clickSelector: 'button[aria-label="판매자 정리된 가게 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("복구하기")' },
    ],
    returnFocus: 'button[aria-label="판매자 정리된 가게 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'modal-user-suspend',
    group: '어드민 · 모달',
    title: '소비자 · 정지 확인(사유)',
    path: '/admin/users',
    steps: [
      { clickSelector: 'button[aria-label="고객 김그린 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("정지")' },
    ],
    returnFocus: 'button[aria-label="고객 김그린 동작 더 보기"]:visible',
    viewport: true,
  },
  // 어드민 초대. 표와 휴대폰 행이 같은 버튼을 함께 그려 보이는 것만 누른다. 취소는 유효 행의 ⋮ 메뉴에 있다.
  // 링크 복사는 헤드리스에서도 성공해 그 행 버튼이 '복사됨!'이 된다(직접 복사 창은 열리지 않는다).
  {
    id: 'modal-invite-revoke',
    group: '어드민 · 모달',
    title: '초대 · 취소 확인',
    path: '/admin/invite',
    steps: [
      { clickSelector: 'button[aria-label="초대 VALID001 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("초대 취소")' },
    ],
    returnFocus: 'button[aria-label="초대 VALID001 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'admin-invite-copied',
    group: '어드민',
    title: '초대 · 링크 복사됨',
    path: '/admin/invite',
    steps: [{ clickSelector: 'button:has-text("링크 복사"):visible' }],
    viewport: true,
  },
  // 어드민 정산 — 가게 검색 Select(열림·맞는 가게 없음·고른 뒤 지우기 버튼), 더 보기 불러오는 중.
  {
    id: 'admin-settlements-store-open',
    group: '어드민 · 필터',
    title: '정산 · 가게 선택 열림',
    path: '/admin/settlements',
    steps: [{ clickSelector: 'input[aria-label="가게"]' }],
    viewport: true,
  },
  {
    id: 'admin-settlements-store-nothing',
    group: '어드민 · 필터',
    title: '정산 · 가게 검색 · 맞는 가게 없음',
    path: '/admin/settlements',
    steps: [
      { clickSelector: 'input[aria-label="가게"]' },
      { fill: { label: '가게', value: '없는 가게' } },
    ],
    viewport: true,
  },
  {
    id: 'admin-settlements-store-picked',
    group: '어드민 · 필터',
    title: '정산 · 가게 고름(지우기 버튼)',
    path: '/admin/settlements',
    steps: [
      { clickSelector: 'input[aria-label="가게"]' },
      { clickSelector: '[role="option"]:has-text("새싹 농원")' },
    ],
  },
  {
    id: 'admin-settlements-load-more',
    group: '어드민 · 필터',
    title: '정산 · 더 보기 불러오는 중',
    path: '/admin/settlements',
    steps: [{ click: '더 보기' }],
  },
  // 어드민 정산 지급 완료 기록 확인창(② D7). 이체 확인 체크가 처음 초점이고, 체크하기 전에는 확정이 꺼져 있다.
  {
    id: 'modal-admin-pay',
    group: '어드민 · 모달',
    title: '정산 · 지급 완료 기록 확인',
    path: '/admin/settlements',
    steps: [
      {
        clickSelector: 'button[aria-label="주문 order-settle-0001-abcdef 지급 완료 기록"]:visible',
      },
    ],
    viewport: true,
  },
  {
    id: 'modal-admin-pay-checked',
    group: '어드민 · 모달',
    title: '정산 · 지급 완료 기록(이체 확인 체크)',
    path: '/admin/settlements',
    steps: [
      {
        clickSelector: 'button[aria-label="주문 order-settle-0001-abcdef 지급 완료 기록"]:visible',
      },
      { clickSelector: '[role="dialog"] input[type="checkbox"]' },
    ],
    viewport: true,
  },
  // 어드민 주문 환불 확인창. 강제환불은 사유 입력칸, 배송 후 환불은 메모 입력칸이 첫 초점(data-autofocus)이다.
  {
    id: 'modal-admin-refund',
    group: '어드민 · 모달',
    title: '주문 · 강제환불 확인',
    path: '/admin/orders',
    // 휴대폰 행과 PC 표가 같은 버튼을 함께 그리고 하나만 보이므로 보이는 버튼을 누른다(배송 보류 행의 "환불").
    steps: [{ clickSelector: 'button[aria-label="주문 R-HELD 환불"]:visible' }],
    viewport: true,
  },
  {
    id: 'modal-admin-post-delivery-refund',
    group: '어드민 · 모달',
    title: '주문 · 배송 후 환불 확인',
    path: '/admin/orders',
    steps: [
      { clickSelector: 'button[aria-label="주문 R-DELIVERED-NOTE 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("배송 후 환불")' },
    ],
    // 메뉴 항목은 창이 열리면 사라지므로 닫은 뒤 초점은 ⋮ 메뉴 버튼으로 돌아와야 한다(focus-trap returnFocus).
    returnFocus: 'button[aria-label="주문 R-DELIVERED-NOTE 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'modal-admin-post-delivery-refund-filled',
    group: '어드민 · 모달',
    title: '주문 · 배송 후 환불(사유·메모 입력)',
    path: '/admin/orders',
    steps: [
      { clickSelector: 'button[aria-label="주문 R-DELIVERED-NOTE 동작 더 보기"]:visible' },
      { clickSelector: '[role="menuitem"]:has-text("배송 후 환불")' },
      { click: '꽃 상함' },
      { fill: { label: '메모 (고객에게는 보이지 않음, 필수)', value: '꽃잎이 상해 도착' } },
    ],
    returnFocus: 'button[aria-label="주문 R-DELIVERED-NOTE 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'modal-round-copy',
    group: '판매자 · 모달',
    title: '회차 목록 · 이전 회차 복사',
    path: '/sale-rounds',
    steps: [
      { clickSelector: '[data-testid="sale-round-round-open"] button:has-text("이전 회차 복사")' },
    ],
    viewport: true,
  },
  {
    id: 'modal-round-cancel',
    group: '판매자 · 모달',
    title: '회차 상세 · 회차 취소',
    path: '/sale-rounds/round-scheduled',
    firestore: true,
    steps: [{ click: '회차 취소' }],
    viewport: true,
  },
  // 공용 ConfirmModal의 dark 확인 버튼(Mantine filled dark). 회차 상세 "주문 마감" 확인창.
  {
    id: 'modal-round-close',
    group: '판매자 · 모달',
    title: '회차 상세 · 주문 마감 확인',
    path: '/sale-rounds/round-open',
    firestore: true,
    steps: [{ clickSelector: 'button:has-text("주문 마감"):visible' }],
    viewport: true,
  },
  // UI 교체 P4 앱 틀: 공용 LoadingState·EmptyState·LoadMoreFooter(더 보기·불러오는 중).
  {
    id: 'sale-rounds-loading',
    group: '판매자 · 상태',
    title: '회차 목록 · 불러오는 중',
    path: '/sale-rounds',
    scenario: 'rounds-slow',
  },
  {
    id: 'sale-rounds-empty',
    group: '판매자 · 상태',
    title: '회차 목록 · 없음',
    path: '/sale-rounds',
    scenario: 'rounds-empty',
  },
  {
    id: 'sale-rounds-error',
    group: '판매자 · 상태',
    title: '회차 목록 · 조회 오류',
    path: '/sale-rounds',
    scenario: 'rounds-error',
    expectedErrors: ['status of 500'],
  },
  {
    id: 'sale-rounds-long',
    group: '판매자 · 상태',
    title: '회차 목록 · 긴 이름과 큰 수',
    path: '/sale-rounds',
    scenario: 'round-long',
  },
  {
    id: 'sale-round-long',
    group: '판매자 · 상태',
    title: '회차 상세 · 긴 이름과 큰 수',
    path: '/sale-rounds/round-long',
    firestore: true,
    scenario: 'round-long',
  },
  // 회차 상세의 "지금 할 일"은 단계마다 다르다. 오늘 화면과 같은 회차(round-today)로 찍는다.
  ...[
    ['prepare', '준비할 주문 있음'],
    ['ready', '준비 끝'],
    ['delivering', '배송 중'],
    ['finished', '회차 완료할 차례'],
  ].map(([stage, name]) => ({
    id: `sale-round-stage-${stage}`,
    group: '판매자 · 상태',
    title: `회차 상세 · ${name}`,
    path: '/sale-rounds/round-today',
    firestore: true,
    scenario: `today-${stage}`,
  })),
  {
    id: 'operations-empty',
    group: '판매자 · 상태',
    title: '운영 확인 · 없음',
    path: '/operations',
    scenario: 'operations-empty',
  },
  {
    id: 'operations-error',
    group: '판매자 · 상태',
    title: '운영 확인 · 조회 오류',
    path: '/operations',
    scenario: 'operations-error',
    expectedErrors: ['status of 500'],
  },
  // UI 교체 P4 알림 전환: 오른쪽 위 알림(제목 없는 주색, 제목 있는 노랑). 재고 저장은 가짜 API가 쓰기에 200 {}을
  // 돌려줘 성공 알림이 뜬다. 기사 승인은 200 {} + 다시 조회 성공이면 설계상 알림이 없으므로(admin/drivers/_client.tsx
  // runPending의 confirmed·reconciled), 승인 요청에 503을 돌려줘 "결과를 확인할 수 없습니다" 노랑 알림(unknown)을 띄운다.
  {
    id: 'toast-option-stock-saved',
    group: '알림',
    title: '옵션 재고 · 저장 알림',
    path: '/settings/option-stocks',
    steps: [{ fill: { label: '새로 출력한 개수', value: '5' } }, { click: '더하기' }],
    viewport: true,
  },
  {
    id: 'toast-driver-approve',
    group: '알림',
    title: '기사 · 승인 결과 알림',
    path: '/admin/drivers',
    scenario: 'driver-approve-unknown',
    steps: [
      { clickSelector: 'button[aria-label="기사 이대기 승인"]' },
      { clickSelector: '[role=dialog] button:has-text("승인")' },
    ],
    viewport: true,
    expectedErrors: ['status of 503 \\(Service Unavailable\\).*/admin/drivers/[^/]+/approve\\)$'],
  },
  {
    id: 'admin-drivers-load-more',
    group: '어드민 · 필터',
    title: '기사 · 더 보기 불러오는 중',
    path: '/admin/drivers',
    steps: [{ click: '더 보기' }],
  },
  // 불러오는 중 버튼(UI 교체 P6): 화면을 연 뒤 상황을 바꿔 다음 요청을 오래 걸리게 하고 버튼을 누른 채 찍는다.
  {
    id: 'settings-option-stocks-add-loading',
    group: '판매자 · 불러오는 중 버튼',
    title: '설정 · 옵션 재고 · 더하기 누름',
    path: '/settings/option-stocks',
    steps: [
      { fill: { label: '새로 출력한 개수', value: '5' } },
      { scenario: 'slow-writes' },
      { click: '더하기' },
    ],
  },
  {
    id: 'settings-option-stocks-remaining-loading',
    group: '판매자 · 불러오는 중 버튼',
    title: '설정 · 옵션 재고 · 맞추기 누름',
    path: '/settings/option-stocks',
    steps: [
      { fill: { label: '실제 남은 개수', value: '3' } },
      { scenario: 'slow-writes' },
      { click: '맞추기' },
    ],
  },
  {
    id: 'order-ops-retry-refund-loading',
    group: '판매자 · 불러오는 중 버튼',
    title: '주문 상세 · 환불 재시도 처리 중',
    path: '/orders/order-round-held',
    steps: [{ scenario: 'slow-writes' }, { clickSelector: 'button:has-text("환불 재시도")' }],
  },
  {
    id: 'order-ops-reload-loading',
    group: '판매자 · 불러오는 중 버튼',
    title: '주문 상세 · 운영 기록 새로고침 중',
    path: '/orders/order-round-held',
    // 이 화면에는 "새로고침" 버튼이 둘(주문 머리·운영 기록 칸)이라 글자로 누르면 머리 쪽이 눌린다. 운영 기록 칸 버튼을 고른다.
    steps: [
      { scenario: 'slow-operation-issues' },
      {
        clickSelector: 'div:has(> p:text-is("연락·환불·분쟁 기록")) + button:has-text("새로고침")',
      },
    ],
  },
  {
    id: 'operations-reload-loading',
    group: '판매자 · 불러오는 중 버튼',
    title: '운영 확인 · 다시 조회 중',
    path: '/operations',
    steps: [
      { scenario: 'slow-operation-issues' },
      { clickSelector: 'button[aria-label="운영 기록 다시 조회"]' },
    ],
  },
  {
    id: 'operations-resolve-loading',
    // 처리 중에는 Esc·바깥 누름으로 닫지 않는다(앱 onOpenChange가 막는다, Mantine closeOnEscape={!처리 중}과 같다).
    closeBlocked: '처리 중 닫기 막음',
    group: '판매자 · 불러오는 중 버튼',
    title: '운영 확인 · 해결로 닫기 처리 중',
    path: '/operations',
    steps: [
      { clickSelector: 'button:has-text("해결로 닫기")' },
      { fill: { label: '닫는 이유 메모', value: '고객과 통화해 배송 사진을 다시 확인했어요' } },
      { scenario: 'slow-writes' },
      { clickSelector: '[role="dialog"] button:has-text("해결로 닫기")' },
    ],
    viewport: true,
  },
  {
    id: 'modal-round-copy-loading',
    // 처리 중에는 Esc·바깥 누름으로 닫지 않는다(앱 onOpenChange가 막는다, Mantine closeOnEscape={!처리 중}과 같다).
    closeBlocked: '처리 중 닫기 막음',
    group: '판매자 · 불러오는 중 버튼',
    title: '회차 목록 · 이전 회차 복사 처리 중',
    path: '/sale-rounds',
    steps: [
      { clickSelector: '[data-testid="sale-round-round-open"] button:has-text("이전 회차 복사")' },
      { scenario: 'slow-writes' },
      { click: '회차 복사' },
    ],
    viewport: true,
  },
  {
    id: 'sale-round-draft-saving',
    group: '판매자 · 불러오는 중 버튼',
    title: '회차 상세 · 작성 중 · 저장 처리 중',
    path: '/sale-rounds/round-draft',
    firestore: true,
    steps: [{ scenario: 'slow-writes' }, { click: '회차 저장' }],
    viewport: true,
  },
];

// ── 오늘 화면의 회차 단계(화면 전면 개편 R5) ──
// 회차 하나를 기준 시각에 맞춰 단계마다 다르게 둔다. 상품별 4·5·2개, 배송지 6곳으로 주문과 회차 집계가 맞는다.
const STAGE_ORDERS = [
  ['김그린', '경기도 이천시 중리천로 115', [['빅립', 30000, 2]]],
  ['박화분', '경기도 이천시 증포동 새봄마을 3단지', [['만천홍', 25000, 3]]],
  ['이난초', '경기도 이천시 부발읍 경충대로 2091', [['v3', 45000, 1]]],
  [
    '최하늘',
    '경기도 이천시 마장면 서이천로 77',
    [
      ['빅립', 30000, 1],
      ['만천홍', 25000, 1],
    ],
  ],
  [
    '정마루',
    '경기도 이천시 창전동 402',
    [
      ['빅립', 30000, 1],
      ['v3', 45000, 1],
    ],
  ],
  ['한새벽', '경기도 이천시 갈산동 12', [['만천홍', 25000, 1]]],
];
const FINAL_STATUSES = ['DELIVERED', 'CANCELLED', 'REVIEWED', 'PICKED_UP'];
const STAGE_HOLD = {
  heldAt: hoursFromNow(-1),
  reasonCode: 'CUSTOMER_UNREACHABLE',
  reasonMessage: '받는 분 연락이 닿지 않아요',
  customerResponsible: false,
  redeliveryFee: 0,
  nextContactAt: null,
  nextDeliveryAt: null,
  resolvedAt: null,
};
/** progress: 주문 순서대로 끝나지 않은 취소(cancellationProgress). 없으면 취소가 없는 주문이다. */
function stageRoutes(round, statuses, progress = []) {
  const orders = statuses.map((status, i) => {
    const [buyerName, address, items] = STAGE_ORDERS[i];
    return roundOrder(`order-stage-${i + 1}`, `20261001-00010${i + 1}`, status, items, {
      roundId: round.id,
      buyerName,
      deliveryAddress: { address, addressDetail: '', zipCode: '17379' },
      requestedDeliveryDate: round.schedule.deliveryEndAt.slice(0, 10),
      ...(status === 'DELIVERY_HELD' ? { deliveryHold: STAGE_HOLD } : {}),
      ...(progress[i] ? { cancellationProgress: progress[i] } : {}),
    });
  });
  const detail = round && {
    ...round,
    items: roundItems({ ...round, status: orders.length > 0 ? 'OPEN' : 'DRAFT' }).map((item) => ({
      ...item,
      reservedQuantity: 0,
    })),
  };
  return [
    ['GET', /^\/stores\/[^/]+\/sale-rounds$/, () => ({ body: { items: round ? [round] : [] } })],
    [
      'GET',
      /^\/stores\/[^/]+\/sale-rounds\/([^/]+)$/,
      ({ params: [id] }) =>
        detail?.id === id ? { body: detail } : { status: 404, body: { message: '회차 없음' } },
    ],
    [
      'GET',
      /^\/stores\/[^/]+\/orders$/,
      ({ url }) => {
        const final = orders.filter((order) => FINAL_STATUSES.includes(order.status));
        if (url.searchParams.get('scope') === 'archive')
          return { body: { orders: final, hasMore: false, nextCursor: null } };
        const all = url.searchParams.has('roundId');
        return { body: all ? orders : orders.filter((order) => !final.includes(order)) };
      },
    ],
    ['GET', /^\/stores\/[^/]+\/orders\/packing-list$/, () => ({ body: packingRows(orders) })],
    [
      'GET',
      /^\/stores\/[^/]+\/orders\/(order-stage-[^/]+)$/,
      ({ params: [id] }) => ({ body: orders.find((order) => order.id === id) }),
    ],
    ['GET', /^\/stores\/[^/]+\/operation-issues$/, () => ({ body: { items: [] } })],
  ];
}
/** 주문 시작·마감·경매·배송 시작·배송 끝까지 남은 시간(시간 단위)으로 회차 하나를 만든다. */
function stageRound(status, [openAt, closeAt, auctionAt, startAt, endAt], ordered, held = 0) {
  const day = new Date(Date.parse(hoursFromNow(endAt)) + 9 * 3600_000);
  return saleRound(
    'round-today',
    `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일 배송 회차`,
    status,
    {
      orderOpenAt: hoursFromNow(openAt),
      orderCloseAt: hoursFromNow(closeAt),
      auctionAt: hoursFromNow(auctionAt),
      deliveryStartAt: hoursFromNow(startAt),
      deliveryEndAt: hoursFromNow(endAt),
    },
    ordered
      ? { orderedDeliveryAddresses: 6, orderedItemQuantity: 11, heldOrderCount: held }
      : { heldOrderCount: held },
  );
}
const ALL_ACCEPTED = Array(6).fill('ACCEPTED');

// ── 산 꽃 적기·모자란 꽃·포장 목록(편의 C2) ── 주문 15건, 품목 3개. 이름·주소·전화는 지어낸 값이다.
const PACKING_TAGS = [
  { main: '생신 축하드려요', sub: '사랑하는 딸 지은, 사위 민호' },
  { main: '사랑해요', sub: '' },
];
const PACKING_ORDERS = [
  [
    '김그린',
    '101동 1203호',
    [['빅립', 30000, 1]],
    { requestNote: '공동현관 비밀번호는 문자로 드릴게요.' },
  ],
  // 문구 택: 택이 없는 화분 뒤에 택이 있는 화분이 둘이다(화분 2/3, 3/3).
  [
    '박화분',
    '102동 504호',
    [
      ['빅립', 30000, 1],
      ['만천홍', 30000, 2],
    ],
    { tagTexts: PACKING_TAGS },
  ],
  ['이난초', '103동 201호', [['v3', 45000, 1]], { packageLabel: '祝 개업 이난초' }],
  [
    '최하늘',
    '2층',
    [
      ['빅립', 30000, 1],
      ['만천홍', 25000, 1],
    ],
  ],
  [
    '정마루',
    '105동 1102호',
    [['빅립', 30000, 2]],
    { requestNote: '문 앞에 놓고 벨은 누르지 말아 주세요. 아기가 자고 있어요.' },
  ],
  ['한새벽', '', [['만천홍', 25000, 1]]],
  [
    '오시내',
    '201동 302호',
    [['v3', 45000, 1]],
    {
      gift: {
        recipientName: '박엄마',
        recipientPhone: null,
        senderName: '오시내',
        cardMessage: null,
      },
      packageLabel: '오시내',
    },
  ],
  ['유나무', '202동 1501호', [['빅립', 30000, 1]]],
  [
    '강바다',
    '203동 806호',
    [
      ['만천홍', 25000, 1],
      ['v3', 45000, 1],
    ],
  ],
  ['문가온', '1층 상가', [['빅립', 30000, 1]], { packageLabel: '(주)그린로지스 대표이사 문가온' }],
  ['서이슬', '301동 407호', [['만천홍', 25000, 1]]],
  ['윤다온', '302동 1004호', [['v3', 45000, 1]]],
  [
    '임보라',
    '303동 202호',
    [
      ['빅립', 30000, 1],
      ['v3', 45000, 1],
    ],
    { requestNote: '경비실에 맡겨 주세요.' },
  ],
  ['조아라', '304동 901호', [['만천홍', 25000, 1]]],
  [
    '홍시우',
    '305동 1303호',
    [
      ['빅립', 30000, 1],
      ['만천홍', 25000, 1],
    ],
  ],
];
const PACKING_OPTIONS = [
  {
    groupId: 'g1',
    groupName: '화분',
    choiceId: 'c2',
    choiceLabel: '백자 도자기 화분',
    priceDelta: 0,
  },
];
const TAG_OPTIONS = [
  {
    groupId: 'g3',
    groupName: '문구 택',
    choiceId: 'c7',
    choiceLabel: '문구 택',
    priceDelta: 5000,
  },
];
/** 회차 하나와 그 주문. change(주문, 순서)로 상태를 바꾸고, null을 주면 취소가 끝난 주문이다(회차 수량에서도 빠진다). */
function packingRoutes(change = () => ({}), roundChange = {}) {
  const round = { ...stageRound('CLOSED', [-97, -11, -1, 13, 22], true), ...roundChange };
  const orders = PACKING_ORDERS.flatMap(([buyerName, addressDetail, items, { tagTexts, ...extra } = {}], i) => {
    const no = String(i + 1).padStart(2, '0');
    const base = roundOrder(`order-pack-${no}`, `20261001-0002${no}`, 'ACCEPTED', items, {
      roundId: round.id,
      buyerName,
      deliveryAddress: { address: '경기도 이천시 중리천로 115', addressDetail, zipCode: '17379' },
      requestedDeliveryDate: round.schedule.deliveryEndAt.slice(0, 10),
      createdAt: hoursFromNow(-90 + i * 5),
      ...extra,
    });
    if (i % 5 === 0) base.orderItems[0].selectedOptions = PACKING_OPTIONS;
    if (tagTexts) Object.assign(base.orderItems.at(-1), { selectedOptions: TAG_OPTIONS, tagTexts });
    const patch = change(base, i);
    return patch === null ? [] : [{ ...base, ...patch }];
  });
  const quantity = (productId) =>
    orders
      .flatMap((order) => order.orderItems)
      .reduce((sum, item) => (item.productId === productId ? sum + item.quantity : sum), 0);
  const items = roundItems({ ...round, status: 'OPEN' }).map((item) => ({
    ...item,
    reservedQuantity: 0,
    orderedQuantity: quantity(item.productId),
  }));
  round.counters = {
    ...round.counters,
    orderedDeliveryAddresses: orders.length,
    orderedItemQuantity: items.reduce((sum, item) => sum + item.orderedQuantity, 0),
  };
  return [
    ['GET', /^\/stores\/[^/]+\/sale-rounds$/, () => ({ body: { items: [round] } })],
    ['GET', /^\/stores\/[^/]+\/sale-rounds\/round-today$/, () => ({ body: { ...round, items } })],
    ['GET', /^\/stores\/[^/]+\/orders$/, () => ({ body: orders })],
    ['GET', /^\/stores\/[^/]+\/orders\/packing-list$/, () => ({ body: packingRows(orders) })],
    [
      'GET',
      /^\/stores\/[^/]+\/orders\/(order-pack-[^/]+)$/,
      ({ params: [id] }) => ({ body: orders.find((order) => order.id === id) }),
    ],
    ['GET', /^\/stores\/[^/]+\/operation-issues$/, () => ({ body: { items: [] } })],
  ];
}

const EMPTY_SETTLEMENTS_SUMMARY = {
  count: 0,
  payable: { count: 0, netAmount: 0 },
  held: { count: 0, netAmount: 0 },
  paid: { count: 0, netAmount: 0 },
  platformFee: 0,
  recovery: { count: 0, amount: 0 },
  truncated: false,
};

const serverError = (message) => () => ({ status: 500, body: { message } });
/** 정산 상황: 내역과 하루 합계를 함께 바꾼다(합계는 내역에서 계산한다). */
function settlementRoutes(settlements) {
  const sum = (key) => settlements.reduce((total, item) => total + item[key], 0);
  const count = (status) => settlements.filter((item) => item.status === status).length;
  return [
    [
      'GET',
      /^\/stores\/[^/]+\/settlements\/summary$/,
      ({ url }) => ({
        body: {
          date: url.searchParams.get('date') ?? '2026-09-28',
          count: settlements.length,
          totalAmount: sum('totalAmount'),
          totalPlatformFee: sum('platformFee'),
          totalNetAmount: sum('netAmount'),
          byStatus: {
            pending: count('pending'),
            confirmed: count('confirmed'),
            paid: count('paid'),
            cancelled: count('cancelled'),
          },
        },
      }),
    ],
    [
      'GET',
      /^\/stores\/[^/]+\/settlements$/,
      ({ url }) => ({ body: { settlements: byStatus(settlements, url), hasMore: false } }),
    ],
  ];
}
const LARGE_SETTLEMENTS = SELLER_SETTLEMENTS.slice(0, 3).map((item, i) => ({
  ...item,
  totalAmount: 1_284_500_000 - i * 98_765_000,
  platformFee: 128_450_000 - i * 9_876_500,
  netAmount: 1_156_050_000 - i * 88_888_500,
}));
// 입금할 수 있는 날(Q77)의 상황. 이번 회차(round-closed)의 정산 줄만 바꾼다.
const payoutSettlements = (rows) =>
  rows.map((row, i) =>
    withPayout({
      ...SELLER_SETTLEMENTS[1],
      id: `settle-payout-${i}`,
      orderId: `order-payout-${i}`,
      ...row,
    }),
  );
const SCHEDULED_ONE = [
  { status: 'pending', payableDate: kstDay(5) },
  {
    status: 'pending',
    totalAmount: 46_000,
    platformFee: 4_600,
    netAmount: 41_400,
    payableDate: kstDay(5),
  },
];
const LONG_ROUND = {
  ...stageRound('OPEN', [-49, 13, 20, 37, 46], true, 128),
  id: 'round-long',
  name: '크리스마스·연말 선물용 대형 호접란과 동양란 특별 배송 회차(이천·여주·광주 전 지역)',
  limits: { maxDeliveryAddresses: 1500, maxItemQuantity: 3000 },
  counters: {
    reservedDeliveryAddresses: 120,
    reservedItemQuantity: 240,
    orderedDeliveryAddresses: 1280,
    orderedItemQuantity: 2560,
    heldOrderCount: 128,
  },
};

/** 화면별 상황(shots.mjs가 화면을 열 때 /__scenario로 고른다). 그 경로를 기본 경로 앞에 끼운다. */
export const scenarioRoutes = {
  // 회차 라벨 인쇄. 다른 화면이 쓰는 회차 주문은 그대로 두고 포장 목록만 바꾼다.
  'round-labels': [
    ['GET', /^\/stores\/[^/]+\/orders\/packing-list$/, () => ({ body: ROUND_PACKING_ROWS })],
  ],
  ...adminWork.scenarioRoutes(user),
  'today-scheduled': stageRoutes(stageRound('SCHEDULED', [23, 109, 116, 133, 142], false), []),
  'today-open': stageRoutes(stageRound('OPEN', [-49, 13, 20, 37, 46], true), ALL_ACCEPTED),
  'today-auction': stageRoutes(stageRound('CLOSED', [-97, -11, 20, 37, 46], true), ALL_ACCEPTED),
  'today-prepare': stageRoutes(stageRound('CLOSED', [-97, -11, -4, 13, 22], true), [
    ...Array(3).fill('ACCEPTED'),
    ...Array(3).fill('PREPARING'),
  ]),
  'today-ready': stageRoutes(
    stageRound('CLOSED', [-97, -11, -4, 13, 22], true),
    Array(6).fill('PREPARING'),
  ),
  'today-delivering': stageRoutes(stageRound('CLOSED', [-120, -35, -28, -11, 1], true, 1), [
    'PREPARING',
    'DELIVERING',
    'DELIVERING',
    'DELIVERING',
    'DELIVERY_HELD',
    'DELIVERED',
  ]),
  'today-finished': stageRoutes(
    stageRound('CLOSED', [-120, -35, -28, -11, -2], true),
    Array(6).fill('DELIVERED'),
  ),
  // 결제 완료 주문 셋 중 하나는 취소가 멈췄고 하나는 처리 중이다.
  'today-cancelling': stageRoutes(
    stageRound('CLOSED', [-97, -11, -4, 13, 22], true),
    [...Array(3).fill('ACCEPTED'), ...Array(3).fill('PREPARING')],
    ['stopped', 'in_progress'],
  ),
  // 배송은 모두 끝났고 취소가 멈춘 주문 하나 때문에 회차를 끝낼 수 없다.
  'today-cancel-left': stageRoutes(
    stageRound('CLOSED', [-120, -35, -28, -11, -2], true),
    ['PREPARING', ...Array(5).fill('DELIVERED')],
    ['stopped'],
  ),
  packing: packingRoutes(),
  // 가장 늦은 주문의 취소·환불이 끝난 뒤.
  'packing-one-cancelled': packingRoutes((_, i) => (i === 14 ? null : {})),
  'packing-prepared': packingRoutes(() => ({ status: 'PREPARING' })),
  // 배송 전 취소 중 1건, 이미 나간 주문 3건(그중 하나는 배송 후 환불 중), 나머지는 포장할 주문.
  'packing-mixed': packingRoutes(
    (_, i) =>
      ({
        1: { cancelling: true },
        2: { status: 'DELIVERING' },
        3: { status: 'DELIVERED', cancelling: true },
        4: { status: 'DELIVERY_HELD', deliveryHold: STAGE_HOLD },
        5: { status: 'PREPARING' },
      })[i] ?? {},
  ),
  'packing-empty': packingRoutes(() => null),
  'packing-round-cancelled': packingRoutes(() => null, { status: 'CANCELLED' }),
  'packing-slow': [
    ['GET', /^\/stores\/[^/]+\/orders\/packing-list$/, () => ({ body: [], delay: 8000 })],
    ...packingRoutes(),
  ],
  'packing-error': [
    ['GET', /^\/stores\/[^/]+\/orders\/packing-list$/, serverError('일시적인 서버 오류입니다.')],
    ...packingRoutes(),
  ],
  'today-no-round': stageRoutes(null, []),
  'today-setup': [
    ...stageRoutes(null, []),
    ['GET', /^\/stores\/[^/]+\/payout-account$/, () => ({ body: { account: null } })],
  ],
  'today-order-error': [
    [
      'GET',
      /^\/stores\/[^/]+\/orders$/,
      () => ({ status: 500, body: { message: '주문을 불러오지 못했습니다.' } }),
    ],
    ...stageRoutes(stageRound('CLOSED', [-97, -11, -4, 13, 22], true), ALL_ACCEPTED),
  ],
  'orders-slow': [['GET', /^\/stores\/[^/]+\/orders$/, () => ({ body: [], delay: 8000 })]],
  // 불러오는 중 버튼: 쓰기 요청은 60초 뒤에야 답한다(찍고 페이지를 닫으면 취소된다). 요청 본문은 mock-api.log에 남는다.
  'slow-writes': ['POST', 'PATCH', 'PUT', 'DELETE'].map((method) => [
    method,
    /^\/.+$/,
    () => ({ body: {}, delay: 60_000 }),
  ]),
  // 운영 기록 다시 조회 중(목록 조회만 60초 지연).
  'slow-operation-issues': [
    [
      'GET',
      /^\/stores\/[^/]+\/operation-issues$/,
      () => ({ body: { items: OPERATION_ISSUES }, delay: 60_000 }),
    ],
  ],
  // 공용 LoadingState·EmptyState(회차 목록이 늦게 오거나 비었을 때).
  'rounds-slow': [
    ['GET', /^\/stores\/[^/]+\/sale-rounds$/, () => ({ body: { items: [] }, delay: 8000 })],
  ],
  // 기사 승인 결과 알림: 승인 요청만 503(서버 오류)이라 앱이 결과를 확정하지 못한다(unknown → 노랑 알림).
  // 목록 조회는 그대로다.
  'driver-approve-unknown': [
    [
      'PATCH',
      /^\/admin\/drivers\/[^/]+\/approve$/,
      () => ({ status: 503, body: { message: '일시적인 서버 오류입니다.' } }),
    ],
  ],
  'detail-page-full': DETAIL_FULL_ROUTES,
  'rounds-empty': [['GET', /^\/stores\/[^/]+\/sale-rounds$/, () => ({ body: { items: [] } })]],
  // 어드민 목록이 비었을 때·조회에 실패했을 때(개편 R8).
  'admin-empty': [
    ['GET', /^\/admin\/orders$/, () => ({ body: { orders: [] } })],
    ['GET', /^\/admin\/settlements\/summary$/, () => ({ body: EMPTY_SETTLEMENTS_SUMMARY })],
    ['GET', /^\/admin\/settlements$/, () => ({ body: { settlements: [], hasMore: false } })],
    ['GET', /^\/admin\/users$/, () => ({ body: { users: [] } })],
    ['GET', /^\/admin\/stores$/, () => ({ body: { stores: [] } })],
    ['GET', /^\/admin\/drivers$/, () => ({ body: { drivers: [], total: 0, hasMore: false } })],
    ['GET', /^\/admin\/invite$/, () => ({ body: [] })],
    ['GET', /^\/admin\/audit-logs$/, () => ({ body: [] })],
    ['GET', /^\/varieties$/, () => ({ body: [] })],
    ['GET', /^\/admin\/partner-inquiries$/, () => ({ body: [] })],
    [
      'GET',
      /^\/admin\/reviews\/hidden$/,
      () => ({ body: { reviews: [], hasMore: false, limit: 100 } }),
    ],
  ],
  'admin-error': [
    [
      'GET',
      /^\/admin\/.+$/,
      () => ({ status: 500, body: { message: '일시적인 서버 오류입니다.' } }),
    ],
    [
      'GET',
      /^\/varieties$/,
      () => ({ status: 500, body: { message: '일시적인 서버 오류입니다.' } }),
    ],
  ],
  'rounds-error': [
    ['GET', /^\/stores\/[^/]+\/sale-rounds$/, serverError('회차를 불러오지 못했습니다.')],
  ],
  'round-long': stageRoutes(LONG_ROUND, ALL_ACCEPTED),
  'settlements-empty': settlementRoutes([]),
  'settlements-large': settlementRoutes(LARGE_SETTLEMENTS),
  'settlements-one-date': settlementRoutes(payoutSettlements(SCHEDULED_ONE)),
  'settlements-many-dates': settlementRoutes(
    payoutSettlements([...SCHEDULED_ONE, { status: 'pending', payableDate: kstDay(4) }]),
  ),
  'settlements-ready': settlementRoutes(
    payoutSettlements([
      { status: 'confirmed' },
      { status: 'confirmed', totalAmount: 46_000, platformFee: 4_600, netAmount: 41_400 },
    ]),
  ),
  // 받을 돈은 없고 배송이 끝나지 않은 주문만 남았다.
  'settlements-waiting': [
    ...settlementRoutes(payoutSettlements([{ status: 'paid', paidAt: hoursFromNow(-30) }])),
    [
      'GET',
      /^\/stores\/[^/]+\/orders\/packing-list$/,
      () => ({
        body: packingRows(
          SELLER_ORDERS.filter((order) => order.orderItems).map((order) => ({
            ...order,
            status: 'DELIVERING',
          })),
        ),
      }),
    ],
  ],
  // 날짜 칸을 모르는 이전 API. 날짜 없이 금액만 보여야 한다.
  'settlements-old-api': settlementRoutes(
    payoutSettlements(SCHEDULED_ONE).map(
      ({ payoutState: _state, payableDate: _date, ...row }) => row,
    ),
  ),
  'settlements-error': [
    [
      'GET',
      /^\/stores\/[^/]+\/settlements(\/summary)?$/,
      serverError('정산을 불러오지 못했습니다.'),
    ],
  ],
  'operations-empty': [
    ['GET', /^\/stores\/[^/]+\/operation-issues$/, () => ({ body: { items: [] } })],
  ],
  'operations-error': [
    ['GET', /^\/stores\/[^/]+\/operation-issues$/, serverError('운영 기록을 불러오지 못했습니다.')],
  ],
  'legacy-store': [
    [
      'GET',
      /^\/stores\/([^/]+)\/public-profile$/,
      ({ params: [id] }) => ({
        body: { id, name: '그린러브 검증 가게', logoUrl: null, salesMode: 'legacy' },
      }),
    ],
  ],
};

/**
 * 창 초점 검사 화면(`focus-trap.mjs --set overlays`). 앱 화면이 아직 쓰지 않는 @greenhub/ui 창(Sheet)을 버튼으로 연다.
 * main 화면 목록(screens)에 넣지 않는다. 앱은 하네스·dev:local(GREENHUB_LOCAL_RUNTIME=true + next dev)에서만
 * 이 주소를 연다(apps/seller/src/lib/local-preview.ts).
 */
export const overlayScreens = [
  {
    id: 'modal-overlay-sheet',
    group: '창 검사',
    title: '@greenhub/ui Sheet(bottom)',
    path: '/dev/overlays',
    viewport: true,
    steps: [{ click: '시트 열기' }],
  },
];

/**
 * 팔도감 벤치마킹 비교(수정 전·후)용 판매자 화면. features는 그 화면에서 보이는 기능 토글 키다.
 * clicks: 찍기 전에 차례로 누를 글자(없으면 건너뛴다)
 */
export const benchmarkScreens = [
  {
    id: 'bm-seller-settings',
    group: '판매자',
    title: '설정(고객 관리 메뉴)',
    path: '/settings',
    features: ['seller-store', 'reviews'],
  },
  {
    id: 'bm-seller-store-profile',
    group: '판매자',
    title: '가게 소개·품질 보장 설정',
    path: '/settings/store-profile',
    features: ['seller-store', 'quality-guarantee', 'demand-signals'],
  },
  {
    id: 'bm-seller-store-profile-saving',
    group: '판매자',
    title: '가게 소개·품질 보장 설정 · 저장 처리 중',
    path: '/settings/store-profile',
    steps: [{ scenario: 'slow-writes' }, { click: '저장' }],
    features: ['seller-store', 'quality-guarantee', 'demand-signals'],
  },
  {
    id: 'bm-seller-product-extras',
    group: '판매자',
    title: '상품 수정 · 추가 정보',
    path: '/products/product-1/edit',
    features: [
      'card-discount',
      'size-info',
      'care-guide',
      'option-sheet',
      'quality-guarantee',
      'plant-search',
    ],
  },
  {
    id: 'bm-seller-reviews',
    group: '판매자',
    title: '고객 반응 · 후기',
    path: '/reactions',
    features: ['reviews'],
  },
  {
    // 후기 숨기기 사유 고르기(UI 교체 P4).
    id: 'bm-seller-review-hide',
    group: '판매자',
    title: '고객 반응 · 후기 숨기기 사유',
    path: '/reactions',
    steps: [{ click: '숨기기' }, { click: '욕설·비방' }],
    features: ['reviews'],
  },
  {
    id: 'bm-seller-review-hide-loading',
    group: '판매자',
    title: '고객 반응 · 후기 숨기기 확인 처리 중',
    path: '/reactions',
    steps: [
      { click: '숨기기' },
      { click: '욕설·비방' },
      { scenario: 'slow-writes' },
      { click: '숨기기 확인' },
    ],
    features: ['reviews'],
  },
  {
    id: 'bm-seller-restock',
    group: '판매자',
    title: '고객 반응 · 알림 신청',
    path: '/reactions',
    clicks: ['알림 신청'],
    steps: [{ click: '알림 신청' }],
    features: ['restock-alert'],
  },
  {
    id: 'bm-seller-requests',
    group: '판매자',
    title: '고객 반응 · 찾는 상품',
    path: '/reactions',
    clicks: ['찾는 상품'],
    steps: [{ click: '찾는 상품' }],
    features: ['product-request'],
  },
  {
    id: 'bm-seller-order-gift',
    group: '판매자',
    title: '주문 상세 · 옵션 문구·선물',
    path: '/orders/order-round-gift',
    features: ['option-sheet', 'gift'],
  },
  {
    id: 'bm-seller-order-tag',
    group: '판매자',
    title: '주문 상세 · 문구 택 두 개',
    path: '/orders/order-round-tag',
    features: ['option-sheet'],
  },
  {
    id: 'bm-admin-partner',
    group: '관리자',
    title: '관리자 · 입점 문의',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
  },
  {
    id: 'bm-admin-partner-delete',
    group: '관리자',
    title: '관리자 · 입점 문의 · 삭제 확인',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
    // 삭제는 행 끝 ⋮ 메뉴 안에 있다(어드민 행 동작 규칙, 2026-11-19).
    steps: [
      { clickSelector: 'button[aria-label="여주 햇살농원 입점 문의 동작 더 보기"]:visible' },
      { click: '삭제…' },
    ],
    returnFocus: 'button[aria-label="여주 햇살농원 입점 문의 동작 더 보기"]:visible',
    viewport: true,
  },
  {
    id: 'bm-admin-reviews',
    group: '관리자',
    title: '관리자 · 숨긴 후기',
    path: '/admin/reviews',
    features: ['reviews'],
  },
  {
    id: 'bm-admin-reviews-unhide',
    group: '관리자',
    title: '관리자 · 숨긴 후기 · 숨김 해제 확인',
    path: '/admin/reviews',
    features: ['reviews'],
    steps: [{ click: '숨김 해제' }],
    viewport: true,
  },
  {
    id: 'bm-admin-partner-contact-submit',
    group: '관리자',
    title: '관리자 · 입점 문의 · 연락함으로 표시',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
    steps: [{ click: '연락함으로 표시' }],
  },
  {
    id: 'bm-admin-partner-delete-submit',
    group: '관리자',
    title: '관리자 · 입점 문의 · 삭제',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
    steps: [
      { clickSelector: 'button[aria-label="여주 햇살농원 입점 문의 동작 더 보기"]:visible' },
      { click: '삭제…' },
      { clickSelector: '[role="dialog"] button >> nth=-1' },
    ],
    viewport: true,
  },
  {
    id: 'bm-admin-reviews-unhide-submit',
    group: '관리자',
    title: '관리자 · 숨긴 후기 · 숨김 해제',
    path: '/admin/reviews',
    features: ['reviews'],
    steps: [{ click: '숨김 해제' }, { clickSelector: '[role="dialog"] button >> nth=-1' }],
    viewport: true,
  },
  {
    id: 'bm-admin-partner-none',
    group: '관리자 · 상태',
    title: '관리자 · 입점 문의 · 빈 목록',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
    scenario: 'admin-empty',
  },
  {
    id: 'bm-admin-partner-error',
    group: '관리자 · 상태',
    title: '관리자 · 입점 문의 · 조회 오류',
    path: '/admin/partner-inquiries',
    features: ['partner-inquiry'],
    scenario: 'admin-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/admin/'],
  },
  {
    id: 'bm-admin-reviews-none',
    group: '관리자 · 상태',
    title: '관리자 · 숨긴 후기 · 빈 목록',
    path: '/admin/reviews',
    features: ['reviews'],
    scenario: 'admin-empty',
  },
  {
    id: 'bm-admin-reviews-error',
    group: '관리자 · 상태',
    title: '관리자 · 숨긴 후기 · 조회 오류',
    path: '/admin/reviews',
    features: ['reviews'],
    scenario: 'admin-error',
    expectedErrors: ['status of 500 \\(Internal Server Error\\).*/admin/'],
  },
];
