import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createRenderer } from '../test-support/render.mjs';
import { createSourceLoader } from '../test-support/load-source.mjs';

const source = await readFile(new URL('./usePayment.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    esModuleInterop: true,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'usePayment.ts',
}).outputText;

// 결제 기록·정리는 모두 실제 모듈로 한다.
const loadSource = createSourceLoader();
const redirectModule = { exports: loadSource('@/lib/payment-redirect') };
const {
  PENDING_ORDER_PAYMENT_STORAGE_KEY,
  parsePaymentRedirectResult,
  resolveOrderPaymentReturn,
  findPendingOrderPayment,
} = redirectModule.exports;

// 결제수단별 채널·결제창 파라미터는 실제 portone-config 모듈로 만든다.
const portoneConfigModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(await readFile(new URL('../lib/portone-config.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(portoneConfigModule, portoneConfigModule.exports);

// 결제창 실패 문구는 실제 payment-failure-message 모듈로 만든다.
const failureMessageModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/payment-failure-message.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(failureMessageModule, failureMessageModule.exports);

// 이탈 경고·같은 탭 복귀 처리는 실제 payment-page-guard 모듈로 붙인다.
const pageGuardModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/payment-page-guard.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(pageGuardModule, pageGuardModule.exports);

// 회차 마감 거절 판정은 실제 checkout-round-closed 모듈(일정 판정은 round-schedule-label)로 만든다.
const scheduleLabelModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/round-schedule-label.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(scheduleLabelModule, scheduleLabelModule.exports);
const roundClosedModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/checkout-round-closed.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(
  (specifier) => {
    if (specifier === '@/lib/round-schedule-label') return scheduleLabelModule.exports;
    throw new Error(`예상하지 못한 회차 마감 모듈 요청: ${specifier}`);
  },
  roundClosedModule,
  roundClosedModule.exports,
);

// 결제 예약 한도 거절 판정은 실제 checkout-hold-limit 모듈로 만든다.
const holdLimitModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/checkout-hold-limit.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(holdLimitModule, holdLimitModule.exports);

const checkoutDraftModule = loadSource('@/lib/payment-checkout-draft');
const paidCleanupModule = loadSource('@/lib/paid-checkout-cleanup');

// 결제 오류 문구는 실제 checkout-messages 모듈(연결 실패 판정은 load-error-message)로 만든다.
const loadErrorModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/load-error-message.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(loadErrorModule, loadErrorModule.exports);
const checkoutMessagesModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/checkout-messages.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
)(
  (specifier) => {
    if (specifier === '@/lib/load-error-message') return loadErrorModule.exports;
    throw new Error(`예상하지 못한 결제 문구 모듈 요청: ${specifier}`);
  },
  checkoutMessagesModule,
  checkoutMessagesModule.exports,
);

const checkoutAttemptModule = { exports: loadSource('@/lib/checkout-attempt') };
const { CHECKOUT_ATTEMPT_STORAGE_KEY } = checkoutAttemptModule.exports;

// 떠난 화면인지는 실제 useScreenGone 훅으로 판정한다(react만 대역).
const screenGoneCompiled = ts.transpileModule(
  await readFile(new URL('./useScreenGone.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

const originalFetch = globalThis.fetch;
const originalEnvironment = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL,
  storeId: process.env.NEXT_PUBLIC_PORTONE_STORE_ID,
  kakaoChannel: process.env.NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY,
  naverChannel: process.env.NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY,
  cardChannel: process.env.NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY,
};

process.env.NEXT_PUBLIC_API_URL = 'https://api.example.test';
process.env.NEXT_PUBLIC_PORTONE_STORE_ID = 'portone-store';
process.env.NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY = 'kakao-channel';
process.env.NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY = 'naver-channel';
process.env.NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY = 'card-channel';

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_API_URL: originalEnvironment.apiUrl,
    NEXT_PUBLIC_PORTONE_STORE_ID: originalEnvironment.storeId,
    NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: originalEnvironment.kakaoChannel,
    NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY: originalEnvironment.naverChannel,
    NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY: originalEnvironment.cardChannel,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** setState 기록에서 결제 안내({ kind, message })만 고른다. */
function noticeChanges(changes) {
  return changes.filter(
    (change) => change !== null && typeof change === 'object' && 'kind' in change,
  );
}

/** setState 기록에서 결제 안내({ kind, message })의 문구만 꺼낸다. */
function noticeMessages(changes) {
  return noticeChanges(changes).map((change) => change.message);
}

/** setState 기록에 남은 마지막 결제 안내의 종류(canceled·failed). */
function lastNoticeKind(changes) {
  return noticeChanges(changes).at(-1)?.kind;
}

function loadHook({ paymentResponses = [], onPayment, onLoadModule } = {}) {
  const paymentCalls = [];
  const stateChanges = [];
  const effects = [];
  const paymentModule = { exports: {} };
  const requireForTest = (specifier) => {
    if (specifier === 'react') {
      return {
        useEffect: (effect) => {
          effects.push(effect);
        },
        useLayoutEffect: (effect) => {
          effects.push(effect);
        },
        useRef: (initial) => ({ current: initial }),
        useState: (initial) => [
          initial,
          (next) => {
            stateChanges.push(next);
          },
        ],
      };
    }
    if (specifier === '@/hooks/useCart') {
      return {
        isRoundCartItem: (item) =>
          typeof item?.roundId === 'string' &&
          typeof item?.roundItemId === 'string' &&
          item.roundPrice === item.price,
      };
    }
    if (specifier === '@/hooks/useScreenGone') {
      const screenGoneModule = { exports: {} };
      new Function('require', 'module', 'exports', screenGoneCompiled)(
        requireForTest,
        screenGoneModule,
        screenGoneModule.exports,
      );
      return screenGoneModule.exports;
    }
    if (
      specifier === '@/lib/paid-checkout-cleanup' ||
      specifier === '@/lib/checkout-purchase' ||
      specifier === '@/lib/same-item-order' ||
      specifier === '@/lib/checkout-start' ||
      specifier === '@/lib/random-uuid'
    ) {
      return loadSource(specifier);
    }
    if (specifier === '@/lib/payment-redirect') return redirectModule.exports;
    if (specifier === '@/lib/payment-failure-message') return failureMessageModule.exports;
    if (specifier === '@/lib/payment-page-guard') return pageGuardModule.exports;
    if (specifier === '@/lib/checkout-round-closed') return roundClosedModule.exports;
    if (specifier === '@/lib/checkout-hold-limit') return holdLimitModule.exports;
    if (specifier === '@/lib/checkout-messages') return checkoutMessagesModule.exports;
    if (specifier === '@/lib/checkout-attempt') return checkoutAttemptModule.exports;
    if (specifier === '@/lib/api-base-url') {
      return { getApiBaseUrl: () => process.env.NEXT_PUBLIC_API_URL };
    }
    if (specifier === '@/lib/portone-config') return portoneConfigModule.exports;
    if (specifier === '@portone/browser-sdk/v2') {
      onLoadModule?.();
      return {
        requestPayment: async (parameters) => {
          paymentCalls.push(parameters);
          if (onPayment) return onPayment(parameters);
          return paymentResponses.shift();
        },
      };
    }
    throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
  };

  new Function('require', 'module', 'exports', compiled)(
    requireForTest,
    paymentModule,
    paymentModule.exports,
  );
  return {
    usePayment: paymentModule.exports.usePayment,
    paymentCalls,
    stateChanges,
    effects,
  };
}

function jsonResponse(body, ok = true, status = ok ? 200 : 400) {
  return {
    ok,
    status,
    json: async () => body,
  };
}

const deliveryRequest = {
  deliveryAddress: {
    address: '경기도 이천시 창전동',
    addressDetail: '101호',
    zipCode: '17369',
  },
  deliveryPhone: '010-1234-5678',
};

const legacyOrderRequest = {
  ...deliveryRequest,
  productId: 'legacy-product',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'parcel',
};

const firstRoundItem = {
  productId: 'product-1',
  name: '호접란 하나',
  price: 23000,
  image: '',
  quantity: 2,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 'store-1',
  roundId: 'round-1',
  roundItemId: 'round-item-1',
  roundPrice: 23000,
};

const secondRoundItem = {
  ...firstRoundItem,
  productId: 'product-2',
  name: '호접란 둘',
  quantity: 1,
  roundItemId: 'round-item-2',
};

/** firstRoundItem·secondRoundItem을 함께 결제했을 때 산 줄. */
const PAID_LINES = [
  { roundItemId: 'round-item-1', optionChoiceIds: [], quantity: 2 },
  { roundItemId: 'round-item-2', optionChoiceIds: [], quantity: 1 },
];

const successfulRoundResponse = {
  orderId: 'order-1',
  portonePaymentParams: {
    name: '호접란 하나 외',
    amount: 69000,
    buyerName: '구매자',
  },
};

function createRoundHook(roundItems = [firstRoundItem, secondRoundItem], hookOptions = {}) {
  const loaded = loadHook(hookOptions);
  // biome-ignore lint/correctness/useHookAtTopLevel: React를 모의한 훅 계약 단위 테스트다.
  const result = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: deliveryRequest,
    roundItems,
    accessToken: 'access-token',
    paymentMethod: 'kakaopay',
  });
  return { ...loaded, result };
}

test('검증된 같은 회차 상품 전체를 주문 한 번과 PortOne 결제 한 번으로 처리한다', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return jsonResponse(successfulRoundResponse);
  };
  const { result, paymentCalls } = createRoundHook();

  await result.requestPayment();

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://api.example.test/stores/store-1/orders');
  const body = JSON.parse(fetchCalls[0].init.body);
  assert.equal(body.roundId, 'round-1');
  assert.deepEqual(body.roundItems, [
    { roundItemId: 'round-item-1', quantity: 2 },
    { roundItemId: 'round-item-2', quantity: 1 },
  ]);
  assert.equal(body.productId, 'product-1');
  assert.equal(body.quantity, 2);
  assert.equal(body.saleType, 'normal');
  assert.equal(body.deliveryMethod, 'direct');
  assert.equal(Object.hasOwn(body, 'marketingConsent'), false);
  assert.match(body.clientOrderRequestId, /^[A-Za-z0-9:_-]{8,128}$/);
  assert.equal(paymentCalls.length, 1);
  assert.equal(paymentCalls[0].paymentId, 'order-1');
  assert.equal(paymentCalls[0].totalAmount, 69000);
});

