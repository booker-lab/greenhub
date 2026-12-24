import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../test-support/load-source.mjs';

const {
  ORDER_PAYMENT_REDIRECT_PATH,
  PENDING_ORDER_PAYMENT_STORAGE_KEY,
  DEFAULT_PAYMENT_FAILURE_MESSAGE,
  buildPaymentRedirectUrl,
  clearOwnPendingOrderPayment,
  createPendingOrderPayment,
  parsePaymentRedirectResult,
  readPendingOrderPayments,
  redeliveryPaymentRedirectPath,
  resolveOrderPaymentReturn,
  resolveRedeliveryPaymentReturn,
  savePendingOrderPayment,
  shouldRecheckRedeliveryPayment,
  findPendingOrderPayment,
  takePendingOrderPayment,
  REDELIVERY_PAYMENT_CHECK_AFTER_MS,
  shouldCheckRedeliveryPayment,
  redeliveryPaymentCheckPath,
  isRedeliveryPaymentCheckSettled,
} = createSourceLoader()('@/lib/payment-redirect');

const query = (search) => new URLSearchParams(search);
const NOW = 1_800_000_000_000;

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const LINE_1 = { roundItemId: 'round-item-1', optionChoiceIds: [], quantity: 1 };
const LINE_2 = { roundItemId: 'round-item-2', optionChoiceIds: ['a'], quantity: 2 };

test('PortOne 복귀 쿼리: paymentId만 있으면 성공, code가 있으면 메시지와 함께 실패로 해석한다', () => {
  assert.deepEqual(parsePaymentRedirectResult(query('')), { kind: 'none' });
  assert.deepEqual(parsePaymentRedirectResult(query('orderId=order-1')), { kind: 'none' });
  assert.deepEqual(parsePaymentRedirectResult(query('paymentId=order-1')), {
    kind: 'success',
    paymentId: 'order-1',
  });
  assert.deepEqual(
    parsePaymentRedirectResult(query('paymentId=order-1&transactionType=PAYMENT&txId=tx-1')),
    { kind: 'success', paymentId: 'order-1' },
  );
  assert.deepEqual(
    parsePaymentRedirectResult(
      query(
        `paymentId=order-1&code=FAILURE_TYPE_PG&message=${encodeURIComponent('사용자가 결제를 취소했습니다.')}&pgCode=USER_CANCEL&pgMessage=x`,
      ),
    ),
    {
      kind: 'failure',
      paymentId: 'order-1',
      code: 'FAILURE_TYPE_PG',
      message: '사용자가 결제를 취소했습니다.',
    },
  );
});

test('code 값이 비어도 성공으로 오인하지 않고, paymentId 없는 실패도 실패로 본다', () => {
  assert.deepEqual(parsePaymentRedirectResult(query('paymentId=order-1&code=')), {
    kind: 'failure',
    paymentId: 'order-1',
    code: 'UNKNOWN',
    message: null,
  });
  assert.deepEqual(parsePaymentRedirectResult(query('code=FAILURE_TYPE_PG')), {
    kind: 'failure',
    paymentId: null,
    code: 'FAILURE_TYPE_PG',
    message: null,
  });
});

test('중복·손상·다른 거래 유형 쿼리는 invalid로 거부한다', () => {
  for (const search of [
    'paymentId=a&paymentId=b',
    'paymentId=a&code=X&code=Y',
    'paymentId=a&transactionType=ISSUE_BILLING_KEY',
    `paymentId=${encodeURIComponent('../order')}`,
    `paymentId=${encodeURIComponent(' order-1')}`,
    `paymentId=${'a'.repeat(129)}`,
    'paymentId=',
  ]) {
    assert.deepEqual(parsePaymentRedirectResult(query(search)), { kind: 'invalid' }, search);
  }
});

test('실패 메시지의 제어 문자는 지우고 길이는 제한한다', () => {
  const result = parsePaymentRedirectResult(
    query(`code=X&message=${encodeURIComponent(`줄\n바꿈${'가'.repeat(300)}`)}`),
  );
  assert.equal(result.kind, 'failure');
  assert.equal(result.message.includes('\n'), false);
  assert.ok(result.message.length <= 201);
});

