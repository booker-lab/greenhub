import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../../../test-support/load-source.mjs';
import { createRenderer } from '../../../test-support/render.mjs';

const source = await readFile(new URL('./page.tsx', import.meta.url), 'utf8');
const testableSource = `${source}
export { isReceivedStatus, parseOrderId, readSuccessOrder, resolveSuccessOrderId };`;
const compiled = ts.transpileModule(testableSource, {
  compilerOptions: {
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'page.tsx',
}).outputText;

const redirectModule = { exports: createSourceLoader()('@/lib/payment-redirect') };

const cancelReasonSource = await readFile(
  new URL('../../../lib/order-cancel-reason.ts', import.meta.url),
  'utf8',
);
const cancelReasonModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(cancelReasonSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(cancelReasonModule, cancelReasonModule.exports);

const failureMessageSource = await readFile(
  new URL('../../../lib/payment-failure-message.ts', import.meta.url),
  'utf8',
);
const failureMessageModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(failureMessageSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(failureMessageModule, failureMessageModule.exports);

const draftSource = await readFile(
  new URL('../../../lib/payment-checkout-draft.ts', import.meta.url),
  'utf8',
);
const draftModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(draftSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(draftModule, draftModule.exports);

const holdNoticeSource = await readFile(
  new URL('../../../lib/order-delivery-hold-notice.ts', import.meta.url),
  'utf8',
);
const holdNoticeModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(holdNoticeSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(holdNoticeModule, holdNoticeModule.exports);

const deliveryDateSource = await readFile(
  new URL('../../../lib/order-delivery-date.ts', import.meta.url),
  'utf8',
);
const deliveryDateModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(deliveryDateSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(() => holdNoticeModule.exports, deliveryDateModule, deliveryDateModule.exports);

// 상태 이름표와 화면 상태도 실제 lib/order-status를 쓴다(그 모듈은 order-delivery-date만 불러온다).
const orderStatusSource = await readFile(
  new URL('../../../lib/order-status.ts', import.meta.url),
  'utf8',
);
const orderStatusModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(orderStatusSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(() => deliveryDateModule.exports, orderStatusModule, orderStatusModule.exports);

// 도착일 줄은 실제 lib/order-card-line을 쓴다(그 모듈은 order-delivery-date만 불러온다).
const cardLineSource = await readFile(
  new URL('../../../lib/order-card-line.ts', import.meta.url),
  'utf8',
);
const cardLineModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(cardLineSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(() => deliveryDateModule.exports, cardLineModule, cardLineModule.exports);

const pageModule = { exports: {} };
const requireForTest = (specifier) => {
  if (specifier === 'react') {
    return {
      Suspense: () => null,
      useEffect: () => {},
      useRef: (initial) => ({ current: initial }),
      useState: (initial) => [initial, () => {}],
    };
  }
  if (specifier === '@/lib/payment-redirect') return redirectModule.exports;
  if (specifier === '@/lib/order-cancel-reason') return cancelReasonModule.exports;
  if (specifier === '@/lib/order-status') return orderStatusModule.exports;
  if (specifier === '@/lib/order-delivery-date') return deliveryDateModule.exports;
  if (specifier === '@/lib/order-card-line') return cardLineModule.exports;
  if (specifier === '@/lib/payment-failure-message') return failureMessageModule.exports;
  if (specifier === '@/lib/payment-checkout-draft') return draftModule.exports;
  if (specifier === '@/lib/paid-checkout-cleanup') return {};
  // 벤치마킹 비교 기능 모듈: 이 테스트에서는 꺼진 상태로 둔다.
  if (specifier === '@/components/benchmark/OrderSuccessGuide') return { default: () => null };
  if (specifier === '@/hooks/useCart' || specifier === '@/lib/buy-again-place') return {};
  if (specifier === '@/lib/features') return { isFeatureOn: () => false };
  if (specifier === 'react/jsx-runtime') {
    return { Fragment: Symbol('Fragment'), jsx: () => null, jsxs: () => null };
  }
  if (
    specifier === '@/components/ProductPhoto' ||
    specifier === '@/components/Button' ||
    specifier === '@/components/SiteHeader' ||
    specifier === '@greenhub/ui/components/status-dot' ||
    specifier === 'lucide-react' ||
    specifier === 'next/navigation' ||
    specifier === 'next-auth/react' ||
    specifier === '@/hooks/useOrderStatus' ||
    specifier === '@/hooks/useSaleRounds'
  ) {
    return {};
  }
  throw new Error(`예상하지 못한 주문 완료 페이지 모듈 요청: ${specifier}`);
};
new Function('require', 'module', 'exports', compiled)(
  requireForTest,
  pageModule,
  pageModule.exports,
);

const { isReceivedStatus, parseOrderId, readSuccessOrder, resolveSuccessOrderId } =
  pageModule.exports;
const { parsePaymentRedirectResult } = redirectModule.exports;

const roundOrder = {
  id: 'round-order-1',
  orderNumber: '20260721-000123',
  schemaVersion: 2,
  roundId: 'round-1',
  status: 'ACCEPTED',
  saleType: 'normal',
  deliveryMethod: 'direct',
  deliveryFee: 0,
  totalAmount: 69000,
  orderItems: [
    {
      roundItemId: 'round-item-1',
      productId: 'product-1',
      productName: '호접란 하나',
      productImageUrl: null,
      unitPrice: 23000,
      quantity: 2,
      subtotalAmount: 46000,
    },
    {
      roundItemId: 'round-item-2',
      productId: 'product-2',
      productName: '호접란 둘',
      productImageUrl: null,
      unitPrice: 23000,
      quantity: 1,
      subtotalAmount: 23000,
    },
  ],
};

test('안전한 단일 orderId만 주문 조회 식별자로 사용한다', () => {
  assert.equal(parseOrderId(['round-order-1']), 'round-order-1');

  for (const values of [
    [],
    [''],
    [' round-order-1'],
    ['round/order-1'],
    ['round-order-1', 'another-order'],
    ['a'.repeat(129)],
  ]) {
    assert.equal(parseOrderId(values), null);
  }
});

test('서버 회차 주문 응답의 주문번호와 다중 상품 요약을 정본으로 읽는다', () => {
  assert.deepEqual(readSuccessOrder(roundOrder, 'round-order-1'), {
    orderNumber: '20260721-000123',
    isRoundOrder: true,
    items: [
      {
        id: 'round-item-1',
        productName: '호접란 하나',
        quantity: 2,
        subtotalAmount: 46000,
      },
      {
        id: 'round-item-2',
        productName: '호접란 둘',
        quantity: 1,
        subtotalAmount: 23000,
      },
    ],
    totalQuantity: 3,
    totalAmount: 69000,
  });
});

test('요청 식별자 불일치와 손상된 회차 주문 응답은 성공으로 간주하지 않는다', () => {
  const invalidOrders = [
    { ...roundOrder, id: 'another-order' },
    { ...roundOrder, orderNumber: '' },
    { ...roundOrder, roundId: '' },
    { ...roundOrder, status: 'PENDING' },
    { ...roundOrder, orderItems: [] },
    {
      ...roundOrder,
      orderItems: [
        roundOrder.orderItems[0],
        { ...roundOrder.orderItems[1], roundItemId: 'round-item-1' },
      ],
    },
    {
      ...roundOrder,
      orderItems: [roundOrder.orderItems[0], { ...roundOrder.orderItems[1], subtotalAmount: 1 }],
    },
    { ...roundOrder, totalAmount: 1 },
  ];

  for (const order of invalidOrders) {
    assert.equal(readSuccessOrder(order, 'round-order-1'), null);
  }
});

test('기존 단일 상품·legacy 성공 화면은 서버 주문번호가 없으면 orderId를 사용한다', () => {
  assert.deepEqual(
    readSuccessOrder(
      {
        id: 'legacy-order-1',
        status: 'RECRUITING',
        schemaVersion: 1,
      },
      'legacy-order-1',
    ),
    {
      orderNumber: 'legacy-order-1',
      isRoundOrder: false,
      items: [],
      totalQuantity: 0,
      totalAmount: 0,
    },
  );
  assert.match(source, /공동구매 목표를 달성하면 주문이 확정돼요\./);
});

test('회차 성공 화면은 주문의 배송 예정일로 만든 문 앞 배송 약속과 서버 상품 요약을 표시한다', () => {
  assert.match(source, /회차 주문번호/);
  assert.match(source, /주문 상품/);
  // 문장과 대체 문구는 lib/order-delivery-date 테스트가 고정한다. 화면은 요일을 직접 쓰지 않는다.
  assert.match(source, /formatOrderDeliveryNotice\(order\?\.requestedDeliveryDate, deliveryEndAt\)/);
  // 굵은 첫 줄은 MY 주문 카드와 같은 도착일 표기이고, 날짜를 읽지 못할 때만 "배송 안내"를 쓴다(2026-11-20 Q2-A).
  assert.match(source, /orderCardHeadline\(\{/);
  assert.match(source, /\{arrivalHeadline \? \(/);
  assert.match(source, />\s*배송 안내\s*</);
  // 도착일 상자는 주문 상품 상자보다 먼저 그린다.
  assert.ok(source.indexOf('{arrivalHeadline ? (') < source.search(/>\s*주문 상품\s*</));
  // 상태는 초록 글자가 아니라 점 + 글자다.
  assert.match(
    source,
    /<StatusDot tone=\{orderStatusTone\(displayStatus\)\} className="font-bold">\s*\{orderStatusLabel\(displayStatus\)\}\s*<\/StatusDot>/,
  );
  // 취소가 진행 중인 주문은 오지 않으므로 도착 약속 상자를 그리지 않는다(MY·주문 상세와 같은 규칙).
  assert.match(source, /const cancelling = displayStatus === 'CANCELLING';/);
  assert.match(source, /\{!cancelling && !isFeatureOn\('order-success-guide'\) && \(/);
  assert.match(source, /\{!cancelling && isFeatureOn\('order-success-guide'\) && \(/);
  assert.doesNotMatch(source, /화요일/);
  assert.match(source, /successOrder\.items\.map/);
});

test('결제 확인·성공·취소 외 유효 상태는 접수 안내 화면으로 수렴한다', () => {
  const received = [
    'CONFIRMED',
    'PREPARING',
    'DELIVERING',
    'DELIVERY_HELD',
    'HUB_ARRIVED',
    'PICKED_UP',
    'DELIVERED',
    'REVIEWED',
  ];
  for (const status of received) {
    assert.equal(isReceivedStatus(status), true, status);
  }
  for (const status of ['PENDING', 'ACCEPTED', 'RECRUITING', 'CANCELLED', 'UNKNOWN']) {
    assert.equal(isReceivedStatus(status), false, status);
  }
  // 진행 상태 주문도 성공 응답 판정에서 제외되어 오류 화면으로 가지 않는다.
  assert.equal(readSuccessOrder({ ...roundOrder, status: 'PREPARING' }, 'round-order-1'), null);
  assert.match(source, /주문이 접수됐어요/);
  assert.match(source, /isReceived && displayStatus && !errorMessage/);
  // 완료, 접수, 다시 결제할 곳을 모르는 결제 실패, 읽지 못함.
  assert.equal(source.match(/<OrderResultActions/g)?.length, 4);
});

test('모바일 결제 리다이렉트 성공 복귀는 paymentId(= 주문 ID)로 서버 주문 상태를 조회한다', () => {
  const resolve = (search) => {
    const params = new URLSearchParams(search);
    return resolveSuccessOrderId(params.getAll('orderId'), parsePaymentRedirectResult(params));
  };
  assert.equal(resolve('orderId=order-1'), 'order-1');
  assert.equal(resolve('paymentId=order-1'), 'order-1');
  assert.equal(resolve('paymentId=order-1&transactionType=PAYMENT&txId=tx-1'), 'order-1');
  assert.equal(resolve('orderId=order-1&paymentId=order-1'), 'order-1');
  // 서로 다른 식별자·실패·손상 복귀는 주문 조회 대상으로 쓰지 않는다.
  assert.equal(resolve('orderId=order-1&paymentId=order-2'), null);
  assert.equal(resolve('paymentId=order-1&code=FAILURE_TYPE_PG&message=취소'), null);
  assert.equal(resolve('paymentId=a&paymentId=b'), null);
  assert.equal(resolve(''), null);
});

test('리다이렉트 실패 복귀는 성공 화면 대신 실패 안내와 재시도 경로를, 성공은 서버 조회 화면을 쓴다', () => {
  assert.match(source, /결제가 완료되지 않았어요/);
  assert.match(source, /router\.replace\(retryPath\)/);
  // 실패로 끝난 결제의 기록만 여기서 지운다. 결제 ID가 없으면 어느 결제인지 몰라 지우지 않는다. 성공 복귀의 정리는 서버가 결제를 확인한 뒤에 한다.
  assert.match(
    source,
    /if \(result\.kind === 'failure' && paymentId && !pending\?\.retried\) \{\s*takePendingOrderPayment\(storage, paymentId\);/,
  );
  assert.match(source, /settleConfirmedOrder\(order\);\s*\}, \[order\]\);/);
  assert.doesNotMatch(source, /removeItem\('checkout_cart'\)|clearCheckoutDraft\(/);
  // 복귀 쿼리가 있으면 orderId가 없어도 홈으로 보내지 않는다.
  assert.match(source, /if \(!orderId && !redirectSearch\) router\.replace\('\/'\)/);
});

test('결제 취소 사유는 내부 코드 대신 고객이 읽을 문장으로 보인다', () => {
  assert.match(source, /import \{ formatCancelReason, isPaymentTimeoutCancelled \} from '@\/lib\/order-cancel-reason'/);
  assert.match(
    source,
    /formatCancelReason\(validOrder\.cancelReason\) \?\? '결제를 처리하지 못했어요\.'/,
  );
  assert.doesNotMatch(source, /\? validOrder\.cancelReason/);
});

test('결제 확인 자동 갱신이 멈추면 늦어진다는 안내와 다시 확인 버튼을 보인다', () => {
  assert.match(source, /pollingExpired, refetch \} = useOrderStatus\(/);
  assert.match(source, /isPending && pollingExpired/);
  assert.match(source, /결제 확인이 늦어지고 있어요\. 잠시 후 다시 확인해 주세요\./);
  assert.match(source, /onClick=\{\(\) => void refetch\(\)\}/);
  assert.match(source, /다시 확인/);
});

test('결제 완료 화면은 결제 확인 중이 이어지면 서버 결제 확인을 켠 주문 상태 조회를 쓴다', () => {
  assert.match(
    source,
    /useOrderStatus\(orderId, accessToken, \{\s*checkPendingPayment: true,\s*awaitLatePayment: true,\s*userId: session\?\.user\?\.id,\s*\}\)/,
  );
});

test('리다이렉트 결제 실패 문구는 PG 원문 코드 대신 고객 문구로 보인다', () => {
  assert.match(source, /paymentFailureMessage\(paymentFailure\)/);
  assert.doesNotMatch(source, /paymentFailure\.message/);
  const { paymentFailureMessage } = failureMessageModule.exports;
  const failure = parsePaymentRedirectResult(
    new URLSearchParams(
      `paymentId=order-1&code=FAILURE_TYPE_PG&message=${encodeURIComponent(
        '[PAY_PROCESS_CANCELED] 사용자가 결제를 취소하였습니다',
      )}`,
    ),
  );
  assert.equal(failure.kind, 'failure');
  assert.equal(paymentFailureMessage(failure), '결제를 취소했어요. 다시 결제할 수 있어요.');
});

test('주문 완료 화면은 공용 주문 상태 이름표를 써서 ACCEPTED를 MY·알림과 같은 결제 완료로 부른다', () => {
  const { ORDER_STATUS_LABELS } = orderStatusModule.exports;
  assert.equal(ORDER_STATUS_LABELS.ACCEPTED, '결제 완료');
  assert.match(source, /import \{[^}]*orderStatusLabel,[^}]*\} from '@\/lib\/order-status'/);
  assert.match(source, /현재 상태: \{orderStatusLabel\(displayStatus\)\}/);
  // 화면 안에 따로 상태 이름표를 두지 않아 '주문 접수 완료' 같은 다른 이름이 다시 생기지 않는다.
  assert.doesNotMatch(source, /Partial<Record<OrderStatus, string>>\s*=\s*\{/);
  assert.doesNotMatch(source, /ACCEPTED:\s*'/);
  assert.doesNotMatch(source, /주문 접수 완료/);
});

// 화면에 보이는 글자(문자열·템플릿 리터럴, JSX 글자)를 모은다. 주석은 AST에 없으므로 빠지고,
// API 응답 원문은 리터럴이 아니므로 검사 대상이 아니다(주문 상세 _client.test.mjs와 같은 방식).
function collectScreenStrings(text, fileName) {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const strings = [];
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      strings.push(node.text);
    } else if (ts.isJsxText(node)) {
      const value = node.getText().trim();
      if (value) strings.push(value);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return strings;
}

test('주문 완료 화면 문구는 해요체로 통일하고 합니다체·내부 용어가 다시 들어오지 않는다', () => {
  const strings = collectScreenStrings(source, 'page.tsx');
  // 수집이 실제로 동작하는지 확인한다(해요체 제목·안내가 잡혀야 한다).
  assert.ok(strings.includes('주문이 완료됐어요'));
  assert.ok(strings.includes('결제가 취소됐어요'));
  assert.ok(strings.includes('주문 정보를 확인할 수 없어요'));
  assert.ok(
    strings.includes('결제 결과를 확인하지 못했어요. 주문 내역에서 결제 상태를 확인해 주세요.'),
  );
  assert.ok(strings.includes('주문번호를 확인하지 못했어요. 주문 내역에서 다시 확인해 주세요.'));
  assert.ok(strings.includes('주문 정보를 확인하지 못했어요. 주문 내역에서 다시 확인해 주세요.'));
  assert.deepEqual(
    strings.filter((value) => /니다|니까|십시오|서버/.test(value)),
    [],
  );
  // '주문 응답'처럼 내부 동작을 가리키는 말 대신 고객이 아는 '주문 정보'로 말한다.
  assert.doesNotMatch(source, /주문 응답/);
  // 오류 제목과 훅의 일시 실패 문구('주문 정보를 불러오지 못했어요…')가 같은 말을 반복하지 않는다.
  assert.doesNotMatch(source, /주문 정보를 불러올 수 없/);
});

test('취소가 진행 중인 주문의 주문 완료 화면은 완료·접수·결제 확인 중 대신 취소를 말한다(2026-12-24 사용자 결정)', () => {
  assert.match(
    source,
    /const displayStatus = validOrder \? orderDisplayStatus\(validOrder\) : null;/,
  );
  // 결제 확인 중(PENDING)·완료(ACCEPTED·RECRUITING)·접수(그 뒤 상태) 세 제목이 모두 같은 값을 쓴다.
  for (const title of ['결제를 확인하고 있어요', '주문이 완료됐어요', '주문이 접수됐어요']) {
    assert.ok(source.includes(`{cancelling ? ORDER_CANCELLING_TITLE : '${title}'}`), title);
  }
  // 결제가 확인되면 바뀐다는 안내는 취소 중에 내지 않는다. 다시 확인 버튼과 자동 확인은 그대로다.
  const pendingAt = source.indexOf("'결제를 확인하고 있어요'");
  const waiting = source.slice(pendingAt, source.indexOf('잠시만 기다려 주세요.', pendingAt));
  assert.match(
    waiting,
    /\{cancelling && displayStatus \? \([\s\S]*orderStatusLabel\(displayStatus\)[\s\S]*\) : \(/,
  );
  assert.match(source, /isPending && pollingExpired && \(/);
  assert.match(source, /checkPendingPayment: true/);
});

test('주문 완료 화면은 취소 중에 진행 상황·공동구매 확정 안내를 숨긴다(2026-12-24 사용자 결정)', () => {
  assert.match(
    source,
    /\{!cancelling && \(\s*<p[^>]*>\s*결제가 완료된 주문이에요\. 진행 상황은 주문 내역에서 확인해 주세요\./,
  );
  assert.match(
    source,
    /\{!cancelling && validOrder\?\.status === 'RECRUITING' && \(\s*<p[^>]*>\s*공동구매 목표를 달성하면/,
  );
});

// 화면을 실제 코드로 그려 버튼을 본다. 주문 조회 결과만 바꿔 넣는다. orderStatus가 null이면 조회도 실제 코드로 돌린다.
function renderSuccess({ search, orderStatus, session, round = () => null }) {
  const pushes = [];
  const tag = (name) => (props) => ({ type: name, props, key: undefined });
  const { load, mount } = createRenderer({
    'next/navigation': {
      useRouter: () => ({ push: (path) => pushes.push(path), replace: () => {} }),
      useSearchParams: () => new URLSearchParams(search),
    },
    'next-auth/react': {
      useSession: () => session ?? { data: { user: { accessToken: 't' } }, status: 'authenticated' },
    },
    'lucide-react': { CircleAlert: () => null, CircleX: () => null, Clock: () => null },
    '@greenhub/ui/components/status-dot': { StatusDot: tag('span') },
    '@/components/ProductPhoto': { OrchidDrawing: () => null },
    '@/components/Button': { Button: tag('button') },
    '@/components/benchmark/OrderSuccessGuide': { default: () => null },
    '@/components/SiteHeader': { default: () => null },
    '@/hooks/useSaleRounds': { usePublicSaleRound: (...ids) => ({ round: round(...ids) }) },
    ...(orderStatus !== null && {
      '@/hooks/useOrderStatus': {
        useOrderStatus: () => ({
          order: null,
          loading: false,
          error: null,
          pollingExpired: false,
          refetch: async () => undefined,
          ...orderStatus,
        }),
      },
    }),
  });
  const page = load('@/app/order/success/page').default;
  const Content = page().props.children.type;
  const view = mount(Content, {});
  view.start();
  const buttons = () => view.nodes().filter((node) => node.type === 'button');
  const title = () => view.nodes().find((node) => node.type === 'h1')?.text;
  const announced = () =>
    view
      .nodes()
      .filter((node) => node.props.role === 'status')
      .map((node) => node.text);
  const has = (text) => view.nodes().some((node) => node.text.includes(text));
  return { pushes, title, announced, has, buttons, labels: () => buttons().map((node) => node.text) };
}

/** 결제사에서 성공으로 돌아온 화면. 주문 조회도 실제 코드로 돌리고 시간만 손으로 넘긴다. */
async function returnFromPayment(t, first) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2027, 0, 17, 1) });
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const server = { order: first, requests: [] };
  globalThis.fetch = async (url, init = {}) => {
    server.requests.push(`${init.method ?? 'GET'} ${new URL(String(url)).pathname}`);
    return { ok: true, status: 200, json: async () => server.order };
  };
  const view = renderSuccess({
    search: 'paymentId=round-order-1&transactionType=PAYMENT&txId=tx-1',
    orderStatus: null,
  });
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    view.title();
  };
  await flush();
  return {
    ...view,
    server,
    async wait(ms) {
      for (let passed = 0; passed < ms; passed += 3000) {
        t.mock.timers.tick(3000);
        await flush();
      }
    },
  };
}
const timedOut = { ...roundOrder, status: 'CANCELLED', cancelReason: 'timeout' };

test('성공으로 돌아왔는데 주문이 시간 초과로 닫혀 있으면 결제를 확인하며 기다리고, 되살아나면 완료를 보인다', async (t) => {
  const view = await returnFromPayment(t, timedOut);
  assert.equal(view.title(), '결제를 확인하고 있어요');
  assert.deepEqual(view.labels(), [], '기다리는 동안 다시 결제하게 하지 않는다');
  await view.wait(6000);
  assert.equal(view.title(), '결제를 확인하고 있어요');
  // 닫힌 주문은 손님 결제 확인 대상이 아니므로 주문만 다시 읽는다.
  assert.deepEqual([...new Set(view.server.requests)], ['GET /orders/round-order-1']);
  view.server.order = roundOrder;
  await view.wait(3000);
  assert.equal(view.title(), '주문이 완료됐어요');
});

test('2분을 기다려도 닫힌 그대로면 취소를 알리고, 결제했으면 자동으로 확인한다고 덧붙인 뒤 그만 읽는다', async (t) => {
  const view = await returnFromPayment(t, timedOut);
  await view.wait(2 * 60_000);
  assert.equal(view.title(), '결제가 취소됐어요');
  assert.ok(view.has('결제하셨다면 자동으로 확인해 알려 드려요.'));
  const reads = view.server.requests.length;
  await view.wait(30_000);
  assert.equal(view.server.requests.length, reads);
});

test('시간 초과가 아닌 취소는 기다리지 않고 바로 알린다', async (t) => {
  for (const cancelReason of ['payment_failed', '고객 요청', null]) {
    await t.test(String(cancelReason), async (t) => {
      const view = await returnFromPayment(t, { ...timedOut, cancelReason });
      assert.equal(view.title(), '결제가 취소됐어요');
      assert.ok(!view.has('결제하셨다면'));
      await view.wait(9000);
      assert.equal(view.server.requests.length, 1);
    });
  }
});

test('결과 제목은 화면이 바뀌어도 같은 알림 자리 하나에서 바뀌어 읽기 도구가 알린다', () => {
  // 자리가 상태마다 새로 생기면 바뀐 글을 읽어 주지 않는 읽기 도구가 있다.
  assert.equal(source.match(/role="status"/g)?.length, 1);
  const search = 'orderId=round-order-1';
  for (const input of [
    { search, orderStatus: { loading: true } },
    { search, orderStatus: { order: { ...roundOrder, status: 'PENDING' } } },
    { search, orderStatus: { order: roundOrder } },
    { search, orderStatus: { order: { ...roundOrder, status: 'DELIVERING' } } },
    { search, orderStatus: { order: { ...timedOut, cancelReason: '고객 요청' } } },
    { search, orderStatus: { error: '주문 정보를 불러오지 못했어요.' } },
    { search: 'paymentId=round-order-1&code=FAIL' },
  ]) {
    const view = renderSuccess(input);
    assert.ok(view.title());
    assert.equal(view.announced().length, 1, view.title());
    assert.ok(view.announced()[0].includes(view.title()), view.title());
  }
});

test('결제 결과나 주문을 읽지 못하면 주문 내역으로 가는 버튼을 먼저 보인다', () => {
  for (const input of [
    { search: 'paymentId=order-1&transactionType=UNKNOWN&code=' },
    { search: 'orderId=order-1', orderStatus: { error: '주문 정보를 불러오지 못했어요.' } },
    { search: 'orderId=order-1', orderStatus: { order: { id: 'other', status: 'ACCEPTED' } } },
  ]) {
    const view = renderSuccess(input);
    assert.deepEqual(view.labels(), ['주문 내역 보기', '홈으로'], input.search);
    view.buttons()[0].props.onClick();
    assert.deepEqual(view.pushes, ['/mypage']);
  }
});

test('다른 브라우저로 돌아와 다시 결제할 곳을 모르면 주문 내역으로 가는 버튼을 먼저 보인다', () => {
  const view = renderSuccess({ search: 'paymentId=order-1&code=FAILURE_TYPE_PG' });
  assert.equal(view.title(), '결제가 완료되지 않았어요');
  assert.deepEqual(view.labels(), ['주문 내역 보기', '홈으로']);
  view.buttons()[0].props.onClick();
  assert.deepEqual(view.pushes, ['/mypage']);
});

test('배송 안내는 그 회차의 도착 시각을 쓰고, 회차를 읽지 못하면 날짜만 말한다', () => {
  const order = {
    ...roundOrder,
    storeId: 'store-1',
    deliveryMethod: 'direct',
    requestedDeliveryDate: '2027-01-26',
  };
  const asked = [];
  const open = (round) =>
    renderSuccess({
      search: 'orderId=round-order-1',
      orderStatus: { order },
      round: (...ids) => {
        asked.push(ids);
        return round;
      },
    });
  const ten = open({ schedule: { deliveryEndAt: '2027-01-26T01:00:00.000Z' } });
  assert.ok(ten.has('1월 26일(화) 오전 10시까지 문 앞에 배송해요.'));
  assert.deepEqual(asked[0], ['store-1', 'round-1']);
  assert.ok(open(null).has('1월 26일(화)에 문 앞에 배송해요.'));
});

test('로그인이 끝난 채 열면 결제 확인 중에 머물지 않고, 로그인을 확인하는 동안에는 기다린다', () => {
  const search = 'orderId=order-1';
  const signedOut = renderSuccess({
    search,
    orderStatus: null,
    session: { data: null, status: 'unauthenticated' },
  });
  assert.equal(signedOut.title(), '주문 정보를 확인할 수 없어요');
  assert.deepEqual(signedOut.labels(), ['주문 내역 보기', '홈으로']);

  const checking = renderSuccess({
    search,
    orderStatus: null,
    session: { data: undefined, status: 'loading' },
  });
  assert.equal(checking.title(), '결제를 확인하고 있어요');
  assert.deepEqual(checking.labels(), []);
});

test('결제 확인이 늦어지면 다시 확인과 함께 주문 내역으로 가는 버튼을 보인다', () => {
  const view = renderSuccess({
    search: 'orderId=order-1',
    orderStatus: { order: { id: 'order-1', status: 'PENDING' }, pollingExpired: true },
  });
  assert.deepEqual(view.labels(), ['다시 확인', '주문 내역 보기']);
  view.buttons()[1].props.onClick();
  assert.deepEqual(view.pushes, ['/mypage']);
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
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.window = {
    location: { origin: 'https://shop.test', pathname: '/order/success', search: '' },
    sessionStorage: storage,
  };
  globalThis.localStorage = { ...storage, getItem: () => JSON.stringify(items) };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.localStorage;
  });
}

test('취소된 결제는 상품이 장바구니에 있을 때만 장바구니로 보내고, 없으면 상품 화면으로 보낸다', async (t) => {
  const before = process.env.NEXT_PUBLIC_GREENHUB_FEATURES;
  process.env.NEXT_PUBLIC_GREENHUB_FEATURES = 'payment-fail-stay';
  t.after(() => {
    if (before === undefined) delete process.env.NEXT_PUBLIC_GREENHUB_FEATURES;
    else process.env.NEXT_PUBLIC_GREENHUB_FEATURES = before;
  });
  for (const [cart, label, path] of [
    [[cartLine(1), cartLine(2)], '장바구니에서 다시 결제하기', '/cart'],
    [[], '상품 다시 보기', '/products/product-1'],
  ]) {
    await t.test(label, (t) => {
      keepCart(t, cart);
      const view = renderSuccess({
        search: 'orderId=round-order-1',
        orderStatus: { order: { ...timedOut, cancelReason: 'payment_failed' } },
      });
      assert.deepEqual(view.labels(), [label, '홈으로']);
      view.buttons()[0].props.onClick();
      assert.deepEqual(view.pushes, [path]);
      if (cart.length === 0) assert.ok(!view.has('장바구니'));
    });
  }
});