test('회차 주문 요청사항은 있을 때만 주문 요청에 담는다', async () => {
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return jsonResponse(successfulRoundResponse);
  };

  for (const orderRequest of [
    { ...deliveryRequest, requestNote: '받는 분 김그린 / 선물 문구: 개업 축하' },
    deliveryRequest,
  ]) {
    const loaded = loadHook();
    // biome-ignore lint/correctness/useHookAtTopLevel: React를 모의한 훅 계약 단위 테스트다.
    const result = loaded.usePayment({
      storeId: 'store-1',
      orderRequest,
      roundItems: [firstRoundItem, secondRoundItem],
      accessToken: 'access-token',
      paymentMethod: 'kakaopay',
    });
    await result.requestPayment();
  }

  assert.equal(bodies[0].requestNote, '받는 분 김그린 / 선물 문구: 개업 축하');
  assert.equal(Object.hasOwn(bodies[1], 'requestNote'), false);
});

test('빈 배열·다른 회차 혼합·손상 항목은 주문 API 호출 전에 거부한다', async () => {
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return jsonResponse(successfulRoundResponse);
  };
  const invalidInputs = [
    [],
    [firstRoundItem, { ...secondRoundItem, roundId: 'round-2' }],
    [firstRoundItem, { ...secondRoundItem, quantity: 0 }],
    [firstRoundItem, { ...secondRoundItem, roundItemId: 'round-item-1' }],
    [firstRoundItem, { ...secondRoundItem, storeId: 'store-2' }],
    [firstRoundItem, { ...secondRoundItem, roundPrice: 1 }],
  ];

  for (const roundItems of invalidInputs) {
    const { result, paymentCalls, stateChanges } = createRoundHook(roundItems);
    await result.requestPayment();
    assert.equal(paymentCalls.length, 0);
    assert.equal(stateChanges.at(-1), 'error');
  }
  assert.equal(fetchCount, 0);
});

test('서버 주문 응답의 식별자·이름·금액이 손상되면 PortOne 결제를 시작하지 않는다', async () => {
  const brokenResponses = [
    { ...successfulRoundResponse, orderId: '' },
    { ...successfulRoundResponse, paymentId: 'another-payment' },
    {
      ...successfulRoundResponse,
      portonePaymentParams: { ...successfulRoundResponse.portonePaymentParams, name: '' },
    },
    {
      ...successfulRoundResponse,
      portonePaymentParams: {
        ...successfulRoundResponse.portonePaymentParams,
        paymentId: 'another-payment',
      },
    },
    {
      ...successfulRoundResponse,
      portonePaymentParams: { ...successfulRoundResponse.portonePaymentParams, amount: 1 },
    },
    { ...successfulRoundResponse, portonePaymentParams: null },
  ];

  for (const response of brokenResponses) {
    globalThis.fetch = async () => jsonResponse(response);
    const { result, paymentCalls, stateChanges } = createRoundHook();
    await result.requestPayment();
    assert.equal(paymentCalls.length, 0);
    assert.equal(stateChanges.at(-1), 'error');
  }
});

test('네트워크 오류 재시도에는 같은 clientOrderRequestId를 재사용한다', async () => {
  const requestBodies = [];
  let attempt = 0;
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    attempt += 1;
    if (attempt === 1) throw new Error('일시적인 네트워크 오류');
    return jsonResponse(successfulRoundResponse);
  };
  const { result, paymentCalls } = createRoundHook();

  await result.requestPayment();
  await result.requestPayment();

  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
  assert.equal(paymentCalls.length, 1);
});

test('회차 결제창 취소·실패(code 응답) 뒤 같은 내용으로 다시 결제하면 같은 clientOrderRequestId로 기존 주문을 이어 쓴다(C-02)', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    return jsonResponse(successfulRoundResponse);
  };
  const { result, paymentCalls, stateChanges } = createRoundHook(undefined, {
    paymentResponses: [{ code: 'FAILURE_TYPE_PG', message: '사용자가 결제를 취소했습니다.' }],
  });

  await result.requestPayment();
  assert.equal(stateChanges.at(-1), 'error');
  // PG 원문 메시지 대신 고객 문구를 오류로 남긴다.
  assert.ok(noticeMessages(stateChanges).includes('결제를 취소했어요. 다시 결제할 수 있어요.'));
  assert.ok(!noticeMessages(stateChanges).includes('사용자가 결제를 취소했습니다.'));
  // 고객이 결제창을 닫은 안내는 종류가 canceled다(화면이 중립 면으로 그린다).
  assert.equal(lastNoticeKind(stateChanges), 'canceled');
  await result.requestPayment();

  assert.equal(requestBodies.length, 2);
  // 시도마다 예약이 쌓이지 않게 같은 ID를 다시 보낸다. 끝난 시도는 API가 CHECKOUT_ATTEMPT_ENDED로 거절한다.
  assert.equal(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
  assert.equal(paymentCalls.length, 2);
  assert.equal(stateChanges.at(-1), 'done');
});

for (const code of [undefined, null]) {
  test(`결제창 성공 응답에 code 키가 ${code}로 들어 있어도 실패로 보지 않는다(FE-6)`, async () => {
    globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
    const { result, paymentCalls, stateChanges } = createRoundHook(undefined, {
      paymentResponses: [{ transactionType: 'PAYMENT', txId: 'tx-1', paymentId: 'order-1', code }],
    });

    await result.requestPayment();

    assert.equal(paymentCalls.length, 1);
    assert.equal(stateChanges.at(-1), 'done');
    assert.equal(lastNoticeKind(stateChanges), undefined);
  });
}

