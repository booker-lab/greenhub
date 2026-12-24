import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// 결제 확인이 멈춘 주문(#829)의 결과 화면·주문 상세를 실제 화면 코드로 그려 본다. 조회·로그인·머리만 대역이다.
// 결제를 눌렀을 때 서버가 409로 거절하는 흐름은 화면 파일의 결제 함수를 그대로 떼어 실행한다.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../../..');
const UI = path.resolve(SRC, '../../../packages/ui/src');
const requireFromApp = createRequire(path.join(SRC, '../package.json'));
const React = requireFromApp('react');
const { renderToStaticMarkup } = requireFromApp('react-dom/server');

process.env.NEXT_PUBLIC_API_URL ??= 'https://api.example.test';

const NOTICE = '결제를 확인하고 있어요. 다시 결제하지 마세요.';

let order = null;
let pollingExpired = false;
let searchParams = new URLSearchParams();
const effects = [];
const stubs = {
  // 그리기는 실제 React로 하고, 서버 그리기에서 돌지 않는 effect만 모아 둔다(결과 화면의 자동 이동 확인).
  react: { ...React, useEffect: (effect) => effects.push(effect) },
  'next/link': {
    __esModule: true,
    default: ({ children, ...props }) => React.createElement('a', props, children),
  },
  'next/navigation': {
    useRouter: () => ({ push() {}, replace() {}, back() {} }),
    useSearchParams: () => searchParams,
  },
  'next-auth/react': {
    useSession: () => ({ status: 'authenticated', data: { user: { accessToken: 'token' } } }),
  },
  '@/components/SiteHeader': { __esModule: true, default: () => null },
  '@/components/ConfirmDialog': {
    ConfirmDialog: ({ content }) =>
      React.createElement('aside', { 'data-stub': 'confirm' }, JSON.stringify(content.flow)),
  },
  '@/components/ResilientImage': { __esModule: true, default: () => null },
  '@/hooks/useCart': { useCart: () => ({ removeRoundItems() {}, addItem() {} }) },
  '@/hooks/useSaleRounds': { useSaleRounds: () => ({ currentRound: null }) },
  '@/lib/features': { isFeatureOn: (key) => key === 'reorder' },
};
const useOrderStatus = () => ({
  order,
  loading: false,
  error: null,
  status: 'ready',
  checkedAt: null,
  pollingExpired,
  refetch: async () => order,
});

const cache = new Map();
function resolveSource(specifier, from) {
  const base = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith('@greenhub/ui/')
      ? path.join(UI, specifier.slice('@greenhub/ui/'.length))
      : specifier.startsWith('.')
        ? path.resolve(path.dirname(from), specifier)
        : null;
  if (!base) return null;
  return ['.tsx', '.ts', '/index.ts', ''].map((ext) => base + ext).find((file) => existsSync(file));
}
function loadFrom(from) {
  return (specifier) => {
    if (Object.hasOwn(stubs, specifier)) return stubs[specifier];
    const file = resolveSource(specifier, from);
    if (!file) return createRequire(from)(specifier);
    const loaded = load(file);
    return specifier === '@/hooks/useOrderStatus' ? { ...loaded, useOrderStatus } : loaded;
  };
}
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: {
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: file,
  });
  new Function('require', 'module', 'exports', outputText)(loadFrom(file), module, module.exports);
  return module.exports;
}

const DETAIL_FILE = path.join(HERE, '_client.tsx');
const OrderDetailPage = load(DETAIL_FILE).default;
const OrderSuccessPage = load(path.join(SRC, 'app/order/success/page.tsx')).default;

const baseOrder = {
  id: 'order-1',
  orderNumber: '20261217-000051',
  schemaVersion: 2,
  roundId: 'round-1',
  roundName: '12월 4주차',
  storeId: 'store-1',
  userId: 'user-1',
  status: 'PENDING',
  saleType: 'normal',
  deliveryMethod: 'direct',
  deliveryFee: 0,
  totalAmount: 30000,
  quantity: 1,
  deliveryAddress: { address: '경기도 이천시 중리천로 1', addressDetail: '', zipCode: '17373' },
  requestedDeliveryDate: '2026-12-29',
  orderItems: [
    {
      roundItemId: 'round-item-1',
      productId: 'product-1',
      productName: '동양란',
      productImageUrl: null,
      unitPrice: 30000,
      quantity: 1,
      subtotalAmount: 30000,
    },
  ],
};
const HELD_AT = '2026-12-22T01:00:00.000Z';
const redeliveryOrder = (payment, extra) => ({
  ...baseOrder,
  status: 'DELIVERY_HELD',
  deliveryHold: {
    heldAt: HELD_AT,
    reasonCode: 'CUSTOMER_UNREACHABLE',
    reasonMessage: '연락이 닿지 않아요.',
    customerResponsible: true,
    redeliveryFee: 5000,
    nextContactAt: null,
    nextDeliveryAt: '2026-12-29T00:00:00.000Z',
    resolvedAt: null,
  },
  redeliveryPayment: {
    required: true,
    holdAt: HELD_AT,
    chargeId: 'charge-1',
    status: 'PENDING',
    canPay: true,
    paid: false,
    requiresRecovery: false,
    ...payment,
  },
  ...extra,
});

