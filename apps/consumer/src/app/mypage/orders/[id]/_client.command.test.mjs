import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../../test-support/render.mjs';

// 주문 상세를 실제 코드로 그려, 취소·구매 확정·재배송비 뒤의 버튼과 안내를 손님이 보는 순서대로 본다.
// 서버 응답(주문 조회·요청 결과)과 화면 부품만 대역이다.

process.env.NEXT_PUBLIC_PORTONE_STORE_ID = 'store-test';
process.env.NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY = 'channel-test';

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.window;
});

const order = {
  id: 'order-1',
  orderNumber: '20270117-000001',
  schemaVersion: 2,
  roundId: 'round-1',
  storeId: 'store-1',
  status: 'ACCEPTED',
  saleType: 'normal',
  deliveryMethod: 'direct',
  deliveryFee: 0,
  totalAmount: 50000,
  deliveryAddress: { address: '경기도 이천시 중리천로 1', addressDetail: '', zipCode: '' },
  requestedDeliveryDate: '2027-01-26',
  orderItems: [
    {
      roundItemId: 'round-item-1',
      productId: 'product-1',
      productName: '호접란',
      productImageUrl: null,
      unitPrice: 50000,
      quantity: 1,
      subtotalAmount: 50000,
    },
  ],
};

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * latest: 다음에 주문을 읽으면 돌려줄 값(undefined면 읽기 실패).
 * liveRead: 주문 조회와 계정 전환(AccountBoundary)도 실제 코드로 돌린다.
 */
function openOrder(first, { rounds = [], arrivalRound = null, liveRead = false } = {}) {
  const server = {
    order: first,
    latest: first,
    reads: 0,
    roundStores: [],
    windows: [],
    moves: [],
    userId: 'user-1',
    token: 'token',
  };
  const listeners = new Map();
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: tag('a') },
    'next/navigation': { useRouter: () => ({ push() {}, replace: (href) => server.moves.push(href) }) },
    // 결제창은 시험이 끝낼 때까지 기다린다.
    '@portone/browser-sdk/v2': {
      requestPayment: () => new Promise((resolve) => server.windows.push(resolve)),
    },
    'next-auth/react': {
      useSession: () => ({
        data: { user: { id: server.userId, accessToken: server.token, name: '손님' } },
        status: 'authenticated',
      }),
    },
    '@greenhub/ui/components/alert': {
      Alert: tag('div'),
      AlertDescription: tag('div'),
      AlertTitle: tag('div'),
    },
    '@greenhub/ui/components/status-dot': { StatusDot: tag('span') },
    '@/components/ProductPhoto': { PhotoPending: () => null },
    '@/components/Button': { Button: tag('button'), ButtonLink: tag('a') },
    '@/components/LoadingButton': { LoadingButton: tag('button') },
    '@/components/ConfirmDialog': {
      ConfirmDialog: ({ onConfirm, state }) =>
        state === 'open' ? { type: 'dialog', props: { onConfirm }, key: undefined } : null,
    },
    '@/components/PageFrame': {
      __esModule: true,
      default: tag('main'),
      SECTION_TITLE: '',
      TITLE_STYLE: {},
      TWO_COLUMNS: '',
    },
    '@/components/PaymentMethodPicker': { __esModule: true, default: () => null },
    '@/components/ResilientImage': { __esModule: true, default: () => null },
    '@/components/SiteHeader': { __esModule: true, default: () => null },
    '@/components/benchmark/OrderDetailExtras': { __esModule: true, default: () => null },
    '@/hooks/useSaleRounds': {
      useSaleRounds: (storeId) => {
        server.roundStores.push(storeId);
        return { rounds: storeId ? rounds : [] };
      },
      usePublicSaleRound: (storeId) => ({
        round: storeId ? arrivalRound : null,
      }),
    },
    ...(!liveRead && {
      '@/hooks/useOrderStatus': {
        ORDER_STATUS_POLL_INTERVAL_MS: 3000,
        ORDER_STATUS_POLL_MAX_MS: 120000,
        isDeliveryWatchStatus: () => false,
        useOrderStatus: () => ({
          order: server.order,
          loading: false,
          status: 'found',
          checkedAt: 1,
          refetch: async () => {
            server.reads += 1;
            if (server.latest) server.order = server.latest;
            return server.latest;
          },
        }),
      },
    }),
    './_delivery-info-edit': { DeliveryInfoEdit: () => null },
    '../../_back-button': { MyPageBackButton: tag('nav') },
    '../../_login': { currentMyPageLoginUrl: () => '/login' },
  });
  globalThis.window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
    location: { origin: 'https://shop.test', pathname: '/mypage/orders/order-1', search: '' },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  const Page = load('@/app/mypage/orders/[id]/_client').default;
  const AccountBoundary = load('@/components/AccountBoundary').default;
  const Screen = (props) => ({
    type: AccountBoundary,
    props: { children: { type: Page, props, key: undefined } },
    key: undefined,
  });
  const view = mount(liveRead ? Screen : Page, { params: { id: first.id } });
  const redraw = () => view.update({});
  view.start();
  const find = (type, text) =>
    redraw().find((node) => node.type === type && node.text.trim().startsWith(text));
  return {
    server,
    find,
    redraw,
    has: (text) => redraw().some((node) => node.text.includes(text)),
    /** 화면이 스스로 다시 그린 것까지만 본다(시험이 다시 그리지 않는다). */
    shows: (text) => view.nodes().some((node) => node.text.includes(text)),
    alerts: () =>
      redraw()
        .filter((node) => node.props.role === 'alert')
        .map((node) => node.text.trim()),
    async press(text) {
      const button = find('button', text);
      assert.ok(button, `${text} 버튼이 있어야 한다`);
      await button.props.onClick();
      await settle();
    },
    /** 결제사로 옮겨 갔다가 뒤로 와 이 화면이 메모리에서 그대로 복원된다. */
    async restore(persisted = true) {
      listeners.get('pageshow')?.({ persisted });
      await settle();
    },
    /** 결제창이 열린 데까지 누른다. 결제창이 끝나기를 기다리지 않는다. */
    async openPayment(text) {
      void find('button', text).props.onClick();
      for (let i = 0; i < 5; i += 1) await settle();
    },
    async confirmCancel() {
      await redraw()
        .find((node) => node.type === 'dialog')
        .props.onConfirm();
      await settle();
    },
  };
}