test('회차 결제창 취소 뒤 배송지·연락처·요청사항을 바꾸면 새 clientOrderRequestId로 주문한다(C-02)', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    return jsonResponse(successfulRoundResponse);
  };
  const first = loadHook({
    paymentResponses: [{ code: 'FAILURE_TYPE_PG', message: '사용자가 결제를 취소했습니다.' }],
  });
  await mountRoundPayment(first, { ...deliveryRequest, requestNote: '첫 요청' }).requestPayment();
  const second = loadHook({
    paymentResponses: [{ transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'order-1' }],
  });
  await mountRoundPayment(second, { ...deliveryRequest, requestNote: '바꾼 요청' }).requestPayment();

  assert.equal(requestBodies.length, 2);
  // 내용이 다르면 같은 ID를 쓰지 않는다(같은 ID에 다른 내용이면 API가 409로 거절한다).
  assert.notEqual(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
});

test('이전 결제 시도가 끝났다는 409(CHECKOUT_ATTEMPT_ENDED)를 받으면 새 ID로 한 번 다시 주문하고 결제창을 연다(C-02)', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    if (requestBodies.length === 2) {
      return jsonResponse(
        {
          statusCode: 409,
          code: 'CHECKOUT_ATTEMPT_ENDED',
          message: '이전 결제 시도가 끝나 새로 주문해야 합니다. 다시 결제해 주세요.',
        },
        false,
        409,
      );
    }
    return jsonResponse(successfulRoundResponse);
  };
  const { result, paymentCalls, stateChanges } = createRoundHook(undefined, {
    paymentResponses: [
      { code: 'FAILURE_TYPE_PG', message: '사용자가 결제를 취소했습니다.' },
      { transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'order-1' },
    ],
  });

  await result.requestPayment();
  await result.requestPayment();

  assert.equal(requestBodies.length, 3);
  // 두 번째 요청은 첫 시도와 같은 ID로 이어 쓰기를 시도하고, 거절되자 세 번째 요청이 새 ID로 주문한다.
  assert.equal(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
  assert.notEqual(requestBodies[1].clientOrderRequestId, requestBodies[2].clientOrderRequestId);
  assert.equal(paymentCalls.length, 2);
  assert.equal(stateChanges.at(-1), 'done');
  // 끝난 시도 거절 문구는 화면에 남지 않는다.
  assert.ok(!noticeMessages(stateChanges).some((message) => message.includes('이전 결제 시도')));
});

test('CHECKOUT_ATTEMPT_ENDED 뒤 다시 보낸 주문도 거절되면 더 반복하지 않고 오류를 보인다', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    return jsonResponse(
      { statusCode: 409, code: 'CHECKOUT_ATTEMPT_ENDED', message: '끝난 시도' },
      false,
      409,
    );
  };
  const { result, paymentCalls, stateChanges } = createRoundHook();

  await result.requestPayment();

  assert.equal(requestBodies.length, 2);
  assert.equal(paymentCalls.length, 0);
  assert.equal(stateChanges.at(-1), 'error');
});

test('이미 결제한 시도라는 409(CHECKOUT_ATTEMPT_PAID)를 받으면 자동으로 다시 주문하지 않고 이미 결제했다고 알린다', async () => {
  // API가 실제로 주는 코드와 문구를 읽는다.
  const api = await readFile(
    new URL('../../../api/src/orders/round-order-create.service.ts', import.meta.url),
    'utf8',
  );
  const code = api.match(/CHECKOUT_ATTEMPT_PAID_CODE = '([^']+)'/)?.[1];
  const message = api.match(/CHECKOUT_ATTEMPT_PAID_MESSAGE =\s*'([^']+)'/)?.[1];
  assert.equal(code, 'CHECKOUT_ATTEMPT_PAID');

  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    // 알린 뒤 그 주문을 읽어 결제가 확인된 것만 정리한다. 여기서는 읽지 못한 것으로 둔다.
    if (init.method !== 'POST') return jsonResponse({}, false, 500);
    requestBodies.push(JSON.parse(init.body));
    return jsonResponse({ statusCode: 409, code, message, orderId: 'order-1' }, false, 409);
  };
  const { result, paymentCalls, stateChanges } = createRoundHook();

  await result.requestPayment();

  assert.equal(requestBodies.length, 1);
  assert.equal(paymentCalls.length, 0);
  assert.equal(stateChanges.at(-1), 'idle');
  assert.deepEqual(stateChanges.find((change) => change?.itemIds), {
    orderIds: ['order-1'],
    itemIds: ['round-item-1', 'round-item-2'],
  });
});

test('서버가 4xx로 확정 거절하면 다음 시도는 새 clientOrderRequestId를 쓴다', async () => {
  for (const status of [400, 401, 403, 404, 409, 422]) {
    const requestBodies = [];
    let attempt = 0;
    globalThis.fetch = async (_url, init) => {
      requestBodies.push(JSON.parse(init.body));
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse(
          { message: '같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.' },
          false,
          status,
        );
      }
      return jsonResponse(successfulRoundResponse);
    };
    const { result, paymentCalls } = createRoundHook();

    await result.requestPayment();
    await result.requestPayment();

    assert.equal(requestBodies.length, 2);
    assert.notEqual(
      requestBodies[0].clientOrderRequestId,
      requestBodies[1].clientOrderRequestId,
      `${status} 거절 뒤에는 새 ID여야 한다`,
    );
    assert.equal(paymentCalls.length, 1);
  }
});

test('결제 안내 종류는 고객이 결제창을 닫은 경우만 canceled이고 그 밖의 실패·거절은 failed다', async () => {
  globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
  const cases = [
    [{ code: 'FAILURE_TYPE_PG', message: 'canceled', pgCode: 'PAY_PROCESS_CANCELED' }, 'canceled'],
    [{ code: 'FAILURE_TYPE_PG', message: '[PAY_PROCESS_CANCELED] 결제 취소' }, 'canceled'],
    // '취소'라는 글자가 있어도 고객이 닫지 않은 PG 실패는 문제 안내다.
    [{ code: 'FAILURE_TYPE_PG', message: '취소된 카드입니다' }, 'failed'],
    [{ code: 'FAILURE_TYPE_PG', message: '[PG_ERROR] 한도 초과' }, 'failed'],
  ];
  for (const [response, kind] of cases) {
    const { result, stateChanges } = createRoundHook(undefined, { paymentResponses: [response] });
    await result.requestPayment();
    assert.equal(stateChanges.at(-1), 'error');
    assert.equal(lastNoticeKind(stateChanges), kind, JSON.stringify(response));
  }

  // 주문 생성 거절·연결 실패는 결제창을 열기 전 실패라 언제나 failed다.
  globalThis.fetch = async () =>
    jsonResponse({ statusCode: 409, error: 'Conflict', message: '재고가 부족해요.' }, false, 409);
  const rejected = createRoundHook();
  await rejected.result.requestPayment();
  assert.equal(lastNoticeKind(rejected.stateChanges), 'failed');
  assert.deepEqual(noticeMessages(rejected.stateChanges), ['재고가 부족해요.']);

  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const offline = createRoundHook();
  await offline.result.requestPayment();
  assert.equal(lastNoticeKind(offline.stateChanges), 'failed');
});

test('회차 주문 마감 409 거절이면 마감을 알리고 결제창을 열지 않는다', async () => {
  for (const message of ['현재 주문 가능한 회차가 아닙니다.', '주문 마감된 회차입니다.']) {
    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return jsonResponse({ statusCode: 409, error: 'Conflict', message }, false, 409);
    };
    const { result, paymentCalls, stateChanges } = createRoundHook();

    await result.requestPayment();

    assert.equal(fetchCount, 1);
    assert.equal(paymentCalls.length, 0);
    // 마감 신호(true)를 올리고, 오류 문구는 API 원문 대신 고객 문구로 둔다.
    assert.ok(stateChanges.includes(true), message);
    assert.ok(noticeMessages(stateChanges).includes('이번 회차 주문이 마감됐어요.'));
    assert.ok(!noticeMessages(stateChanges).includes(message));
    assert.equal(stateChanges.at(-1), 'error');
  }
});