test('복귀 URL은 현재 origin 기준 절대 URL이고 외부·비 http(s) 경로는 만들지 않는다', () => {
  assert.equal(
    buildPaymentRedirectUrl('https://greenlove.example', ORDER_PAYMENT_REDIRECT_PATH),
    'https://greenlove.example/order/success',
  );
  assert.equal(
    buildPaymentRedirectUrl('http://localhost:3000', redeliveryPaymentRedirectPath('order-1')),
    'http://localhost:3000/mypage/orders/order-1',
  );
  assert.equal(redeliveryPaymentRedirectPath('a b'), '/mypage/orders/a%20b');
  assert.equal(buildPaymentRedirectUrl('https://greenlove.example', '//evil.example/x'), null);
  assert.equal(buildPaymentRedirectUrl('https://greenlove.example', 'order/success'), null);
  assert.equal(buildPaymentRedirectUrl('https://greenlove.example', '/\\evil.example'), null);
  assert.equal(buildPaymentRedirectUrl('null', '/order/success'), null);
  assert.equal(buildPaymentRedirectUrl('file:///C:/', '/order/success'), null);
});

test('결제 전 기록은 이 결제가 산 줄과 결제 시도 ID를 담고, 체크아웃 경로만 재시도 경로로 허용한다', () => {
  const pending = createPendingOrderPayment({
    paymentId: 'order-1',
    lines: [LINE_1, LINE_2],
    attemptId: 'attempt-1',
    retryPath: '/checkout?from=cart',
    now: NOW,
  });
  assert.deepEqual(pending, {
    version: 1,
    paymentId: 'order-1',
    lines: [LINE_1, LINE_2],
    attemptId: 'attempt-1',
    unpaidItemCount: 0,
    retryPath: '/checkout?from=cart',
    createdAt: NOW,
  });
  assert.deepEqual(readPendingOrderPayments(JSON.stringify([pending]), NOW + 1000), [pending]);

  // 주문 상세에서 이어서 결제한 경우 그 주문 상세로 돌아간다(빠진 기능 2순위).
  assert.equal(
    createPendingOrderPayment({
      paymentId: 'order-1',
      retryPath: '/mypage/orders/order-1',
      now: NOW,
    }).retryPath,
    '/mypage/orders/order-1',
  );
  for (const retryPath of [
    'https://evil.example/checkout',
    '//evil.example',
    '/mypage',
    '/mypage/orders/',
    '/mypage/orders/a/b',
    '/mypage/orders/a?next=//evil.example',
    '/mypage/orders/..%2F',
    null,
  ]) {
    assert.equal(
      createPendingOrderPayment({
        paymentId: 'order-1',
        retryPath,
        now: NOW,
      }).retryPath,
      null,
    );
  }
  assert.equal(
    createPendingOrderPayment({
      paymentId: '',
      retryPath: null,
      now: NOW,
    }),
    null,
  );
});

test('오래됐거나 손상된 결제 전 기록은 쓰지 않고, 나머지 기록은 그대로 읽는다', () => {
  const pending = createPendingOrderPayment({
    paymentId: 'order-1',
    retryPath: '/checkout?from=cart',
    now: NOW,
  });
  const read = (value, now = NOW) => readPendingOrderPayments(JSON.stringify(value), now);
  assert.deepEqual(read([pending], NOW + 3 * 60 * 60 * 1000), []);
  assert.deepEqual(read([pending], NOW - 1), []);
  for (const raw of [null, '', '{깨짐', 'null', '3']) {
    assert.deepEqual(readPendingOrderPayments(raw, NOW), []);
  }
  const good = { ...pending, paymentId: 'order-2' };
  for (const broken of [
    null,
    { ...pending, version: 2 },
    { ...pending, lines: [{ ...LINE_1, roundItemId: 'a/b' }] },
    { ...pending, lines: [{ roundItemId: 'a' }] },
  ]) {
    assert.deepEqual(read([broken, good]), [good]);
  }
  // 이전 버전은 배열이 아니라 기록 하나를, 산 줄 없이 남겼다. 서버 주문에서 읽도록 null로 둔다.
  const { lines: _lines, attemptId: _attemptId, ...legacy } = pending;
  assert.deepEqual(read(legacy), [{ ...pending, lines: null, attemptId: null }]);
});

test('복귀 실패·취소는 안내와 체크아웃 복귀만 하고 장바구니는 건드리지 않는다', () => {
  const pending = createPendingOrderPayment({
    paymentId: 'order-1',
    lines: [LINE_1],
    retryPath: '/checkout?from=cart',
    now: NOW,
  });
  const failure = parsePaymentRedirectResult(query('paymentId=order-1&code=X&message=취소'));
  assert.deepEqual(resolveOrderPaymentReturn(failure, pending), {
    kind: 'failure',
    message: '취소',
    retryPath: '/checkout?from=cart',
  });
  // 다른 결제의 기록이면 재시도 경로를 주지 않는다.
  const otherFailure = parsePaymentRedirectResult(query('paymentId=order-2&code=X'));
  assert.deepEqual(resolveOrderPaymentReturn(otherFailure, pending), {
    kind: 'failure',
    message: DEFAULT_PAYMENT_FAILURE_MESSAGE,
    retryPath: null,
  });
});