test('마감 전이면 취소 버튼을, 마감 뒤면 직접 취소할 수 없다는 안내와 전화 문의를 보인다', () => {
  const open = openOrder({ ...order, canCancel: true, canChangeDeliveryInfo: true });
  assert.ok(open.find('button', '주문 취소'));
  assert.ok(!open.has('이제 직접 취소할 수 없어요.'));

  const closed = openOrder({ ...order, canCancel: false, canChangeDeliveryInfo: false });
  assert.equal(closed.find('button', '주문 취소'), undefined);
  assert.ok(closed.has('주문이 마감됐어요'));
  assert.ok(closed.has('이제 직접 취소할 수 없어요. 취소가 필요하면 전화로 문의해 주세요.'));
  assert.ok(!closed.has('주문 마감 전까지 취소할 수 있어요.'));
  assert.match(closed.find('a', '전화로 문의하기').props.href, /^tel:/);
  // 서버가 알려 주면 회차를 따로 읽지 않는다.
  assert.ok([...open.server.roundStores, ...closed.server.roundStores].every((id) => id === null));
});

test('같은 휴대폰에서 다른 계정으로 바뀌면 앞 손님의 주문을 바로 빼고, 다시 읽지 못해도 보이지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const written = { ...order, deliveryPhone: '010-1234-5678', requestNote: '문 앞에 두고 문자 주세요' };
  let reply = { ok: true, status: 200, json: async () => written };
  globalThis.fetch = async () => reply;
  const view = openOrder(order, { liveRead: true });
  await settle();
  const seen = () => ['010-1234-5678', '문 앞에 두고 문자 주세요', '호접란'].filter(view.has);
  assert.equal(seen().length, 3);

  // 같은 손님의 로그인이 갱신된 것이면 다시 읽지 못해도 그대로 둔다.
  reply = { ok: false, status: 503, json: async () => ({}) };
  view.server.token = 'token-2';
  view.redraw();
  await settle();
  assert.equal(seen().length, 3);

  Object.assign(view.server, { userId: 'user-2', token: 'token-3' });
  assert.deepEqual(seen(), []);
  await settle();
  assert.deepEqual(seen(), []);
});