test('마감으로 거절된 뒤 다시 누르면 앞선 마감 신호를 지우고 새 응답을 기다린다', async () => {
  installEventWindow();
  let release = null;
  const reply = () =>
    jsonResponse({ message: '현재 주문 가능한 회차가 아닙니다.' }, false, 409);
  globalThis.fetch = async () => reply();
  const { load, mount } = createRenderer({
    '@/lib/portone-config': portoneConfigModule.exports,
    '@/hooks/useScreenGone': { useScreenGone: () => ({ current: false }) },
    '@portone/browser-sdk/v2': { requestPayment: async () => undefined },
  });
  const { usePayment } = load('@/hooks/usePayment');
  let payment;
  const view = mount(function Probe() {
    payment = usePayment({
      storeId: 'store-1',
      orderRequest: deliveryRequest,
      roundItems: [firstRoundItem],
      accessToken: 'access-token',
      paymentMethod: 'kakaopay',
    });
    return null;
  }, {});
  view.start();
  await payment.requestPayment();
  view.update({});
  assert.equal(payment.roundOrderClosed, true);

  // 신호가 그대로면 화면은 두 번째 거절을 알아채지 못해 회차를 새로 읽지 않는다.
  globalThis.fetch = () =>
    new Promise((resolve) => {
      release = () => resolve(reply());
    });
  const again = payment.requestPayment();
  view.update({});
  assert.equal(payment.roundOrderClosed, false);
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release();
  await again;
  view.update({});
  assert.equal(payment.roundOrderClosed, true);
});

test('회차 마감이 아닌 거절·단일 상품 주문의 409는 마감 신호를 올리지 않는다', async () => {
  globalThis.fetch = async () =>
    jsonResponse({ message: '이번 회차 배송지 한도가 마감되었습니다.' }, false, 409);
  const round = createRoundHook();
  await round.result.requestPayment();
  assert.ok(!round.stateChanges.includes(true));
  assert.ok(noticeMessages(round.stateChanges).includes('이번 회차 배송지 한도가 마감되었습니다.'));

  // 회차 상품 없이 주문하는 단일 상품 결제는 회차 마감 안내 대상이 아니다.
  globalThis.fetch = async () =>
    jsonResponse({ message: '현재 주문 가능한 회차가 아닙니다.' }, false, 409);
  const loaded = loadHook();
  const single = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: legacyOrderRequest,
    accessToken: 'access-token',
    paymentMethod: 'kakaopay',
  });
  await single.requestPayment();
  assert.ok(!loaded.stateChanges.includes(true));
  assert.equal(loaded.stateChanges.at(-1), 'error');
});

const HOLD_LIMIT_API_MESSAGE =
  '이전 결제 시도를 아직 처리하고 있어요. 잠시 후 다시 시도하거나 주문 내역을 확인해 주세요.';
const HOLD_LIMIT_CUSTOMER_MESSAGE =
  '결제를 마치지 않은 이전 결제 시도가 있어 지금은 결제할 수 없어요. 이전 결제 시도가 정리되면(최대 15분) 다시 결제할 수 있어요.';

test('회차 결제 예약 한도 409 거절이면 한도 신호와 기다릴 시간 안내를 보이고 결제창을 열지 않는다(C-02)', async () => {
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return jsonResponse(
      { statusCode: 409, error: 'Conflict', message: HOLD_LIMIT_API_MESSAGE },
      false,
      409,
    );
  };
  const { result, paymentCalls, stateChanges } = createRoundHook();

  await result.requestPayment();

  assert.equal(fetchCount, 1);
  assert.equal(paymentCalls.length, 0);
  // 시도 시작에 한도 신호를 내리고(false), 거절을 알아보면 올린다(true).
  assert.equal(stateChanges.indexOf(false) < stateChanges.indexOf(true), true);
  assert.ok(noticeMessages(stateChanges).includes(HOLD_LIMIT_CUSTOMER_MESSAGE));
  assert.ok(!noticeMessages(stateChanges).includes(HOLD_LIMIT_API_MESSAGE));
  // 회차 마감 안내와 섞지 않는다.
  assert.ok(!noticeMessages(stateChanges).includes('이번 회차 주문이 마감됐어요.'));
  assert.equal(stateChanges.at(-1), 'error');
});

test('예약 한도 거절은 아무것도 만들지 않았으므로 다음 시도는 새 clientOrderRequestId를 쓴다', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    if (requestBodies.length === 1) {
      return jsonResponse({ message: HOLD_LIMIT_API_MESSAGE }, false, 409);
    }
    return jsonResponse(successfulRoundResponse);
  };
  const { result, paymentCalls } = createRoundHook();

  await result.requestPayment();
  await result.requestPayment();

  assert.equal(requestBodies.length, 2);
  assert.notEqual(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
  assert.equal(paymentCalls.length, 1);
});

test('다른 409 거절·단일 상품 주문의 같은 문구는 예약 한도 신호를 올리지 않는다', async () => {
  globalThis.fetch = async () =>
    jsonResponse({ message: '이번 회차 배송지 한도가 마감되었습니다.' }, false, 409);
  const round = createRoundHook();
  await round.result.requestPayment();
  assert.ok(!round.stateChanges.includes(true));
  assert.ok(!noticeMessages(round.stateChanges).includes(HOLD_LIMIT_CUSTOMER_MESSAGE));

  globalThis.fetch = async () => jsonResponse({ message: HOLD_LIMIT_API_MESSAGE }, false, 409);
  const loaded = loadHook();
  const single = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: legacyOrderRequest,
    accessToken: 'access-token',
    paymentMethod: 'kakaopay',
  });
  await single.requestPayment();
  assert.ok(!loaded.stateChanges.includes(true));
  assert.ok(!noticeMessages(loaded.stateChanges).includes(HOLD_LIMIT_CUSTOMER_MESSAGE));
});

test('5xx·408·429·응답 손상처럼 처리 여부가 불확실하면 같은 clientOrderRequestId를 유지한다', async () => {
  const uncertainResponses = [
    jsonResponse({ message: '서버 오류' }, false, 500),
    jsonResponse({ message: '게이트웨이 시간 초과' }, false, 504),
    jsonResponse({ message: '요청 시간 초과' }, false, 408),
    jsonResponse({ message: '요청이 너무 많습니다' }, false, 429),
    jsonResponse({ ...successfulRoundResponse, orderId: '' }),
  ];
  for (const uncertain of uncertainResponses) {
    const requestBodies = [];
    let attempt = 0;
    globalThis.fetch = async (_url, init) => {
      requestBodies.push(JSON.parse(init.body));
      attempt += 1;
      return attempt === 1 ? uncertain : jsonResponse(successfulRoundResponse);
    };
    const { result } = createRoundHook();

    await result.requestPayment();
    await result.requestPayment();

    assert.equal(requestBodies.length, 2);
    assert.equal(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
  }
});

test('동시에 반복 클릭해도 주문과 결제는 한 번만 시작한다', async () => {
  let resolveFetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };
  const { result, paymentCalls } = createRoundHook();

  const first = result.requestPayment();
  const repeated = result.requestPayment();
  await settle();
  assert.equal(fetchCount, 1);

  resolveFetch(jsonResponse(successfulRoundResponse));
  await Promise.all([first, repeated]);
  assert.equal(paymentCalls.length, 1);
});