test('복귀 성공 쿼리는 서버 조회 대상 주문 ID만 넘기고, 장바구니 정리는 서버 확인에 맡긴다', () => {
  const pending = createPendingOrderPayment({
    paymentId: 'order-1',
    lines: [LINE_1, LINE_2],
    attemptId: 'attempt-1',
    retryPath: '/checkout?from=cart',
    now: NOW,
  });
  assert.deepEqual(
    resolveOrderPaymentReturn(parsePaymentRedirectResult(query('paymentId=order-1')), pending),
    {
      kind: 'confirm',
      orderId: 'order-1',
      unpaidItemCount: 0,
    },
  );
  assert.deepEqual(
    resolveOrderPaymentReturn(parsePaymentRedirectResult(query('paymentId=order-9')), pending),
    {
      kind: 'confirm',
      orderId: 'order-9',
      unpaidItemCount: 0,
    },
  );
  assert.deepEqual(
    resolveOrderPaymentReturn(parsePaymentRedirectResult(query('paymentId=order-1')), null).kind,
    'confirm',
  );
  assert.deepEqual(
    resolveOrderPaymentReturn(
      parsePaymentRedirectResult(query('paymentId=a&paymentId=b')),
      pending,
    ),
    { kind: 'invalid' },
  );
});

const blockedStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};
/** 방금(실제 시각) 저장한 기록. 지우는 함수는 지금 시각으로 유효한 기록만 본다. */
const recentPending = (paymentId, ageMs = 1_000) =>
  createPendingOrderPayment({
    paymentId,
    lines: [LINE_1],
    retryPath: '/checkout?from=cart',
    now: Date.now() - ageMs,
  });

test('결제 전 기록은 주문마다 따로 두고, 그 주문의 것만 지우면서 한 번 돌려준다', () => {
  const storage = memoryStorage();
  const [first, second] = [recentPending('order-1', 2_000), recentPending('order-2')];
  assert.equal(savePendingOrderPayment(storage, first), true);
  assert.equal(savePendingOrderPayment(storage, second), true);
  assert.deepEqual(findPendingOrderPayment(storage, 'order-1', Date.now()), first);
  assert.deepEqual(findPendingOrderPayment(storage, 'order-2', Date.now()), second);
  // 결제 ID를 모르면 마지막 기록을 읽기만 한다.
  assert.deepEqual(findPendingOrderPayment(storage, null, Date.now()), second);

  assert.equal(takePendingOrderPayment(storage, 'order-3'), null);
  assert.deepEqual(takePendingOrderPayment(storage, 'order-1'), first);
  assert.equal(takePendingOrderPayment(storage, 'order-1'), null);
  assert.deepEqual(findPendingOrderPayment(storage, 'order-2', Date.now()), second);
  assert.deepEqual(takePendingOrderPayment(storage, 'order-2'), second);
  assert.equal(storage.values.has(PENDING_ORDER_PAYMENT_STORAGE_KEY), false);
  assert.equal(savePendingOrderPayment(storage, null), false);
});

test('결제 전 기록은 최근 다섯 건만 남기고, 같은 주문은 새 기록으로 바꾼다', () => {
  const storage = memoryStorage();
  for (let i = 1; i <= 7; i += 1) {
    savePendingOrderPayment(storage, recentPending(`order-${i}`, 10_000 - i));
  }
  const ids = () =>
    JSON.parse(storage.getItem(PENDING_ORDER_PAYMENT_STORAGE_KEY)).map((it) => it.paymentId);
  assert.deepEqual(ids(), ['order-3', 'order-4', 'order-5', 'order-6', 'order-7']);
  savePendingOrderPayment(storage, recentPending('order-4', 1));
  assert.deepEqual(ids(), ['order-3', 'order-5', 'order-6', 'order-7', 'order-4']);
});

test('늦게 끝난 결제창은 같은 주문의 새 기록이나 다른 주문의 기록을 지우지 않는다', () => {
  const storage = memoryStorage();
  const previous = recentPending('order-1', 5_000);
  const other = recentPending('order-2', 4_000);
  const again = recentPending('order-1', 1_000);
  savePendingOrderPayment(storage, previous);
  savePendingOrderPayment(storage, other);
  savePendingOrderPayment(storage, again);
  clearOwnPendingOrderPayment(storage, previous);
  clearOwnPendingOrderPayment(storage, null);
  assert.deepEqual(findPendingOrderPayment(storage, 'order-1', Date.now()), {
    ...again,
    retried: true,
  });
  takePendingOrderPayment(storage, 'order-1');
  assert.deepEqual(findPendingOrderPayment(storage, 'order-2', Date.now()), other);
});