test('화면을 켜 둔 채 도착 시각이 지나면 "오전 9시까지"를 스스로 지우고 날짜만 남긴다', (t) => {
  t.mock.timers.enable({
    apis: ['setTimeout', 'Date'],
    now: Date.parse('2027-01-25T23:59:00.000Z'),
  });
  const arrivalRound = { schedule: { deliveryEndAt: '2027-01-26T00:00:00.000Z' } };
  const view = openOrder(order, { arrivalRound });
  assert.ok(view.shows('1월 26일(화) 오전 9시까지 도착 예정'));
  t.mock.timers.tick(59_000);
  assert.ok(view.shows('오전 9시까지'));
  t.mock.timers.tick(1000);
  assert.ok(!view.shows('오전 9시까지'));
  assert.ok(view.shows('1월 26일(화) 도착 예정'));
});

test('도착 예정에 회차의 도착 시각을, 배송지 아래에 손님이 적은 연락처와 요청사항을 보인다', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const arrivalRound = { schedule: { deliveryEndAt: '2999-01-26T00:00:00.000Z' } };
  const withContact = {
    ...order,
    requestedDeliveryDate: '2999-01-26',
    deliveryPhone: '010-1234-5678',
    requestNote: '공동현관 비밀번호는 전화로\n받는 분은 어머니예요',
  };
  const view = openOrder(withContact, { arrivalRound });
  assert.equal(view.redraw().filter((node) => node.text.includes('오전 9시까지 도착 예정')).length > 0, true);
  for (const text of ['배송 연락처', '010-1234-5678', '요청사항', '받는 분은 어머니예요']) {
    assert.ok(view.has(text), text);
  }

  // 회차를 읽지 못하면 날짜만, 적지 않은 것은 이름표도 보이지 않는다.
  const plain = openOrder({ ...order, requestedDeliveryDate: '2999-01-26', requestNote: ' ' });
  assert.ok(plain.has('도착 예정'));
  for (const text of ['오전 9시까지', '배송 연락처', '요청사항']) assert.ok(!plain.has(text), text);
});

test('서버가 직접 취소 여부를 알려 주지 않으면 회차의 주문 마감 시각으로 정한다', () => {
  const round = (orderCloseAt) => [{ id: 'round-1', schedule: { orderCloseAt } }];
  const before = openOrder(order, { rounds: round('2999-01-01T00:00:00.000Z') });
  assert.equal(before.server.roundStores.at(-1), 'store-1');
  assert.ok(before.find('button', '주문 취소'));
  const after = openOrder(order, { rounds: round('2020-01-01T00:00:00.000Z') });
  assert.equal(after.find('button', '주문 취소'), undefined);
  assert.ok(after.has('이제 직접 취소할 수 없어요.'));
  // 회차를 읽지 못하면 예전처럼 버튼을 두고 서버가 판정한다.
  assert.ok(openOrder(order).find('button', '주문 취소'));
});

test('결제를 마치지 않은 주문은 마감 뒤 취소 버튼만 없애고 전화 문의로 보내지 않는다', () => {
  const pending = openOrder({ ...order, status: 'PENDING', canCancel: false });
  assert.equal(pending.find('button', '주문 취소'), undefined);
  assert.ok(!pending.has('이제 직접 취소할 수 없어요.'));
  assert.ok(pending.has('결제를 마치지 않았다면 잠시 뒤 자동으로 취소돼요.'));
});