test('기존 단일 상품 usePayment 요청 계약을 보존한다', async () => {
  let requestBody;
  globalThis.fetch = async (_url, init) => {
    requestBody = JSON.parse(init.body);
    return jsonResponse({
      orderId: 'legacy-order',
      portonePaymentParams: {
        name: '기존 상품',
        amount: 25000,
        buyerName: '구매자',
      },
    });
  };
  const loaded = loadHook();
  const result = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: legacyOrderRequest,
    accessToken: 'access-token',
    paymentMethod: 'naverpay',
  });

  await result.requestPayment();

  assert.deepEqual(
    { ...requestBody, clientOrderRequestId: undefined },
    { ...legacyOrderRequest, clientOrderRequestId: undefined },
  );
  assert.match(requestBody.clientOrderRequestId, /^[A-Za-z0-9:_-]{8,128}$/);
  assert.equal(loaded.paymentCalls.length, 1);
  assert.equal(loaded.paymentCalls[0].paymentId, 'legacy-order');
  assert.equal(loaded.paymentCalls[0].channelKey, 'naver-channel');
  assert.equal(loaded.paymentCalls[0].payMethod, 'EASY_PAY');
  assert.deepEqual(loaded.paymentCalls[0].easyPay, { easyPayProvider: 'NAVERPAY' });
  assert.equal('customer' in loaded.paymentCalls[0], false);
});

test('회차가 아닌 주문은 결제창 취소 뒤 예전처럼 새 clientOrderRequestId로 주문한다', async () => {
  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    requestBodies.push(JSON.parse(init.body));
    return jsonResponse({
      orderId: 'legacy-order',
      portonePaymentParams: { name: '단일 상품', amount: 10000, buyerName: '구매자' },
    });
  };
  const loaded = loadHook({
    paymentResponses: [
      { code: 'FAILURE_TYPE_PG', message: '사용자가 결제를 취소했습니다.' },
      { transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'legacy-order' },
    ],
  });
  const result = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: legacyOrderRequest,
    accessToken: 'access-token',
    paymentMethod: 'kakaopay',
  });

  await result.requestPayment();
  await result.requestPayment();

  assert.equal(requestBodies.length, 2);
  assert.notEqual(requestBodies[0].clientOrderRequestId, requestBodies[1].clientOrderRequestId);
});

test('카드 결제는 카드 채널로 CARD 결제창을 열고 구매자 이름·전화를 넘긴다', async () => {
  globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
  const loaded = loadHook();
  const result = loaded.usePayment({
    storeId: 'store-1',
    orderRequest: deliveryRequest,
    roundItems: [firstRoundItem, secondRoundItem],
    accessToken: 'access-token',
    paymentMethod: 'card',
    buyer: { name: '김그린', phone: deliveryRequest.deliveryPhone },
  });

  await result.requestPayment();

  assert.equal(loaded.paymentCalls.length, 1);
  const call = loaded.paymentCalls[0];
  assert.equal(call.channelKey, 'card-channel');
  assert.equal(call.payMethod, 'CARD');
  assert.equal('easyPay' in call, false);
  assert.deepEqual(call.customer, { fullName: '김그린', phoneNumber: '01012345678' });
  assert.equal(call.paymentId, 'order-1');
  assert.equal(call.totalAmount, 69000);
});

function installBrowser() {
  const values = new Map();
  const sessionStorage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  globalThis.window = {
    location: {
      origin: 'https://shop.example',
      pathname: '/checkout',
      search: '?from=cart',
    },
    sessionStorage,
  };
  return {
    values,
    sessionStorage,
    restore() {
      delete globalThis.window;
    },
  };
}

function mountRoundPayment(loaded, orderRequest = deliveryRequest) {
  // biome-ignore lint/correctness/useHookAtTopLevel: React를 모의한 훅 계약 단위 테스트다.
  return loaded.usePayment({
    storeId: 'store-1',
    orderRequest,
    roundItems: [firstRoundItem, secondRoundItem],
    accessToken: 'access-token',
    paymentMethod: 'kakaopay',
  });
}

const leaveForRedirect = () => new Promise(() => {});
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('브라우저에서는 현재 origin 기준 redirectUrl을 넘기고 PC Promise 흐름은 그대로 완료한다', async () => {
  const browser = installBrowser();
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse(successfulRoundResponse);
    };
    let pendingDuringPayment = null;
    const loaded = loadHook({
      onPayment: () => {
        pendingDuringPayment = browser.values.get(PENDING_ORDER_PAYMENT_STORAGE_KEY);
        return { transactionType: 'PAYMENT', txId: 'tx-1', paymentId: 'order-1' };
      },
    });
    const result = mountRoundPayment(loaded, {
      ...deliveryRequest,
      requestNote: '문 앞에 놓아 주세요',
    });

    await result.requestPayment();

    assert.equal(bodies[0].requestNote, '문 앞에 놓아 주세요');
    assert.equal(loaded.paymentCalls[0].redirectUrl, 'https://shop.example/order/success');
    assert.equal(Object.hasOwn(loaded.paymentCalls[0], 'forceRedirect'), false);
    const pending = JSON.parse(pendingDuringPayment)[0];
    assert.equal(pending.paymentId, 'order-1');
    assert.deepEqual(pending.lines, PAID_LINES);
    assert.equal(pending.retryPath, '/checkout?from=cart');
    // 이 결제의 시도 ID는 남기고(자기 시도 기록만 지우려고), 연락처·요청사항은 복귀용 기록에 남기지 않는다.
    assert.equal(pending.attemptId, bodies[0].clientOrderRequestId);
    assert.equal(pendingDuringPayment.includes('010-1234-5678'), false);
    assert.equal(pendingDuringPayment.includes('문 앞에'), false);
    // Promise로 끝났으므로 복귀용 기록은 지운다.
    assert.equal(browser.values.has(PENDING_ORDER_PAYMENT_STORAGE_KEY), false);
    assert.equal(loaded.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

test('모바일 리다이렉트 뒤 실패·취소로 돌아와 다시 결제하면 새 clientOrderRequestId로 주문한다', async () => {
  const browser = installBrowser();
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse(successfulRoundResponse);
    };
    // 1) 모바일: 결제사로 이동하면 Promise는 끝나지 않고 페이지가 사라진다.
    const leaving = loadHook({ onPayment: leaveForRedirect });
    void mountRoundPayment(leaving, {
      ...deliveryRequest,
      requestNote: '첫 요청',
    }).requestPayment();
    await settle();
    assert.equal(leaving.paymentCalls.length, 1);
    assert.equal(bodies[0].requestNote, '첫 요청');
    assert.ok(browser.values.has(PENDING_ORDER_PAYMENT_STORAGE_KEY));

    // 2) code 쿼리로 복귀: 실패로 해석하고 재시도 경로만 준다(장바구니 정리 없음).
    const returned = resolveOrderPaymentReturn(
      parsePaymentRedirectResult(
        new URLSearchParams('paymentId=order-1&code=FAILURE_TYPE_PG&message=취소'),
      ),
      findPendingOrderPayment(browser.sessionStorage, null, Date.now()),
    );
    assert.deepEqual(returned, {
      kind: 'failure',
      message: '취소',
      retryPath: '/checkout?from=cart',
    });

    // 3) 새로 로드된 체크아웃에서 내용을 바꿔 다시 결제해도 새 ID라
    //    409(같은 결제 시도 ID에 다른 주문 내용)가 나지 않는다.
    const reloaded = loadHook({
      onPayment: () => ({ transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'order-1' }),
    });
    await mountRoundPayment(reloaded, {
      ...deliveryRequest,
      deliveryPhone: '010-9999-0000',
      requestNote: '바꾼 요청',
    }).requestPayment();

    assert.equal(bodies.length, 2);
    assert.notEqual(bodies[0].clientOrderRequestId, bodies[1].clientOrderRequestId);
    assert.equal(bodies[1].requestNote, '바꾼 요청');
    assert.equal(reloaded.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

test('모바일 결제사에서 취소하고 돌아와 같은 내용으로 다시 결제하면 이 탭에 남긴 같은 clientOrderRequestId를 쓰고 완료 뒤 지운다(C-02)', async () => {
  const browser = installBrowser();
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse(successfulRoundResponse);
    };
    const leaving = loadHook({ onPayment: leaveForRedirect });
    void mountRoundPayment(leaving).requestPayment();
    await settle();
    assert.ok(browser.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY));

    // 복귀 뒤 새로 로드된 화면(새 훅)에서 같은 내용으로 다시 결제한다.
    const reloaded = loadHook({
      onPayment: () => ({ transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'order-1' }),
    });
    await mountRoundPayment(reloaded).requestPayment();

    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].clientOrderRequestId, bodies[1].clientOrderRequestId);
    assert.equal(reloaded.stateChanges.at(-1), 'done');
    // 결제가 끝나면 남긴 결제 시도 ID를 지운다.
    assert.ok(!browser.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY));
  } finally {
    browser.restore();
  }
});