test('앞 시도의 결과를 모르는 주문을 다시 시도한 기록은 취소해도 남기고, 처음 만든 기록은 지운다', () => {
  const storage = memoryStorage();
  const only = recentPending('order-1', 3_000);
  savePendingOrderPayment(storage, only);
  clearOwnPendingOrderPayment(storage, only);
  assert.equal(findPendingOrderPayment(storage, 'order-1', Date.now()), null);

  savePendingOrderPayment(storage, recentPending('order-1', 2_000));
  const again = recentPending('order-1', 1_000);
  savePendingOrderPayment(storage, again);
  clearOwnPendingOrderPayment(storage, again);
  // 모바일 실패 복귀도 이 표시를 보고 남긴다.
  assert.deepEqual(findPendingOrderPayment(storage, 'order-1', Date.now()), {
    ...again,
    retried: true,
  });
  assert.equal(takePendingOrderPayment(storage, 'order-1')?.paymentId, 'order-1');
});

test('저장소가 막히면 저장하지 못했다고 알리고, 결제 처리는 멈추지 않는다', () => {
  const pending = recentPending('order-1');
  for (const storage of [blockedStorage, null]) {
    assert.equal(savePendingOrderPayment(storage, pending), false);
    assert.equal(findPendingOrderPayment(storage, 'order-1', Date.now()), null);
    assert.equal(takePendingOrderPayment(storage, 'order-1'), null);
    assert.doesNotThrow(() => clearOwnPendingOrderPayment(storage, pending));
  }
  // 읽을 수는 있지만 지우지 못하면 또 정리할 수 있으므로 돌려주지 않는다.
  const readOnly = {
    ...blockedStorage,
    getItem: () => JSON.stringify([pending]),
  };
  assert.equal(takePendingOrderPayment(readOnly, 'order-1'), null);
});

test('재배송비 복귀는 서버 paid 확인 전까지 완료로 보지 않는다', () => {
  const success = parsePaymentRedirectResult(query('paymentId=redelivery-1'));
  assert.deepEqual(resolveRedeliveryPaymentReturn(success, undefined), { kind: 'reconciling' });
  assert.deepEqual(resolveRedeliveryPaymentReturn(success, true), { kind: 'done' });
  assert.equal(resolveRedeliveryPaymentReturn(success, false).kind, 'uncertain');
  assert.deepEqual(
    resolveRedeliveryPaymentReturn(
      parsePaymentRedirectResult(query('paymentId=redelivery-1&code=X&message=취소함')),
      false,
    ),
    { kind: 'rejected', message: '취소함' },
  );
  assert.deepEqual(
    resolveRedeliveryPaymentReturn(parsePaymentRedirectResult(query('code=X')), undefined),
    { kind: 'rejected', message: '재배송비 결제가 취소됐어요.' },
  );
  // 서버가 이미 paid로 확인했다면 쿼리보다 서버 상태가 우선이다.
  assert.deepEqual(
    resolveRedeliveryPaymentReturn(parsePaymentRedirectResult(query('code=X')), true),
    { kind: 'done' },
  );
  assert.equal(
    resolveRedeliveryPaymentReturn(
      parsePaymentRedirectResult(query('paymentId=a&paymentId=b')),
      false,
    ).kind,
    'uncertain',
  );
  assert.deepEqual(resolveRedeliveryPaymentReturn(parsePaymentRedirectResult(query('')), true), {
    kind: 'none',
  });
});

test('재배송비 결제가 성공으로 돌아왔는데 서버 확인 전이면 정해진 시간 안에서만 다시 읽는다', () => {
  const MAX = 120_000;
  const success = parsePaymentRedirectResult(query('paymentId=redelivery-1'));
  // 서버 확인 전(false)·아직 못 읽음(undefined)은 다시 읽는다.
  assert.equal(shouldRecheckRedeliveryPayment(success, false, 0, MAX), true);
  assert.equal(shouldRecheckRedeliveryPayment(success, undefined, 60_000, MAX), true);
  // 서버가 확인했거나 시간이 지나면 멈춘다.
  assert.equal(shouldRecheckRedeliveryPayment(success, true, 0, MAX), false);
  assert.equal(shouldRecheckRedeliveryPayment(success, false, MAX, MAX), false);
  assert.equal(shouldRecheckRedeliveryPayment(success, false, Number.NaN, MAX), false);
  // 실패·취소·잘못된 복귀와 복귀 없음은 확정이거나 볼 결제가 없다.
  for (const result of [
    parsePaymentRedirectResult(query('code=X&message=취소함&paymentId=redelivery-1')),
    parsePaymentRedirectResult(query('')),
    null,
  ]) {
    assert.equal(shouldRecheckRedeliveryPayment(result, false, 0, MAX), false);
  }
});

