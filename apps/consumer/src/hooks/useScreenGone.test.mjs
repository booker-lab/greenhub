import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../test-support/load-source.mjs';

// 떠난 화면이 결제창을 열지 않는지, 화면 파일의 결제 처리 함수를 그대로 떼어 실행해 확인한다.
// 회차 결제(usePayment)는 usePayment.test.mjs가 맡고, 여기서는 예전 장바구니 결제·이어서 결제·재배송비를 본다.

const loadSource = createSourceLoader();
const { CHECKOUT_ALREADY_PAID_MESSAGE, readCheckoutAttemptPaidRejection } =
  loadSource('@/lib/checkout-attempt');
const { purchaseLinesOfOrder } = loadSource('@/lib/checkout-purchase');
const { randomUuid } = loadSource('@/lib/random-uuid');

const checkoutSource = await readFile(new URL('../app/checkout/page.tsx', import.meta.url), 'utf8');
const orderDetailSource = await readFile(
  new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
  'utf8',
);

function sliceSource(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `${start} 구간을 찾지 못했어요`);
  return source.slice(from, to);
}

/** 함수 선언 하나를 주어진 이름들만 보이는 곳에서 실행할 수 있게 만든다. */
function loadHandler(handlerSource, name, scope) {
  const compiled = ts.transpileModule(handlerSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(scope), `${compiled}\nreturn ${name};`)(
    ...Object.values(scope),
  );
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const jsonResponse = (body, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

/** 세 결제 처리가 함께 쓰는 대역. 결제창 호출과 복귀 기록 저장을 센다. */
function paymentScope(overrides, onPayment = () => ({ transactionType: 'PAYMENT' })) {
  const paymentCalls = [];
  const savedPending = [];
  return {
    paymentCalls,
    savedPending,
    scope: {
      require: () => ({
        requestPayment: async (parameters) => {
          paymentCalls.push(parameters);
          return onPayment();
        },
      }),
      screenGone: { current: false },
      // 뒤로 와 복원된 적이 없는 화면(복원은 _client.command.test.mjs가 본다).
      paymentPhase: { current: 'idle' },
      paymentGeneration: { current: 0 },
      session: { user: { accessToken: 'token', name: '손님' } },
      API_URL: 'https://api.example.test',
      randomUuid,
      readPortonePaymentConfiguration: () => ({
        portoneStoreId: 'store',
        channelKey: 'channel',
        paymentMethod: 'kakaopay',
      }),
      readBrowserPaymentContext: () => null,
      buildPaymentRedirectUrl: () => null,
      buildPortonePayMethodRequest: () => ({}),
      createPendingOrderPayment: (value) => value,
      savePendingOrderPayment: (_storage, value) => savedPending.push(value),
      clearOwnPendingOrderPayment: () => {},
      attachCheckoutOrder: () => {},
      currentCheckoutStart: () => ({ id: 'start' }),
      purchaseLinesOfOrder,
      CHECKOUT_ALREADY_PAID_MESSAGE,
      readCheckoutAttemptPaidRejection,
      isCheckoutAttemptEndedRejection: () => false,
      isPaymentWindowFailure: (response) => response?.code != null,
      isPaymentWindowSuccess: (response) => response != null && response.code == null,
      ...overrides,
    },
  };
}

function legacyCart(fetchOrder, screenGone, { count = 2, onPayment } = {}) {
  const navigations = [];
  const loaded = paymentScope(
    {
      fetch: fetchOrder,
      screenGone,
      state: 'idle',
      attemptGeneration: { current: 0 },
      cartValidationError: null,
      setError: () => {},
      transition: () => {},
      paymentMethod: 'kakaopay',
      paymentAttemptIds: { current: new Map() },
      cartItems: ['p1', 'p2'].slice(0, count).map((productId) => ({
        productId,
        storeId: 's1',
        quantity: 1,
        saleType: 'normal',
        deliveryMethod: 'parcel',
      })),
      address: {},
      deliveryPhone: '010-1234-5678',
      sessionStorage: { removeItem: () => {} },
      router: { replace: (path) => navigations.push(path) },
      ORDER_PAYMENT_REDIRECT_PATH: '/order/success',
    },
    onPayment,
  );
  const legacy = checkoutSource.slice(checkoutSource.indexOf('function LegacyCartCheckoutContent'));
  return {
    ...loaded,
    navigations,
    pay: loadHandler(
      sliceSource(legacy, 'async function handlePay()', '\n  return (\n    <CheckoutForm'),
      'handlePay',
      loaded.scope,
    ),
  };
}

const legacyOrder = (orderId) =>
  jsonResponse({ orderId, portonePaymentParams: { name: '꽃', amount: 1000 } });

test('예전 장바구니 결제는 주문 응답을 기다리는 사이 떠나면 결제창도 다음 주문도 열지 않는다', async () => {
  const order = deferred();
  const screenGone = { current: false };
  let orders = 0;
  const cart = legacyCart(() => {
    orders += 1;
    return order.promise;
  }, screenGone);

  const paying = cart.pay();
  await settle();
  assert.equal(orders, 1);
  screenGone.current = true;
  order.resolve(legacyOrder('o1'));
  await paying;

  assert.equal(cart.paymentCalls.length, 0);
  assert.equal(cart.savedPending.length, 0);
  assert.equal(orders, 1);
});

test('예전 장바구니 결제는 화면에 머물면 상품마다 결제창을 연다', async () => {
  let orders = 0;
  const cart = legacyCart(async () => legacyOrder(`o${++orders}`), { current: false });
  await cart.pay();
  assert.deepEqual(
    cart.paymentCalls.map((call) => call.paymentId),
    ['o1', 'o2'],
  );
});

test('예전 장바구니 결제는 결제창이 열린 뒤 떠났으면 성공해도 다른 화면으로 옮기지 않는다', async () => {
  for (const [gone, moved] of [
    [true, []],
    [false, ['/order/success?orderId=o1']],
  ]) {
    const screenGone = { current: false };
    const cart = legacyCart(async () => legacyOrder('o1'), screenGone, {
      count: 1,
      onPayment: () => {
        screenGone.current = gone;
        return { transactionType: 'PAYMENT' };
      },
    });
    await cart.pay();
    assert.deepEqual(cart.navigations, moved);
  }
});

function resumePayment(fetchResume, screenGone, onPayment) {
  const navigations = [];
  const cleaned = [];
  const messages = [];
  const loaded = paymentScope(
    {
      fetch: fetchResume,
      screenGone,
      detail: {
        id: 'o1',
        storeId: 's1',
        isRoundOrder: true,
        totalAmount: 1000,
        items: [{ id: 'i1' }],
      },
      resumeBusy: false,
      isStaleRead: false,
      resumeMethod: 'kakaopay',
      setResumeBusy: () => {},
      setResumeMessage: (message) => messages.push(message),
      readResumePaymentResponse: (body) => body,
      refetch: async () => {},
      settlePaidPurchase: (purchase) => cleaned.push(purchase),
      order: {
        orderItems: [
          {
            roundItemId: 'i1',
            quantity: 2,
            selectedOptions: [{ choiceId: 'b' }, { choiceId: 'a' }],
          },
        ],
      },
      paymentFailureMessage: () => '취소',
      router: { replace: (path) => navigations.push(path) },
      ORDER_PAYMENT_REDIRECT_PATH: '/order/success',
      RESUME_PAYMENT_NOT_STARTED_MESSAGE: '시작하지 못했어요',
    },
    onPayment,
  );
  return {
    ...loaded,
    navigations,
    cleaned,
    messages,
    pay: loadHandler(
      sliceSource(
        orderDetailSource,
        'async function handleResumePayment()',
        'async function handleRedeliveryPayment()',
      ),
      'handleResumePayment',
      loaded.scope,
    ),
  };
}

// 이어서 결제도 서버 주문의 옵션·수량으로 정리 대상을 가린다.
const resumePurchase = {
  orderId: 'o1',
  attemptId: null,
  lines: [{ roundItemId: 'i1', optionChoiceIds: ['a', 'b'], quantity: 2 }],
};
const resumeBody = { paymentId: 'o1', name: '꽃', amount: 1000 };

test('이어서 결제는 응답을 기다리는 사이 떠나면 결제창을 열지 않고 다른 화면으로 옮기지도 않는다', async () => {
  const response = deferred();
  const screenGone = { current: false };
  const resume = resumePayment(() => response.promise, screenGone);

  const paying = resume.pay();
  await settle();
  screenGone.current = true;
  response.resolve(jsonResponse(resumeBody));
  await paying;

  assert.equal(resume.paymentCalls.length, 0);
  assert.equal(resume.savedPending.length, 0);
  assert.deepEqual(resume.navigations, []);
});

test('이어서 결제는 화면에 머물면 결제창을 한 번 열고 결제 완료 화면으로 옮긴다', async () => {
  const resume = resumePayment(async () => jsonResponse(resumeBody), { current: false });
  await resume.pay();
  assert.equal(resume.paymentCalls.length, 1);
  assert.deepEqual(resume.navigations, ['/order/success?orderId=o1']);
});

test('이어서 결제는 결제창이 열린 뒤 떠났으면 장바구니만 정리하고 다른 화면으로 옮기지 않는다', async () => {
  const screenGone = { current: false };
  const resume = resumePayment(
    async () => jsonResponse(resumeBody),
    screenGone,
    () => {
      screenGone.current = true;
      return { transactionType: 'PAYMENT' };
    },
  );
  await resume.pay();
  assert.deepEqual(resume.cleaned, [resumePurchase]);
  assert.deepEqual(resume.navigations, []);
});

test('이어서 결제는 취소·실패·결과를 모르는 응답이면 장바구니를 정리하지 않는다', async () => {
  for (const [response, moved] of [
    [{ code: 'FAILURE_TYPE_PG' }, []],
    // 응답이 없으면 결과 화면이 서버에서 확인한다.
    [undefined, ['/order/success?orderId=o1']],
  ]) {
    const resume = resumePayment(
      async () => jsonResponse(resumeBody),
      { current: false },
      () => response,
    );
    await resume.pay();
    assert.deepEqual(resume.cleaned, []);
    assert.deepEqual(resume.navigations, moved);
  }
});

test('이어서 결제는 이미 결제한 주문이라고 거절되면 결제창 대신 알리고, 정리는 새로 읽은 주문에 맡긴다', async () => {
  const resume = resumePayment(
    async () => jsonResponse({ code: 'CHECKOUT_ATTEMPT_PAID', orderId: 'o1' }, 409),
    { current: false },
  );
  await resume.pay();
  assert.equal(resume.paymentCalls.length, 0);
  assert.deepEqual(resume.cleaned, []);
  assert.match(orderDetailSource, /useEffect\(\(\) => \{\s*settleConfirmedOrder\(order\);/);
  assert.equal(resume.messages.at(-1), CHECKOUT_ALREADY_PAID_MESSAGE);
});

function redeliveryPayment(fetchRedelivery, screenGone) {
  const outcomes = [];
  const loaded = paymentScope({
    fetch: fetchRedelivery,
    screenGone,
    detail: {
      id: 'o1',
      storeId: 's1',
      deliveryHold: { redeliveryFee: 5000 },
      redeliveryPayment: {},
    },
    isRedeliveryFeePayable: () => true,
    isStaleRead: false,
    redeliveryMethod: 'kakaopay',
    setRedeliveryOutcome: (outcome) => outcomes.push(outcome.kind),
    setActionError: () => {},
    readRedeliveryPaymentResponse: (body) => body,
    redeliveryPaymentRedirectPath: () => '/mypage/orders/o1',
    requestRedeliveryPaymentCheck: async () => {},
    refetch: async () => ({}),
    readOrderDetail: () => ({ redeliveryPayment: { paid: true } }),
    isRecord: (value) => typeof value === 'object' && value !== null,
    redeliveryPaymentUnexpectedFailure: () => ({ kind: 'uncertain', message: '' }),
  });
  return {
    ...loaded,
    outcomes,
    pay: loadHandler(
      sliceSource(orderDetailSource, 'async function handleRedeliveryPayment()', '\n  }\n').concat(
        '\n  }\n',
      ),
      'handleRedeliveryPayment',
      loaded.scope,
    ),
  };
}

const redeliveryBody = { status: 'PENDING', paymentId: 'r1', name: '재배송비', amount: 5000 };

test('재배송비 결제는 응답을 기다리는 사이 떠나면 결제창을 열지 않고 결제 확인도 요청하지 않는다', async () => {
  const response = deferred();
  const screenGone = { current: false };
  const redelivery = redeliveryPayment(() => response.promise, screenGone);

  const paying = redelivery.pay();
  await settle();
  screenGone.current = true;
  response.resolve(jsonResponse(redeliveryBody));
  await paying;

  assert.equal(redelivery.paymentCalls.length, 0);
  assert.deepEqual(redelivery.outcomes, ['executing']);
});

test('재배송비 결제는 화면에 머물면 결제창을 한 번 열고 서버 확인으로 끝난다', async () => {
  const redelivery = redeliveryPayment(async () => jsonResponse(redeliveryBody), {
    current: false,
  });
  await redelivery.pay();
  assert.equal(redelivery.paymentCalls.length, 1);
  assert.equal(redelivery.outcomes.at(-1), 'done');
});

// 제목 줄이 있는 화면의 틀은 실제로 그려서 머리가 막히는지 본다.
const nodeRequire = createRequire(import.meta.url);
const { createElement } = nodeRequire('react');
const { renderToStaticMarkup } = nodeRequire('react-dom/server');

async function renderFrame(props) {
  const source = await readFile(new URL('../components/PageFrame.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: 'PageFrame.tsx',
  });
  const frameModule = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (specifier) => {
      if (specifier === 'next/navigation') return { useRouter: () => ({}) };
      if (specifier === '@/components/SiteHeader') {
        return { __esModule: true, default: () => createElement('nav', null, '머리') };
      }
      if (specifier === '@/lib/nav-back') return {};
      return nodeRequire(specifier);
    },
    frameModule,
    frameModule.exports,
  );
  return renderToStaticMarkup(
    createElement(frameModule.exports.default, { title: '결제', ...props }),
  );
}

test('처리 중에는 PC 위쪽 메뉴를 뒤로 버튼과 함께 막고, 끝나면 둘 다 푼다', async () => {
  const locked = await renderFrame({ backDisabled: true });
  assert.match(locked, /<div class="hidden pc:block" inert=""><nav>머리<\/nav><\/div>/);
  assert.match(locked, /aria-label="뒤로"[^>]*disabled=""|disabled=""[^>]*aria-label="뒤로"/);

  const open = await renderFrame({ backDisabled: false });
  assert.match(open, /<div class="hidden pc:block"><nav>머리<\/nav><\/div>/);
  assert.doesNotMatch(open, /inert|disabled=""/);
});

test('주문 상세 머리는 뒤로 버튼과 같은 값으로 막힌다', () => {
  assert.match(
    orderDetailSource,
    /<div className="hidden pc:block" inert=\{backDisabled\}>\s*<SiteHeader \/>/,
  );
  assert.match(orderDetailSource, /<MyPageBackButton[^>]*disabled=\{backDisabled\}/);
});