/** 이미 이행된 값. 서버 그리기에서 React `use`가 기다리지 않고 바로 읽는다. */
const settled = (value) => Object.assign(Promise.resolve(value), { status: 'fulfilled', value });
const textOf = (html) => html.replaceAll(/<[^>]+>/g, '\n').replaceAll(/\n+/g, '\n');
const actionsOf = (html) =>
  [...html.matchAll(/<(button|a)\b[^>]*>(.*?)<\/\1>/gs)].map((match) => textOf(match[2]).trim());

function renderDetail(value) {
  order = value;
  const html = renderToStaticMarkup(
    React.createElement(OrderDetailPage, { params: settled({ id: value.id }) }),
  );
  return { html, text: textOf(html), actions: actionsOf(html) };
}
function renderResult(value) {
  order = value;
  searchParams = new URLSearchParams({ orderId: value.id });
  effects.length = 0;
  const html = renderToStaticMarkup(React.createElement(OrderSuccessPage));
  return { html, text: textOf(html), actions: actionsOf(html) };
}
// 다시 주문하기는 지금 열린 회차가 없으면 이름이 "이번 회차에는 같은 상품이 없어요"다.
const REORDER = /다시 주문하기|같은 상품이 없어요/;
const PAY_ACTION = new RegExp(`이어서 결제|재배송비 결제|장바구니|다시 결제하기|${REORDER.source}`);
const noPayAction = ({ actions }) =>
  assert.deepEqual(
    actions.filter((label) => PAY_ACTION.test(label)),
    [],
  );
const times = (text, part) => text.split(part).length - 1;

const heldStates = [
  ['PENDING', { status: 'PENDING' }, '결제 확인 중'],
  ['CANCELLED', { status: 'CANCELLED', cancelReason: 'timeout' }, null],
  ['취소 처리 중', { status: 'PENDING', cancellation: { status: 'REFUNDING' } }, '취소 처리 중'],
];

test('멈추지 않은 결제 대기 주문은 주문 상세에 이어서 결제·장바구니·다시 주문하기가 그대로 있다', () => {
  const view = renderDetail(baseOrder);
  assert.ok(!view.text.includes(NOTICE));
  assert.ok(view.actions.includes('이어서 결제하기'));
  assert.ok(view.actions.includes('장바구니로 가기'));
  assert.ok(view.actions.some((label) => REORDER.test(label)));
});

for (const [name, state, label] of heldStates) {
  test(`주문 상세 · 멈춘 주문(${name})은 보류 안내를 한 번 보이고 결제·장바구니·다시 주문하기가 없다`, () => {
    const view = renderDetail({ ...baseOrder, ...state, paymentOnHold: true });
    assert.equal(times(view.text, NOTICE), 1);
    noPayAction(view);
    if (label) assert.ok(view.text.includes(label));
    // 결제 전이라고도, 환불된다고도 하지 않는다.
    assert.doesNotMatch(view.text, /결제를 마치지 않|결제 전 주문|환불돼요|자동으로 취소돼요/);
  });

  test(`결과 화면 · 멈춘 주문(${name})은 본문이 비지 않고 보류 안내만 있으며 다시 결제로 이끌지 않는다`, () => {
    const view = renderResult({ ...baseOrder, ...state, paymentOnHold: true });
    assert.equal(times(view.text, NOTICE), 1);
    assert.equal(times(view.html, '<h1'), 1);
    noPayAction(view);
    // 휴대폰 결과 화면에는 하단 메뉴가 없어, 갈 곳은 이 버튼 하나다.
    assert.deepEqual(view.actions, ['주문 내역 보기']);
    assert.ok(view.text.indexOf(NOTICE) < view.text.indexOf('주문 내역 보기'));
    assert.doesNotMatch(view.text, /잠시 후 홈 화면으로|주문이 취소됐어요/);
    if (label === '취소 처리 중') assert.ok(view.text.includes(label));
  });
}

test('결과 화면은 확인이 늦어진 멈춘 주문에 주문 내역 보기와 다시 확인만, 멈추지 않은 주문에는 다시 확인만 둔다', () => {
  pollingExpired = true;
  try {
    assert.deepEqual(renderResult({ ...baseOrder, paymentOnHold: true }).actions, [
      '주문 내역 보기',
      '다시 확인',
    ]);
    assert.deepEqual(renderResult(baseOrder).actions, ['다시 확인']);
  } finally {
    pollingExpired = false;
  }
  assert.deepEqual(renderResult(baseOrder).actions, []);
});