test('모바일 리다이렉트 성공 쿼리는 서버 조회 대상 주문 ID와 남은 상품 수만 넘기고, 산 줄은 기록에 남긴다', async () => {
  const browser = installBrowser();
  try {
    globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
    const leaving = loadHook({ onPayment: leaveForRedirect });
    void mountRoundPayment(leaving).requestPayment();
    await settle();

    const returned = resolveOrderPaymentReturn(
      parsePaymentRedirectResult(
        new URLSearchParams('paymentId=order-1&transactionType=PAYMENT&txId=tx-1'),
      ),
      findPendingOrderPayment(browser.sessionStorage, null, Date.now()),
    );
    assert.deepEqual(returned, {
      kind: 'confirm',
      orderId: 'order-1',
      unpaidItemCount: 0,
    });
    assert.deepEqual(findPendingOrderPayment(browser.sessionStorage, null, Date.now()).lines, PAID_LINES);
    // 성공 쿼리만으로 'done'이 되지 않는다(주문 완료 화면이 서버 상태 조회로 확정).
    assert.notEqual(leaving.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

test('브라우저 밖(origin 없음)에서는 redirectUrl 없이 기존 Promise 계약을 유지한다', async () => {
  globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
  const { result, paymentCalls } = createRoundHook();
  await result.requestPayment();
  assert.equal(Object.hasOwn(paymentCalls[0], 'redirectUrl'), false);
});

/** addEventListener만 흉내 낸 window. 등록된 이탈·복귀 처리기를 직접 부른다. */
function installEventWindow() {
  const browser = installBrowser();
  const listeners = new Map();
  globalThis.window.addEventListener = (type, listener) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  };
  globalThis.window.removeEventListener = (type, listener) => {
    listeners.set(
      type,
      (listeners.get(type) ?? []).filter((candidate) => candidate !== listener),
    );
  };
  const dispatch = (type, init = {}) => {
    const event = {
      type,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...init,
    };
    for (const listener of listeners.get(type) ?? []) listener(event);
    return event;
  };
  return { ...browser, dispatch };
}

test('결제사 이동(paying)에서는 이탈 확인창을 띄우지 않고, 주문 생성 중에는 띄운다', async () => {
  const browser = installEventWindow();
  try {
    let creatingWarned = null;
    globalThis.fetch = async () => {
      creatingWarned = browser.dispatch('beforeunload').defaultPrevented;
      return jsonResponse(successfulRoundResponse);
    };
    let payingWarned = null;
    const loaded = loadHook({
      // 모바일 결제창은 requestPayment 안에서 곧바로 같은 탭 이동을 시작한다(렌더 전).
      onPayment: () => {
        payingWarned = browser.dispatch('beforeunload').defaultPrevented;
        return new Promise(() => {});
      },
    });
    const result = mountRoundPayment(loaded);
    for (const effect of loaded.effects) effect();

    void result.requestPayment();
    await settle();

    assert.equal(creatingWarned, true);
    assert.equal(payingWarned, false);
  } finally {
    browser.restore();
  }
});

test('결제사 화면에서 뒤로 와 페이지가 복원되면 결제 전 상태로 돌아가 같은 결제 시도 ID로 다시 결제한다(C-02)', async () => {
  const browser = installEventWindow();
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse(successfulRoundResponse);
    };
    let resolveFirstPayment;
    let paymentCount = 0;
    const loaded = loadHook({
      onPayment: () => {
        paymentCount += 1;
        if (paymentCount === 1) {
          // 결제사로 이동해 끝나지 않는 결제창(뒤로 와도 Promise가 남는다).
          return new Promise((resolve) => {
            resolveFirstPayment = resolve;
          });
        }
        return { transactionType: 'PAYMENT', txId: 'tx-2', paymentId: 'order-1' };
      },
    });
    const result = mountRoundPayment(loaded);
    for (const effect of loaded.effects) effect();

    void result.requestPayment();
    await settle();
    assert.equal(loaded.stateChanges.at(-1), 'paying');

    // 새로 로드가 아닌 일반 표시(persisted=false)는 그대로 둔다.
    browser.dispatch('pageshow', { persisted: false });
    assert.equal(loaded.stateChanges.at(-1), 'paying');

    browser.dispatch('pageshow', { persisted: true });
    assert.equal(loaded.stateChanges.at(-1), null);
    assert.ok(loaded.stateChanges.slice(-2).includes('idle'));

    await result.requestPayment();
    assert.equal(loaded.paymentCalls.length, 2);
    assert.equal(bodies.length, 2);
    // 회차 주문은 내용이 같으면 같은 ID로 기존 주문·예약을 이어 쓴다(C-02).
    assert.equal(bodies[0].clientOrderRequestId, bodies[1].clientOrderRequestId);
    assert.equal(loaded.stateChanges.at(-1), 'done');

    // 늦게 끝난 이전 결제창 결과는 화면 상태를 바꾸지 않는다.
    const changesBefore = loaded.stateChanges.length;
    resolveFirstPayment({ code: 'FAILURE_TYPE_PG', message: '취소' });
    await settle();
    assert.equal(loaded.stateChanges.length, changesBefore);
  } finally {
    browser.restore();
  }
});

test('같은 탭 복귀 뒤 새 결제의 복귀 기록은 늦게 끝난 이전 결제창이 지우지 않는다', async () => {
  const browser = installEventWindow();
  try {
    let orderCount = 0;
    globalThis.fetch = async () => {
      orderCount += 1;
      return jsonResponse({ ...successfulRoundResponse, orderId: `order-${orderCount}` });
    };
    let resolveFirstPayment;
    let paymentCount = 0;
    const loaded = loadHook({
      onPayment: () => {
        paymentCount += 1;
        if (paymentCount === 1) {
          // 결제사로 이동했다가 뒤로 와도 끝나지 않고 남는 이전 결제창.
          return new Promise((resolve) => {
            resolveFirstPayment = resolve;
          });
        }
        // 새 결제는 모바일처럼 결제사로 이동해 이 화면에서는 끝나지 않는다.
        return leaveForRedirect();
      },
    });
    const result = mountRoundPayment(loaded);
    for (const effect of loaded.effects) effect();

    void result.requestPayment();
    await settle();
    browser.dispatch('pageshow', { persisted: true });

    void result.requestPayment();
    await settle();
    assert.equal(loaded.paymentCalls.length, 2);
    assert.equal(loaded.paymentCalls[1].paymentId, 'order-2');

    // 이전 결제창이 늦게 끝나도 새 결제의 복귀 기록(재시도 경로·장바구니 정리)은 남는다.
    resolveFirstPayment({ code: 'FAILURE_TYPE_PG', message: '취소' });
    await settle();
    const pending = findPendingOrderPayment(browser.sessionStorage, null, Date.now());
    assert.equal(pending?.paymentId, 'order-2');
    assert.deepEqual(pending.lines, PAID_LINES);
    assert.equal(pending.retryPath, '/checkout?from=cart');
  } finally {
    browser.restore();
  }
});

/** 화면이 붙을 때처럼 모은 effect를 모두 돌리고, 화면이 사라질 때 부를 정리 함수를 돌려준다. */
function mountEffects(loaded) {
  const cleanups = loaded.effects.map((effect) => effect());
  return () => {
    for (const cleanup of cleanups) cleanup?.();
  };
}

/** 이행 시점을 테스트가 정하는 Promise. */
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('주문 응답을 기다리는 사이 화면을 떠나면 결제창을 열지 않고 복귀 기록도 남기지 않는다', async () => {
  const browser = installEventWindow();
  try {
    const order = deferred();
    globalThis.fetch = () => order.promise;
    const loaded = loadHook({ onPayment: () => ({ transactionType: 'PAYMENT' }) });
    const result = mountRoundPayment(loaded);
    const unmount = mountEffects(loaded);

    const payment = result.requestPayment();
    await settle();
    unmount();
    order.resolve(jsonResponse(successfulRoundResponse));
    await payment;

    assert.equal(loaded.paymentCalls.length, 0);
    assert.equal(findPendingOrderPayment(browser.sessionStorage, null, Date.now()), null);
    assert.ok(!loaded.stateChanges.includes('done'));
  } finally {
    browser.restore();
  }
});

test('떠난 뒤 돌아와 다시 결제하면 같은 결제 시도 ID로 이어 써 주문이 하나로 남는다', async () => {
  const browser = installEventWindow();
  try {
    const bodies = [];
    const firstOrder = deferred();
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) await firstOrder.promise;
      return jsonResponse(successfulRoundResponse);
    };
    const left = loadHook({ onPayment: () => ({ transactionType: 'PAYMENT' }) });
    const leftResult = mountRoundPayment(left);
    const unmount = mountEffects(left);
    const leftPayment = leftResult.requestPayment();
    await settle();
    unmount();
    firstOrder.resolve();
    await leftPayment;

    const returned = loadHook({ onPayment: () => ({ transactionType: 'PAYMENT' }) });
    const returnedResult = mountRoundPayment(returned);
    mountEffects(returned);
    await returnedResult.requestPayment();

    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].clientOrderRequestId, bodies[0].clientOrderRequestId);
    assert.equal(left.paymentCalls.length + returned.paymentCalls.length, 1);
    assert.equal(returned.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

test('끝난 결제 시도 거절을 받았을 때 이미 떠난 화면이면 새 주문을 만들지 않는다', async () => {
  const browser = installEventWindow();
  try {
    const rejection = deferred();
    let orderCount = 0;
    globalThis.fetch = async () => {
      orderCount += 1;
      if (orderCount > 1) return jsonResponse(successfulRoundResponse);
      await rejection.promise;
      return jsonResponse({ code: 'CHECKOUT_ATTEMPT_ENDED' }, false, 409);
    };
    const loaded = loadHook({ onPayment: () => ({ transactionType: 'PAYMENT' }) });
    const result = mountRoundPayment(loaded);
    const unmount = mountEffects(loaded);

    const payment = result.requestPayment();
    await settle();
    unmount();
    rejection.resolve();
    await payment;

    assert.equal(orderCount, 1);
    assert.equal(loaded.paymentCalls.length, 0);
  } finally {
    browser.restore();
  }
});

test('StrictMode처럼 effect가 붙임→정리→붙임으로 두 번 돌아도 정상 결제는 결제창을 한 번 열고 끝난다', async () => {
  const browser = installEventWindow();
  try {
    globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
    const loaded = loadHook({ onPayment: () => ({ transactionType: 'PAYMENT' }) });
    const result = mountRoundPayment(loaded);
    mountEffects(loaded)();
    mountEffects(loaded);

    await result.requestPayment();

    assert.equal(loaded.paymentCalls.length, 1);
    assert.equal(loaded.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

const thirdRoundItem = { ...firstRoundItem, productId: 'product-3', roundItemId: 'round-item-3' };
const CART_KEY = 'greenhub_cart';
const DRAFT_KEY = 'greenhub_checkout_draft';
const draftOf = (items) =>
  JSON.stringify({ version: 2, cartKey: checkoutDraftModule.checkoutDraftCartKey(items) });

/** 장바구니(localStorage)와 결제 상품·입력값(sessionStorage)을 채운 브라우저. */
function installCheckoutBrowser(cart) {
  const browser = installEventWindow();
  const local = new Map([[CART_KEY, JSON.stringify(cart)]]);
  globalThis.localStorage = {
    getItem: (key) => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, value),
    removeItem: (key) => local.delete(key),
  };
  const paidItems = [firstRoundItem, secondRoundItem];
  browser.values.set('checkout_cart', JSON.stringify(paidItems));
  browser.values.set(DRAFT_KEY, draftOf(paidItems));
  const idsOf = (raw) => JSON.parse(raw ?? '[]').map((item) => item.roundItemId);
  return {
    ...browser,
    setCart: (items) => local.set(CART_KEY, JSON.stringify(items)),
    cartIds: () => idsOf(local.get(CART_KEY)),
    checkoutIds: () => idsOf(browser.values.get('checkout_cart')),
    restore() {
      browser.restore();
      delete globalThis.localStorage;
    },
  };
}

/** 결제창을 열어 둔 채 화면을 떠난 상태까지 만든다. finish(응답)로 결제창을 끝낸다. */
async function leaveWithOpenWindow() {
  globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
  const paymentWindow = deferred();
  const loaded = loadHook({ onPayment: () => paymentWindow.promise });
  const result = mountRoundPayment(loaded);
  const unmount = mountEffects(loaded);
  const payment = result.requestPayment();
  await settle();
  assert.equal(loaded.paymentCalls.length, 1);
  unmount();
  return async (response) => {
    paymentWindow.resolve(response);
    await payment;
  };
}
const paidResponse = { transactionType: 'PAYMENT', txId: 'tx-1', paymentId: 'order-1' };

test('결제창이 열린 뒤 떠나도 결제가 성공하면 결제한 회차 상품만 정리하고 그사이 담은 상품은 남긴다', async () => {
  const browser = installCheckoutBrowser([firstRoundItem, secondRoundItem]);
  try {
    const finish = await leaveWithOpenWindow();
    // 결제하는 사이 다른 탭에서 담았다.
    browser.setCart([firstRoundItem, secondRoundItem, thirdRoundItem]);
    await finish(paidResponse);

    assert.deepEqual(browser.cartIds(), ['round-item-3']);
    assert.equal(browser.values.has('checkout_cart'), false);
    assert.equal(browser.values.has(DRAFT_KEY), false);
    assert.equal(browser.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY), false);
  } finally {
    browser.restore();
  }
});

test('떠난 뒤 다른 상품의 결제를 시작했으면 늦게 끝난 결제가 그 결제 상품·입력값·시도 기록을 지우지 않는다', async () => {
  const browser = installCheckoutBrowser([firstRoundItem, secondRoundItem, thirdRoundItem]);
  try {
    const finish = await leaveWithOpenWindow();
    const otherAttempt = JSON.stringify({ id: 'other', fingerprint: 'f', savedAt: Date.now() });
    // 새 결제 시작(lib/checkout-start startCheckout).
    globalThis.sessionStorage = browser.sessionStorage;
    loadSource('@/lib/checkout-start').startCheckout([thirdRoundItem]);
    delete globalThis.sessionStorage;
    browser.values.set(DRAFT_KEY, draftOf([thirdRoundItem]));
    browser.values.set(CHECKOUT_ATTEMPT_STORAGE_KEY, otherAttempt);
    await finish(paidResponse);

    assert.deepEqual(browser.cartIds(), ['round-item-3']);
    assert.deepEqual(browser.checkoutIds(), ['round-item-3']);
    assert.equal(browser.values.get(DRAFT_KEY), draftOf([thirdRoundItem]));
    assert.equal(browser.values.get(CHECKOUT_ATTEMPT_STORAGE_KEY), otherAttempt);
  } finally {
    browser.restore();
  }
});

for (const [name, response] of [
  ['취소', { code: 'FAILURE_TYPE_PG', message: '사용자가 결제를 취소하였습니다.' }],
  ['실패', { code: 'FAILURE_TYPE_PG', message: '[PG_ERROR] 한도 초과' }],
  ['응답 없음(결과를 모름)', undefined],
  ['결제창 오류(결과를 모름)', Promise.reject(new Error('window'))],
]) {
  if (response instanceof Promise) response.catch(() => {});
  test(`결제창 ${name}이면 떠났든 머물렀든 장바구니·결제 상품·입력값·시도 기록을 그대로 둔다`, async () => {
    for (const stay of [false, true]) {
      const browser = installCheckoutBrowser([firstRoundItem, secondRoundItem]);
      try {
        if (stay) {
          globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
          const loaded = loadHook({ onPayment: () => response });
          await mountRoundPayment(loaded).requestPayment();
          assert.equal(loaded.paymentCalls.length, 1);
        } else {
          await (await leaveWithOpenWindow())(response);
        }
        assert.deepEqual(browser.cartIds(), ['round-item-1', 'round-item-2']);
        assert.deepEqual(browser.checkoutIds(), ['round-item-1', 'round-item-2']);
        assert.ok(browser.values.has(DRAFT_KEY));
        assert.ok(browser.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY));
      } finally {
        browser.restore();
      }
    }
  });
}

test('머무른 화면은 정리한 뒤 완료 상태가 되고, 두 번 정리해도 결과가 같다', async () => {
  const browser = installCheckoutBrowser([firstRoundItem, secondRoundItem, thirdRoundItem]);
  try {
    globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
    const loaded = loadHook({ onPayment: () => paidResponse });
    await mountRoundPayment(loaded).requestPayment();
    assert.equal(loaded.stateChanges.at(-1), 'done');
    const after = () => [browser.cartIds(), [...browser.values.keys()].sort()];
    const once = after();
    assert.deepEqual(once[0], ['round-item-3']);
    paidCleanupModule.settlePaidPurchase(
      { orderId: 'order-1', attemptId: null, lines: PAID_LINES },
      true,
    );
    assert.deepEqual(after(), once);
  } finally {
    browser.restore();
  }
});

test('저장소가 막혀 정리하지 못해도 결제 완료는 막지 않는다', async () => {
  const browser = installCheckoutBrowser([firstRoundItem, secondRoundItem]);
  try {
    const blocked = () => {
      throw new Error('blocked');
    };
    globalThis.localStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };
    browser.sessionStorage.getItem = blocked;
    browser.sessionStorage.setItem = blocked;
    browser.sessionStorage.removeItem = blocked;
    globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
    const loaded = loadHook({ onPayment: () => paidResponse });
    await mountRoundPayment(loaded).requestPayment();
    assert.equal(loaded.stateChanges.at(-1), 'done');
  } finally {
    browser.restore();
  }
});

test('결제 설정·연결 실패·주문 응답 손상은 원문 대신 해요체 고객 문구로 보인다', async () => {
  // 결제 설정이 없으면 주문을 만들지 않고 결제를 시작할 수 없다고 안내한다.
  const savedStoreId = process.env.NEXT_PUBLIC_PORTONE_STORE_ID;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return jsonResponse(successfulRoundResponse);
  };
  delete process.env.NEXT_PUBLIC_PORTONE_STORE_ID;
  try {
    const { result, stateChanges } = createRoundHook();
    await result.requestPayment();
    assert.equal(fetchCount, 0);
    assert.ok(noticeMessages(stateChanges).includes('지금은 결제를 시작할 수 없어요. 잠시 후 다시 시도해 주세요.'));
    assert.ok(!noticeMessages(stateChanges).includes('결제 설정을 확인할 수 없어요.'));
  } finally {
    if (savedStoreId === undefined) delete process.env.NEXT_PUBLIC_PORTONE_STORE_ID;
    else process.env.NEXT_PUBLIC_PORTONE_STORE_ID = savedStoreId;
  }

  // 연결 실패는 브라우저 원문("Failed to fetch") 대신 연결 안내를 보인다.
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const offline = createRoundHook();
  await offline.result.requestPayment();
  assert.ok(noticeMessages(offline.stateChanges).includes('연결이 불안정해요. 잠시 후 다시 시도해 주세요.'));
  assert.ok(!noticeMessages(offline.stateChanges).includes('Failed to fetch'));

  // API가 안내 문구 없이 거절하면 일반 주문 실패 안내를 보인다.
  globalThis.fetch = async () => jsonResponse({}, false, 400);
  const rejected = createRoundHook();
  await rejected.result.requestPayment();
  assert.ok(noticeMessages(rejected.stateChanges).includes('주문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.'));

  // 결제 금액이 화면과 다르면 서버 같은 내부 말 없이 상품·금액 확인을 안내한다.
  globalThis.fetch = async () =>
    jsonResponse({
      ...successfulRoundResponse,
      portonePaymentParams: { ...successfulRoundResponse.portonePaymentParams, amount: 1 },
    });
  const mismatch = createRoundHook();
  await mismatch.result.requestPayment();
  assert.equal(mismatch.paymentCalls.length, 0);
  assert.ok(
    noticeMessages(mismatch.stateChanges).includes(
      '결제 금액이 화면과 달라 결제를 시작하지 않았어요. 상품과 금액을 다시 확인해 주세요.',
    ),
  );
});