test('재배송비 결제 확인: 기다리기 시작한 뒤 6·20·45초에 한 번씩, 창 안에서만 요청한다', () => {
  const MAX = 120_000;
  assert.deepEqual([...REDELIVERY_PAYMENT_CHECK_AFTER_MS], [6_000, 20_000, 45_000]);
  // 서버 청구별 조회 간격 하한(10초)보다 서로 멀다.
  for (let index = 1; index < REDELIVERY_PAYMENT_CHECK_AFTER_MS.length; index += 1) {
    assert.ok(
      REDELIVERY_PAYMENT_CHECK_AFTER_MS[index] - REDELIVERY_PAYMENT_CHECK_AFTER_MS[index - 1] >=
        10_000,
    );
  }
  assert.equal(shouldCheckRedeliveryPayment(5_999, 0, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(6_000, 0, MAX), true);
  assert.equal(shouldCheckRedeliveryPayment(19_999, 1, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(20_000, 1, MAX), true);
  assert.equal(shouldCheckRedeliveryPayment(45_000, 2, MAX), true);
  assert.equal(shouldCheckRedeliveryPayment(90_000, 3, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(MAX, 0, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(Number.NaN, 0, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(10_000, -1, MAX), false);
  assert.equal(shouldCheckRedeliveryPayment(10_000, 0.5, MAX), false);
});

test('재배송비 결제 확인 경로와 응답 해석', () => {
  assert.equal(
    redeliveryPaymentCheckPath('order 1/x'),
    '/payments/orders/order%201%2Fx/redelivery-charge/check',
  );
  assert.equal(isRedeliveryPaymentCheckSettled({ status: 'PAID', result: 'finalized' }), true);
  assert.equal(isRedeliveryPaymentCheckSettled({ status: 'REFUNDED', result: 'finalized' }), true);
  assert.equal(isRedeliveryPaymentCheckSettled({ status: 'PENDING', result: 'not_paid' }), false);
  assert.equal(isRedeliveryPaymentCheckSettled({ status: 'NONE', result: 'not_pending' }), false);
  for (const body of [null, undefined, 'PAID', {}, { status: 1 }]) {
    assert.equal(isRedeliveryPaymentCheckSettled(body), false);
  }
});

// 화면에 나갈 수 있는 글자(문자열·템플릿 리터럴)를 모은다. 주석은 AST에 없으므로 빠지고,
// 복귀 쿼리의 PG 원문은 리터럴이 아니므로 검사 대상이 아니다(주문 상세 _client.test.mjs와 같은 방식).
function collectScreenStrings(text, fileName) {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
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
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return strings;
}

test('결제 복귀 기본 문구는 판정(kind)을 그대로 두고 해요체 고객 문구로 말한다', () => {
  assert.equal(DEFAULT_PAYMENT_FAILURE_MESSAGE, '결제가 취소됐거나 완료되지 않았어요.');
  assert.deepEqual(
    resolveRedeliveryPaymentReturn(
      parsePaymentRedirectResult(query('paymentId=a&paymentId=b')),
      false,
    ),
    {
      kind: 'uncertain',
      message:
        '재배송비 결제 결과를 확인하지 못했어요. 다시 결제하기 전에 상태를 먼저 확인해 주세요.',
    },
  );
  assert.deepEqual(
    resolveRedeliveryPaymentReturn(
      parsePaymentRedirectResult(query('paymentId=redelivery-1')),
      false,
    ),
    {
      kind: 'uncertain',
      message:
        '결제 요청은 접수됐지만 아직 결제를 확인하지 못했어요. 다시 결제하기 전에 잠시 후 상태를 확인해 주세요.',
    },
  );
});

const source = await readFile(new URL('./payment-redirect.ts', import.meta.url), 'utf8');

test('결제 복귀 문자열에는 합니다체·내부 용어가 다시 들어오지 않는다', () => {
  const strings = collectScreenStrings(source, 'payment-redirect.ts');
  // 수집이 실제로 동작하는지 확인한다(기본 실패 문구가 잡혀야 한다).
  assert.ok(strings.includes('결제가 취소됐거나 완료되지 않았어요.'));
  assert.deepEqual(
    strings.filter((value) => /니다|니까|십시오|서버/.test(value)),
    [],
  );
});