test('결과 화면은 멈춘 취소 주문을 홈으로 보내지 않고, 멈추지 않은 취소 주문만 보낸다', () => {
  const originalSetTimeout = globalThis.setTimeout;
  const timers = (value) => {
    renderResult(value);
    let count = 0;
    globalThis.setTimeout = () => {
      count += 1;
      return 0;
    };
    try {
      for (const effect of effects) effect();
    } finally {
      globalThis.setTimeout = originalSetTimeout;
    }
    return count;
  };
  const cancelled = { ...baseOrder, status: 'CANCELLED' };
  assert.equal(timers({ ...cancelled, paymentOnHold: true }), 0);
  assert.equal(timers(cancelled), 1);
});

test('주문 취소 확인창은 멈춘 주문을 결제 전이라고도 환불된다고도 하지 않는다', () => {
  const flowOf = (value) => renderDetail(value).html.match(/<aside[^>]*>(.*?)<\/aside>/s)[1];
  assert.match(flowOf({ ...baseOrder, paymentOnHold: true }), /결제를 확인하고 있어요/);
  assert.match(flowOf(baseOrder), /결제 전 주문이에요/);
});

test('재배송비 결제가 가능한 보류 주문에는 결제 버튼이 있다', () => {
  const view = renderDetail(redeliveryOrder({}));
  assert.ok(view.actions.includes('재배송비 결제 계속하기'));
  assert.ok(!view.text.includes(NOTICE));
});

for (const [name, extra] of [
  ['배송 보류', {}],
  ['상품 준비 중', { status: 'PREPARING' }],
  ['취소 처리 중', { cancellation: { status: 'REFUNDING' } }],
]) {
  test(`멈춘 재배송비(${name})는 보류 안내를 한 번 보이고 결제 버튼·결제를 재촉하는 말이 없다`, () => {
    // 서버가 canPay를 함께 true로 주더라도 화면이 결제를 막아야 한다.
    const view = renderDetail(redeliveryOrder({ onHold: true, canPay: true }, extra));
    assert.equal(times(view.text, NOTICE), 1);
    noPayAction(view);
    assert.doesNotMatch(view.text, /재배송비 결제가 필요해요|결제하면 다음 배송|재배송비를 결제/);
  });
}

const detailSource = readFileSync(DETAIL_FILE, 'utf8');
/** 화면 파일의 재배송비 결제 함수를 떼어, 서버 응답에 따라 무엇을 부르는지 기록한다. */
async function payRedelivery(status, body) {
  const start = detailSource.indexOf('async function handleRedeliveryPayment()');
  const end = detailSource.indexOf('\n  }\n', start) + 5;
  const calls = [];
  const record = (name) => (value) => {
    calls.push([name, value]);
  };
  const { isRedeliveryFeePayable } = load(path.join(SRC, 'lib/order-delivery-hold-notice.ts'));
  const { isPaymentOnHoldRejection } = load(path.join(SRC, 'lib/checkout-attempt.ts'));
  const helpers = load(path.join(HERE, '_detail.ts'));
  const scope = {
    ...helpers,
    isRedeliveryFeePayable,
    isPaymentOnHoldRejection,
    API_URL: '',
    session: { user: { accessToken: 'token' } },
    detail: helpers.readOrderDetail(redeliveryOrder({}), 'order-1'),
    isStaleRead: false,
    redeliveryRefusal: null,
    screenGone: { current: false },
    setRedeliveryRefusal: record('refusal'),
    setRedeliveryOutcome: record('outcome'),
    setActionError: record('error'),
    refetch: async () => calls.push(['refetch']),
    isRecord: (value) => typeof value === 'object' && value !== null,
    isNonEmptyString: (value) => typeof value === 'string' && value !== '',
    fetch: async () => ({ ok: false, status, json: async () => body }),
    require: () => assert.fail('거절된 결제는 결제창을 불러오지 않아야 해요'),
  };
  const { outputText } = ts.transpileModule(detailSource.slice(start, end), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const names = Object.keys(scope);
  await new Function(...names, `${outputText}\nreturn handleRedeliveryPayment;`)(
    ...names.map((name) => scope[name]),
  )();
  return calls;
}

test('재배송비 결제가 409로 거절되면 결제 버튼을 바로 닫고 주문을 다시 읽는다', async () => {
  const held = await payRedelivery(409, { code: 'PAYMENT_ON_HOLD', message: NOTICE });
  assert.deepEqual(
    held.filter(([name]) => name === 'refusal' || name === 'refetch'),
    [['refusal', 'on-hold'], ['refetch']],
  );
  // 거절 문구가 보이기 전에 버튼부터 닫는다.
  const at = (calls, name, value) =>
    calls.findIndex((call) => call[0] === name && (value === undefined || call[1] === value));
  assert.ok(at(held, 'refusal') < at(held, 'error', NOTICE));

  const changed = await payRedelivery(409, { message: '주문 취소가 진행 중이에요.' });
  assert.deepEqual(
    changed.find(([name]) => name === 'refusal'),
    ['refusal', 'changed'],
  );
  assert.ok(at(changed, 'refetch') >= 0);

  const other = await payRedelivery(400, { message: '금액 오류' });
  assert.equal(at(other, 'refusal'), -1);
  assert.equal(at(other, 'refetch'), -1);
});