test('결제를 마치지 않은 주문도 마감 전에는 이어서 결제하는 버튼과 함께 취소할 수 있다', async () => {
  const pending = { ...order, status: 'PENDING', canCancel: true };
  const view = openOrder(pending);
  assert.ok(view.find('button', '이어서 결제하기'));
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(`${init?.method} ${new URL(String(url), 'https://api.test').pathname}`);
    return { ok: true, status: 200, json: async () => ({ orderId: 'order-1', status: 'CANCELLED' }) };
  };
  await view.press('주문 취소');
  view.server.latest = { ...pending, status: 'CANCELLED', canCancel: false };
  await view.confirmCancel();
  assert.equal(sent.filter((call) => call.endsWith('/order-1/cancel')).length, 1);
  assert.ok(view.has('주문이 취소됐어요'));
  assert.equal(view.find('button', '이어서 결제하기'), undefined);
});

test('화면을 열어 둔 사이 마감돼 취소가 거절되면 다시 읽어 버튼 대신 마감 안내를 보인다', async () => {
  const view = openOrder({ ...order, canCancel: true });
  globalThis.fetch = async () => ({
    ok: false,
    status: 403,
    json: async () => ({ message: '주문 마감 후에는 직접 취소할 수 없습니다.' }),
  });
  await view.press('주문 취소');
  view.server.latest = { ...order, canCancel: false };
  await view.confirmCancel();
  assert.equal(view.server.reads, 1);
  assert.equal(view.find('button', '주문 취소'), undefined);
  assert.ok(view.has('이제 직접 취소할 수 없어요.'));
});

/** 응답을 받지 못한 요청 하나를 보낸 화면. */
async function loseCancelResponse(first = { ...order, canCancel: true }) {
  const view = openOrder(first);
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await view.press('주문 취소');
  await view.confirmCancel();
  assert.ok(view.has('취소가 처리됐는지 아직 확인하지 못했어요.'));
  assert.ok(view.find('button', '상태 다시 확인'));
  return view;
}

test('취소 결과를 다시 확인해 취소된 것을 읽으면 확인하지 못했다는 안내와 버튼을 지운다', async () => {
  const view = await loseCancelResponse();
  view.server.latest = { ...order, status: 'CANCELLED', canCancel: false };
  await view.press('상태 다시 확인');
  assert.ok(view.has('주문이 취소됐어요'));
  assert.deepEqual(view.alerts(), []);
  assert.equal(view.find('button', '상태 다시 확인'), undefined);
});

test('취소가 진행 중이면 안내를 지우고, 아직 취소 전이면 그렇게 말하고 다시 누를 수 있게 한다', async () => {
  const running = await loseCancelResponse();
  running.server.latest = { ...order, canCancel: true, cancellation: { status: 'REFUNDING' } };
  await running.press('상태 다시 확인');
  // 확인하지 못했다는 안내는 사라지고 환불 안내만 남는다.
  assert.deepEqual(running.alerts(), [
    '50,000원을 결제한 수단으로 환불하고 있어요. 카드사에 따라 며칠 걸릴 수 있어요.',
  ]);
  assert.ok(running.find('button', '취소 다시 요청하기'));

  const waiting = await loseCancelResponse();
  await waiting.press('상태 다시 확인');
  assert.deepEqual(waiting.alerts(), ['아직 취소되지 않았어요.']);
  assert.equal(waiting.find('button', '상태 다시 확인'), undefined);
  assert.equal(waiting.find('button', '주문 취소').props.disabled, false);
});

test('다시 읽기가 실패하면 확인하지 못했다는 안내를 그대로 둔다', async () => {
  const view = await loseCancelResponse();
  view.server.latest = undefined;
  await view.press('상태 다시 확인');
  assert.ok(view.has('취소가 처리됐는지 아직 확인하지 못했어요.'));
  assert.ok(view.find('button', '상태 다시 확인'));
});