test('결제 훅이 화면에 내는 문구에 합니다체·서버·영문 원문이 남지 않는다', () => {
  const messages = [...source.matchAll(/new CheckoutMessageError\(\s*'([^']*)'/g)].map((match) => match[1]);
  const constants = [...source.matchAll(/_MESSAGE =\s*'([^']*)'/g)].map((match) => match[1]);
  assert.ok(messages.length >= 4);
  assert.ok(constants.length >= 2);
  for (const message of [...messages, ...constants]) {
    assert.doesNotMatch(message, /니다|서버|[A-Za-z]/, message);
  }
  assert.doesNotMatch(source, /'주문 생성 실패'|'오류가 발생했습니다\.'/);
});

test('결제 모듈은 화면이 열릴 때 미리 받고, 받지 못하면 주문을 만들지 않고 다시 누르라고 안내한다', async () => {
  let loads = 0;
  let broken = true;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return jsonResponse(successfulRoundResponse);
  };
  const browser = installBrowser();
  Object.assign(globalThis.window, { addEventListener() {}, removeEventListener() {} });
  try {
    const { result, stateChanges, effects, paymentCalls } = createRoundHook(undefined, {
      onLoadModule: () => {
        loads += 1;
        if (broken) {
          throw new Error('Loading chunk 1970 failed. (error: https://shop.test/chunks/1970.js)');
        }
      },
    });
    for (const effect of effects) effect();
    await settle();
    assert.equal(loads, 1);
    assert.deepEqual(noticeMessages(stateChanges), []);

    await result.requestPayment();
    assert.equal(fetchCount, 0);
    assert.deepEqual(noticeMessages(stateChanges), ['결제창을 열지 못했어요. 다시 눌러 주세요.']);

    // 다시 누르면 모듈을 다시 받아 이어 간다.
    broken = false;
    await result.requestPayment();
    assert.equal(fetchCount, 1);
    assert.equal(paymentCalls.length, 1);
  } finally {
    browser.restore();
  }
});

test('결제창이 원문 오류로 멈추거나 입력 검증 목록으로 거절되면 원문 대신 정한 문구를 보인다', async () => {
  globalThis.fetch = async () => jsonResponse(successfulRoundResponse);
  const crashed = createRoundHook(undefined, {
    onPayment: () => {
      throw new Error('5 NOT_FOUND: {"code":"x"}');
    },
  });
  await crashed.result.requestPayment();
  assert.deepEqual(noticeMessages(crashed.stateChanges), [
    '결제창을 열지 못했어요. 다시 눌러 주세요.',
  ]);

  globalThis.fetch = async () =>
    jsonResponse({ message: ['addressDetail must be shorter than or equal to 100'] }, false, 400);
  const rejected = createRoundHook();
  await rejected.result.requestPayment();
  assert.deepEqual(noticeMessages(rejected.stateChanges), [
    '주문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  ]);
});
