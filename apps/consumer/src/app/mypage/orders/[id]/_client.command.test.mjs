import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../../test-support/render.mjs';

// 주문 상세를 실제 코드로 그려, 취소·구매 확정·재배송비 뒤의 버튼과 안내를 손님이 보는 순서대로 본다.
// 서버 응답(주문 조회·요청 결과)과 화면 부품만 대역이다.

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

/** latest: 다음에 주문을 읽으면 돌려줄 값(undefined면 읽기 실패). */
function openOrder(first, { rounds = [] } = {}) {
  const server = { order: first, latest: first, reads: 0, roundStores: [] };
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: tag('a') },
    'next/navigation': { useRouter: () => ({ push() {}, replace() {} }) },
    'next-auth/react': {
      useSession: () => ({
        data: { user: { accessToken: 'token', name: '손님' } },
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
    },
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
    './_delivery-info-edit': { DeliveryInfoEdit: () => null },
    '../../_back-button': { MyPageBackButton: () => null },
    '../../_login': { currentMyPageLoginUrl: () => '/login' },
  });
  globalThis.window = {
    location: { origin: 'https://shop.test', pathname: '/mypage/orders/order-1', search: '' },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  const Page = load('@/app/mypage/orders/[id]/_client').default;
  const view = mount(Page, { params: { id: first.id } });
  const redraw = () => view.update({});
  view.start();
  const find = (type, text) =>
    redraw().find((node) => node.type === type && node.text.trim().startsWith(text));
  return {
    server,
    find,
    redraw,
    has: (text) => redraw().some((node) => node.text.includes(text)),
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
  assert.deepEqual(running.alerts(), []);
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

test('재배송비는 결제가 확인되면 안내를 지우고, 아직이면 다시 확인을 남긴다', async () => {
  const heldAt = '2027-01-26T01:00:00.000Z';
  const held = (paid) => ({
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
  });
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