test('자동으로 다시 읽은 주문이 취소돼 있어도 안내를 지운다', async () => {
  const view = await loseCancelResponse();
  view.server.order = { ...order, status: 'CANCELLED', canCancel: false };
  view.redraw();
  assert.deepEqual(view.alerts(), []);
});

test('구매 확정 결과도 다시 확인하면 끝났는지 아직인지 말한다', async () => {
  const delivered = { ...order, status: 'DELIVERED', canCancel: false };
  for (const [latest, alerts] of [
    [{ ...delivered, status: 'REVIEWED' }, []],
    [delivered, ['아직 구매 확정이 되지 않았어요. 다시 눌러 주세요.']],
  ]) {
    const view = openOrder(delivered);
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await view.press('구매 확정');
    assert.ok(view.has('구매 확정이 처리됐는지 아직 확인하지 못했어요.'));
    view.server.latest = latest;
    await view.press('상태 다시 확인');
    assert.deepEqual(view.alerts(), alerts);
  }
});

const heldAt = '2027-01-26T01:00:00.000Z';
function held(paid) {
  return {
    ...order,
    status: 'DELIVERY_HELD',
    canCancel: false,
    deliveryHold: {
      heldAt,
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '연락이 닿지 않음',
      customerResponsible: true,
      redeliveryFee: 5000,
      nextContactAt: null,
      nextDeliveryAt: null,
      resolvedAt: null,
    },
    redeliveryPayment: {
      required: true,
      holdAt: heldAt,
      chargeId: 'charge-1',
      status: paid ? 'PAID' : 'PENDING',
      canPay: !paid,
      paid,
      requiresRecovery: false,
    },
  };
}

test('재배송비는 결제가 확인되면 안내를 지우고, 아직이면 다시 확인을 남긴다', async () => {
  const view = openOrder(held(false));
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await view.press('재배송비 결제 계속하기');
  assert.ok(view.find('button', '상태 다시 확인'));
  await view.press('상태 다시 확인');
  assert.ok(
    view.has('재배송비 결제가 아직 확인되지 않았어요. 결제하셨다면 잠시 뒤 다시 확인해 주세요.'),
  );
  view.server.latest = held(true);
  await view.press('상태 다시 확인');
  assert.equal(view.find('button', '상태 다시 확인'), undefined);
  assert.ok(!view.has('재배송비 결제가 아직 확인되지 않았어요.'));
});

test('시작했다가 멈춘 취소는 취소 처리 중이라고 먼저 알리고, 버튼은 다시 요청하기로 부른다', () => {
  for (const status of ['ACCEPTED', 'PREPARING']) {
    for (const progress of ['REFUNDING', 'REFUND_FAILED', 'LOCAL_PENDING', 'LOCAL_FAILED']) {
      const view = openOrder({
        ...order,
        status,
        canCancel: true,
        cancellation: { status: progress },
      });
      const nodes = view.redraw();
      const label = nodes.findIndex((node) => node.type === 'span' && node.text === '취소 처리 중');
      const button = nodes.findIndex(
        (node) => node.type === 'button' && node.text.trim() === '취소 다시 요청하기',
      );
      assert.ok(label >= 0 && button > label, `${status} ${progress}`);
      assert.equal(view.find('button', '주문 취소'), undefined);
      assert.ok(!view.has('주문 마감 전까지 취소할 수 있어요.'));
    }
  }
});

test('마감 전이면 준비 중인 주문도 서버가 허락할 때 취소할 수 있다', () => {
  const preparing = { ...order, status: 'PREPARING' };
  assert.ok(openOrder({ ...preparing, canCancel: true }).find('button', '주문 취소'));
  assert.equal(openOrder({ ...preparing, canCancel: false }).find('button', '주문 취소'), undefined);
  assert.equal(openOrder(preparing).find('button', '주문 취소'), undefined);
});

