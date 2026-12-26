// 어드민 첫 화면 "처리할 일"과 주문 찾기의 가짜 자료(셀러 fixture가 합친다).
// 응답 모양은 packages/shared/src/admin-work-queue.types.ts와 같다. 이름·번호는 모두 지어낸 값이다.
import { hoursFromNow } from '../clock.mjs';

const OTHER_STORE = { storeId: 'store-pending-0002', storeName: '새싹 농원' };
// 정산 계좌를 등록하지 않은 가게. 이체할 돈에 들어 있지만 보낼 수 없다.
const NO_ACCOUNT_STORE = { storeId: 'store-no-account', storeName: '봄빛 화원' };

const ok = (items, extra = {}) => ({
  status: 'ok',
  count: items.length,
  items: items.slice(0, 20),
  more: items.length > 20,
  capped: false,
  ...extra,
});
const UNAVAILABLE = { status: 'unavailable' };
const NO_PAYOUTS = {
  status: 'ok',
  payable: { count: 0, netAmount: 0 },
  held: { count: 0, netAmount: 0 },
  capped: false,
};

/** @param {{ storeId: string }} own 로그인한 겸직 계정의 가게 */
export function adminWorkFixtures({ storeId }) {
  const OWN_STORE = { storeId, storeName: '디어 오키드' };

  const order = (id, orderNumber, status, buyerName, productSummary, totalAmount, extra = {}) => ({
    id,
    orderNumber,
    ...OWN_STORE,
    status,
    totalAmount,
    deliveryMethod: 'direct',
    createdAt: hoursFromNow(-50),
    schemaVersion: 2,
    roundId: 'round-0001',
    requestNote: null,
    buyerName,
    productSummary,
    cancellationStatus: null,
    ...extra,
  });
  // "멈춘 환불 1건, 배송 보류 2건, 이체할 정산 3건, 지급 보류 1건"인 아침의 주문.
  const ORDERS = [
    order('work-order-new', '20261224-000031', 'ACCEPTED', '박소담', '호접란 화이트 2분', 58000, {
      createdAt: hoursFromNow(-2),
    }),
    order('work-order-stalled', '20261223-000012', 'PREPARING', '김그린', '동양란 빅립', 43000, {
      cancellationStatus: 'REFUND_FAILED',
    }),
    order(
      'work-order-held-1',
      '20261221-000007',
      'DELIVERY_HELD',
      '이하늘',
      '만천홍 외 1개',
      68000,
    ),
    order('work-order-held-2', '20261221-000009', 'DELIVERY_HELD', '최한결', '동양란 v3', 45000, {
      ...OTHER_STORE,
    }),
    order('work-order-done', '20261219-000003', 'DELIVERED', '김그린', '카틀레야', 39000),
  ];

  const stalled = (extra = {}) => ({
    kind: 'round_cancel',
    orderId: 'work-order-stalled',
    orderNumber: '20261223-000012',
    ...OWN_STORE,
    orderStatus: 'PREPARING',
    cancellationStatus: 'REFUND_FAILED',
    stalledSince: hoursFromNow(-15),
    ...extra,
  });
  const held = (orderId, orderNumber, store, reasonCode, nextDeliveryAt) => ({
    orderId,
    orderNumber,
    ...store,
    heldAt: hoursFromNow(-40),
    reasonCode,
    nextDeliveryAt,
  });
  const HELD = [
    held('work-order-held-1', '20261221-000007', OWN_STORE, 'CUSTOMER_UNREACHABLE', null),
    held('work-order-held-2', '20261221-000009', OTHER_STORE, 'ADDRESS_ISSUE', hoursFromNow(24)),
  ];
  const issue = (id, type, severity, store, orderId, hours) => ({
    id,
    ...store,
    orderId,
    type,
    severity,
    createdAt: hoursFromNow(-hours),
    updatedAt: hoursFromNow(-hours),
  });

  const queue = (extra) => ({
    generatedAt: hoursFromNow(0),
    stalledCancellations: ok([]),
    stalledRounds: ok([]),
    openIssues: ok([]),
    payouts: NO_PAYOUTS,
    heldOrders: ok([]),
    pendingDrivers: { status: 'ok', count: 0, capped: false },
    ...extra,
  });
  // 정산 화면의 합계와 같은 자료로 계산해 두 화면의 숫자가 어긋나지 않게 한다.
  const morningPayouts = () => ({ status: 'ok', ...payoutTotals(SETTLEMENTS), capped: false });
  const morning = () =>
    queue({
      stalledCancellations: ok([stalled()]),
      payouts: morningPayouts(),
      heldOrders: ok(HELD),
    });
  const busy = () =>
    queue({
      stalledCancellations: ok([
        stalled({
          kind: 'redelivery_charge_refund',
          orderId: 'work-order-charge',
          orderNumber: '20261218-000004',
          ...OTHER_STORE,
          orderStatus: 'CANCELLED',
          cancellationStatus: 'COMPLETED',
          stalledSince: hoursFromNow(-70),
        }),
        stalled({
          kind: 'legacy_cancel',
          orderId: 'work-order-legacy',
          orderNumber: '20261220-000002',
          ...OTHER_STORE,
          orderStatus: 'DELIVERY_HELD',
          cancellationStatus: 'REFUNDING',
          stalledSince: hoursFromNow(-30),
        }),
        stalled(),
        stalled({
          kind: 'post_delivery_refund',
          orderId: 'work-order-done',
          orderNumber: '20261219-000003',
          orderStatus: 'DELIVERED',
          stalledSince: hoursFromNow(-3),
        }),
      ]),
      stalledRounds: ok([
        {
          roundId: 'round-open',
          roundName: '12월 24일 회차',
          ...OWN_STORE,
          roundStatus: 'CLOSED',
          cancellationStatus: 'LOCAL_FAILED',
          failedOrderId: 'work-order-stalled',
          failedOrderNumber: '20261223-000012',
          stalledSince: hoursFromNow(-15),
        },
      ]),
      openIssues: ok([
        issue(
          'issue-1',
          'ORDER_CANCELLATION_STALLED',
          'critical',
          OWN_STORE,
          'work-order-stalled',
          14,
        ),
        issue('issue-2', 'PROVIDER_REVERSAL_DETECTED', 'critical', OTHER_STORE, 'work-order-x', 20),
        issue('issue-3', 'CUSTOMER_NOTICE_FAILED', 'warning', OTHER_STORE, 'work-order-held-2', 26),
      ]),
      payouts: morningPayouts(),
      heldOrders: ok([
        ...HELD,
        ...Array.from({ length: 21 }, (_, i) =>
          held(`work-h-${i}`, `20261220-0001${10 + i}`, OTHER_STORE, 'WEATHER', hoursFromNow(48)),
        ),
      ]),
      pendingDrivers: { status: 'ok', count: 1, capped: false },
    });

  const queueRoute = (make) => ['GET', /^\/admin\/work-queue$/, () => ({ body: make() })];

  const digits = (value) => value.replace(/\D/g, '');
  /** 서버처럼 이름 일부·주문번호 끝자리로 찾는다. "오래된"은 최근 주문만 찾은 경우를 보인다. */
  const search = ({ body }) => {
    const query = JSON.parse(body || '{}').query ?? '';
    const full = digits(query).length === 14;
    const orders = ORDERS.filter(
      (item) =>
        item.buyerName.includes(query) ||
        (digits(query) && digits(item.orderNumber).endsWith(digits(query))),
    );
    const truncated = query.includes('오래된');
    return {
      body: {
        orders,
        moreMatches: false,
        searchedCount: full ? 0 : truncated ? 500 : ORDERS.length,
        oldestSearchedAt: full ? null : hoursFromNow(truncated ? -24 * 55 : -120),
        truncated,
      },
    };
  };

  // 아침 상황의 목록 화면. 첫 화면의 수와 목록이 어긋나지 않게 같은 자료로 답한다.
  const settlement = (n, netAmount, extra = {}) => ({
    id: `work-settle-${n}`,
    ...OWN_STORE,
    orderId: `work-settle-order-${n}`,
    orderNumber: `20261215-00000${n}`,
    totalAmount: Math.round(netAmount / 0.9),
    platformFee: Math.round(netAmount / 0.9) - netAmount,
    netAmount,
    status: 'confirmed',
    settledAt: hoursFromNow(-24 * 6),
    confirmedAt: hoursFromNow(-24 * 2),
    paidAt: null,
    payoutState: 'ready',
    payableDate: null,
    payoutAccount: {
      bankName: '국민은행',
      accountHolder: '디어오키드',
      accountNumber: '123456-01-987654',
    },
    ...extra,
  });
  const SETTLEMENTS = [
    settlement(1, 52_200),
    settlement(2, 38_700),
    settlement(3, 38_700),
    settlement(4, 36_900, {
      ...OTHER_STORE,
      holdReason: 'PROVIDER_REVERSAL',
      payoutState: 'held',
      payoutAccount: null,
    }),
    // 취소·환불이 진행 중인 주문. 결제사 기록이 없어 holdReason은 비어 있다.
    settlement(6, 10_800, { payoutState: 'held' }),
    settlement(7, 24_300, { ...NO_ACCOUNT_STORE, payoutAccount: null }),
    settlement(5, 27_000, {
      status: 'paid',
      paidAt: hoursFromNow(-30),
      payoutState: null,
      payoutAccount: null,
    }),
  ];
  const sumOf = (list) => ({
    count: list.length,
    netAmount: list.reduce((sum, row) => sum + row.netAmount, 0),
  });
  const payoutTotals = (rows) => {
    const payable = rows.filter((row) => row.status === 'confirmed');
    return {
      payable: sumOf(payable),
      held: sumOf(payable.filter((row) => row.payoutState === 'held')),
    };
  };
  const byQuery = (rows, url) => {
    const status = url.searchParams.get('status');
    const store = url.searchParams.get('storeId');
    return rows.filter(
      (row) => (!status || row.status === status) && (!store || row.storeId === store),
    );
  };
  const listRoutes = [
    [
      'GET',
      /^\/admin\/orders$/,
      ({ url }) => ({ body: { orders: byQuery(ORDERS, url), hasMore: false, nextCursor: null } }),
    ],
    [
      'GET',
      /^\/admin\/settlements$/,
      ({ url }) => ({
        body: { settlements: byQuery(SETTLEMENTS, url), hasMore: false, nextCursor: null },
      }),
    ],
    [
      'GET',
      /^\/admin\/settlements\/summary$/,
      ({ url }) => {
        const rows = byQuery(SETTLEMENTS, url);
        return {
          body: {
            count: rows.length,
            ...payoutTotals(rows),
            paid: sumOf(rows.filter((row) => row.status === 'paid')),
            platformFee: rows.reduce((sum, row) => sum + row.platformFee, 0),
            recovery: { count: 0, amount: 0 },
            truncated: false,
          },
        };
      },
    ],
  ];

  /** 가게가 연결되지 않은 순수 관리자로 로그인한 상황. */
  const pureAdmin = (user) => [
    [
      'POST',
      /^\/auth\/login$/,
      () => ({
        body: {
          accessToken: 'mock-access-token',
          refreshToken: 'mock-refresh-token',
          user: { ...user, storeId: null },
        },
      }),
    ],
    ['GET', /^\/auth\/session$/, () => ({ body: { id: user.id, role: user.role, storeId: null } })],
  ];

  return {
    routes: [queueRoute(busy), ['POST', /^\/admin\/orders\/search$/, search]],
    scenarioRoutes: (user) => ({
      'admin-work-morning': [queueRoute(morning), ...listRoutes],
      'admin-work-none': [queueRoute(() => queue({}))],
      'admin-work-partial': [
        queueRoute(() => ({ ...morning(), heldOrders: UNAVAILABLE, openIssues: UNAVAILABLE })),
      ],
      'admin-work-pure': [...pureAdmin(user), queueRoute(busy)],
      'admin-work-pure-morning': [...pureAdmin(user), queueRoute(morning), ...listRoutes],
    }),
  };
}

export const adminWorkScreens = [
  ['admin-work', '처리할 일 · 많음', '/admin'],
  ['admin-work-morning', '처리할 일 · 아침', '/admin', 'admin-work-morning'],
  ['admin-work-none', '처리할 일 · 없음', '/admin', 'admin-work-none'],
  ['admin-work-partial', '처리할 일 · 일부 읽지 못함', '/admin', 'admin-work-partial'],
  ['admin-search', '주문 찾기', '/admin/search'],
  [
    'admin-work-close',
    '처리할 일 · 운영 기록 닫기 확인창',
    '/admin',
    null,
    [{ press: '결제사 취소·분쟁 확인 해결로 닫기' }],
  ],
].map(([id, title, path, scenario, steps]) => ({
  id,
  group: '어드민',
  title,
  path,
  ...(scenario ? { scenario } : {}),
  ...(steps ? { steps, viewport: true } : {}),
}));