/** 결제사로 옮겨 가는 두 결제. serve: 결제를 시작하는 서버 응답. */
const PAYMENTS = [
  {
    button: '이어서 결제하기',
    first: { ...order, status: 'PENDING', canCancel: true },
    paid: { ...order, canCancel: true },
    serve: { orderId: 'order-1', portonePaymentParams: { name: '호접란', amount: 50000 } },
  },
  {
    button: '재배송비 결제 계속하기',
    first: held(false),
    paid: held(true),
    serve: {
      id: 'charge-1',
      orderId: 'order-1',
      storeId: 'store-1',
      type: 'REDELIVERY_FEE',
      status: 'PENDING',
      customerResponsible: true,
      amount: 5000,
      portonePaymentId: 'order-charge-charge-1',
      portonePaymentParams: {
        paymentId: 'order-charge-charge-1',
        name: '재배송비',
        amount: 5000,
      },
    },
  },
];

async function leaveForPayment({ first, button, serve }) {
  const view = openOrder(first);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => serve });
  await view.openPayment(button);
  assert.equal(view.server.windows.length, 1, '결제창이 열려야 한다');
  assert.equal(view.find('button', button).props.disabled, true);
  assert.equal(view.redraw().find((node) => node.type === 'nav').props.disabled, true);
  return view;
}

test('결제사에서 뒤로 와 화면이 복원되면 결제 전으로 되돌리고 주문을 바로 다시 읽는다', async () => {
  for (const payment of PAYMENTS) {
    const view = await leaveForPayment(payment);
    await view.restore();
    assert.equal(view.server.reads, 1, payment.button);
    const button = view.find('button', payment.button);
    assert.equal(button.props.disabled, false, payment.button);
    assert.equal(button.props.loading, false, payment.button);
    assert.equal(view.redraw().find((node) => node.type === 'nav').props.disabled, false);
    assert.deepEqual(view.alerts(), openOrder(payment.first).alerts());

    // 그사이 결제됐으면 다시 읽은 주문이 결제 버튼을 없앤다.
    const paid = await leaveForPayment(payment);
    paid.server.latest = payment.paid;
    await paid.restore();
    assert.equal(paid.find('button', payment.button), undefined, payment.button);
  }
});

test('메모리에서 복원된 것이 아니거나 결제 중이 아니면 되돌리지 않는다', async () => {
  for (const payment of PAYMENTS) {
    const view = await leaveForPayment(payment);
    await view.restore(false);
    assert.equal(view.server.reads, 0);
    assert.equal(view.find('button', payment.button).props.disabled, true);

    const idle = openOrder(payment.first);
    await idle.restore();
    assert.equal(idle.server.reads, 0);
  }
});

test('복원된 뒤 늦게 온 앞 결제창의 결과는 화면을 옮기거나 안내와 새 결제를 덮지 않는다', async () => {
  for (const payment of PAYMENTS) {
    for (const late of [
      { transactionType: 'PAYMENT', txId: 'tx', paymentId: 'order-1' },
      { code: 'FAILURE_TYPE_PG', message: '[PAY_PROCESS_CANCELED] 취소' },
    ]) {
      const view = await leaveForPayment(payment);
      await view.restore();
      // 손님이 다시 결제를 시작했다.
      await view.openPayment(payment.button);
      assert.equal(view.server.windows.length, 2);
      const reads = view.server.reads;
      view.server.windows[0](late);
      for (let i = 0; i < 5; i += 1) await settle();
      assert.deepEqual(view.server.moves, [], payment.button);
      assert.deepEqual(view.alerts(), openOrder(payment.first).alerts(), payment.button);
      assert.equal(view.server.reads, reads);
      assert.equal(view.find('button', payment.button).props.disabled, true, payment.button);
    }
  }
});

// 서버가 거절한 요청. 서버 글은 화면에 옮기지 않고, 고정 문구를 보이며 최신 주문을 다시 읽는다.
const reject = (status, message) => {
  globalThis.fetch = async () => ({ ok: false, status, json: async () => ({ message }) });
};
const delivered = { ...order, status: 'DELIVERED', canCancel: false };

test('이미 확정한 주문을 또 확정하면 다시 읽어 확정된 것으로 보이고 안내를 남기지 않는다', async () => {
  const view = openOrder(delivered);
  view.server.latest = { ...delivered, status: 'REVIEWED' };
  reject(400, '내부 상태 글');
  await view.press('구매 확정');
  assert.equal(view.server.reads, 1);
  assert.deepEqual(view.alerts(), []);
  assert.equal(view.find('button', '구매 확정').text.trim(), '구매 확정 완료');
});

test('거절된 요청은 서버 글 대신 고정 문구를 보이고 주문을 다시 읽는다', async () => {
  const confirm = openOrder(delivered);
  reject(409, '내부 상태 글');
  await confirm.press('구매 확정');
  assert.deepEqual(confirm.alerts(), ['지금은 구매 확정을 할 수 없어요. 주문 상태를 확인해 주세요.']);
  assert.equal(confirm.server.reads, 1);

  const cancel = openOrder({ ...order, canCancel: true });
  reject(409, 'Conflict');
  await cancel.press('주문 취소');
  await cancel.confirmCancel();
  assert.deepEqual(cancel.alerts(), ['지금은 주문을 취소할 수 없어요. 주문 상태를 확인해 주세요.']);
  assert.equal(cancel.server.reads, 1);

  const redelivery = openOrder(held(false));
  redelivery.server.latest = {
    ...held(false),
    deliveryHold: { ...held(false).deliveryHold, customerResponsible: false, redeliveryFee: 0 },
    redeliveryPayment: {
      required: false,
      holdAt: null,
      chargeId: null,
      status: 'NOT_REQUIRED',
      canPay: false,
      paid: false,
      requiresRecovery: false,
    },
  };
  reject(409, '내부 상태 글');
  await redelivery.press('재배송비 결제 계속하기');
  assert.ok(redelivery.has('지금은 재배송비를 결제할 수 없어요. 주문 상태를 확인해 주세요.'));
  assert.ok(!redelivery.has('내부 상태 글'));
  assert.equal(redelivery.server.reads, 1);
  assert.equal(redelivery.find('button', '재배송비 결제'), undefined);
});

test('로그인 확인이 필요하다는 거절은 다시 확인하고 있다고 알리고, 로그인이 갱신되면 안내를 지운다', async () => {
  for (const [first, button] of [
    [{ ...order, canCancel: true }, '주문 취소'],
    [delivered, '구매 확정'],
    [held(false), '재배송비 결제 계속하기'],
  ]) {
    const view = openOrder(first);
    reject(401, 'Unauthorized');
    await view.press(button);
    if (button === '주문 취소') await view.confirmCancel();
    const text = '로그인을 다시 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.';
    assert.ok(view.has(text), button);
    assert.ok(!view.has('Unauthorized'), button);
    // 끝난 토큰으로 다시 읽으면 주문이 화면에서 사라진다. 새 토큰을 받으면 주문 조회가 스스로 다시 읽는다.
    assert.equal(view.server.reads, 0, button);
    view.server.token = 'renewed';
    view.redraw();
    assert.ok(!view.has(text), button);
    assert.ok(view.find('button', button), button);
  }
});

test('재배송비 금액이 바뀌었으면 결제창을 열지 않고 새 금액을 알린 뒤 그 금액으로 결제하게 한다', async () => {
  const view = openOrder(held(false));
  const charge = {
    id: 'charge-2',
    orderId: 'order-1',
    storeId: 'store-1',
    type: 'REDELIVERY_FEE',
    status: 'PENDING',
    customerResponsible: true,
    amount: 10000,
    portonePaymentId: 'order-charge-charge-2',
    portonePaymentParams: {
      paymentId: 'order-charge-charge-2',
      amount: 10000,
      name: '재배송비',
    },
  };
  view.server.latest = {
    ...held(false),
    deliveryHold: { ...held(false).deliveryHold, redeliveryFee: 10000 },
    redeliveryPayment: { ...held(false).redeliveryPayment, chargeId: 'charge-2' },
  };
  globalThis.fetch = async () => ({ ok: true, status: 201, json: async () => charge });
  await view.press('재배송비 결제 계속하기');
  assert.equal(view.server.windows.length, 0);
  assert.equal(view.server.reads, 1);
  assert.ok(
    view.has('재배송비가 10,000원으로 바뀌었어요. 금액을 확인하고 다시 눌러 주세요.'),
  );
  assert.ok(!view.has('재배송비 결제가 됐는지 아직 확인하지 못했어요.'));
  assert.equal(view.find('button', '상태 다시 확인'), undefined);

  await view.openPayment('재배송비 결제 계속하기');
  assert.equal(view.server.windows.length, 1);
});

const cartLine = (n) => ({
  productId: `product-${n}`,
  name: '호접란',
  price: 23000,
  image: '',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 'store-1',
  roundId: 'round-1',
  roundItemId: `round-item-${n}`,
  roundPrice: 23000,
});
/** 이 기기의 장바구니. 바로 구매로 온 손님은 비어 있다. */
function keepCart(t, items) {
  globalThis.localStorage = { getItem: () => JSON.stringify(items), setItem() {}, removeItem() {} };
  t.after(() => {
    delete globalThis.localStorage;
  });
}

test('결제를 마치지 않은 주문은 상품이 장바구니에 있을 때만 장바구니로 보내고, 없으면 상품 화면으로 보낸다', async (t) => {
  const pending = { ...order, status: 'PENDING', canCancel: true };
  const guide = (view) =>
    view.redraw().find((node) => node.props['data-testid'] === 'order-pending-payment');
  const ended = { ok: false, status: 409, json: async () => ({ code: 'CHECKOUT_ATTEMPT_ENDED' }) };

  for (const [cart, href, label, message] of [
    [
      [cartLine(1)],
      '/cart',
      '장바구니로 가기',
      '결제할 수 있는 시간이 지났어요. 장바구니에서 다시 주문해 주세요.',
    ],
    [
      [],
      '/products/product-1',
      '상품 다시 보기',
      '결제할 수 있는 시간이 지났어요. 상품을 골라 다시 주문해 주세요.',
    ],
  ]) {
    await t.test(label, async (t) => {
      keepCart(t, cart);
      const view = openOrder(pending);
      const link = view.find('a', label);
      assert.equal(link.props.render.props.href, href);
      globalThis.fetch = async () => ended;
      await view.press('이어서 결제하기');
      assert.ok(view.has(message));
      if (cart.length === 0) assert.doesNotMatch(guide(view).text, /장바구니/);
    });
  }
});

test('취소한 주문은 사유와 함께 환불을 말하고, 결제하지 않았거나 도착한 주문에는 말하지 않는다', () => {
  const refund = (first) =>
    openOrder(first)
      .alerts()
      .filter((text) => text.includes('환불'));
  const cancelled = { ...order, status: 'CANCELLED', canCancel: false, cancelReason: '고객 요청' };
  assert.deepEqual(refund({ ...cancelled, cancellation: { status: 'COMPLETED' } }), [
    '사유: 고객 요청결제하셨다면 결제한 수단으로 환불돼요. 카드사에 따라 며칠 걸릴 수 있어요.',
  ]);
  assert.deepEqual(
    refund({ ...cancelled, cancellation: { status: 'COMPLETED' }, refundedAmount: 50000 }),
    ['사유: 고객 요청50,000원을 결제한 수단으로 환불했어요. 카드사에 따라 며칠 걸릴 수 있어요.'],
  );
  assert.deepEqual(refund({ ...order, cancellation: { status: 'REFUNDING' } }), [
    '50,000원을 결제한 수단으로 환불하고 있어요. 카드사에 따라 며칠 걸릴 수 있어요.',
  ]);
  assert.deepEqual(refund({ ...cancelled, cancelReason: 'timeout' }), []);
  assert.deepEqual(refund(order), []);
  assert.deepEqual(
    refund({ ...order, status: 'DELIVERED', canCancel: false, cancellation: { status: 'REFUNDING' } }),
    [],
  );
});
