import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadModule() {
  const fileName = 'order-delivery-hold-notice.ts';
  const source = await readFile(new URL(`./${fileName}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (specifier) => {
      throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
    },
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

const {
  CANCELLATION_IN_PROGRESS_STATUSES,
  deliveryHoldNotice,
  isRedeliveryFeePayable,
  nextDeliveryLabel,
  REDELIVERY_FREE_LINE,
  REDELIVERY_UNPAID_NOTICE,
} = await loadModule();

test('기상 보류는 재배송비 없음과 함께 미뤘다고 안내한다', () => {
  assert.deepEqual(
    deliveryHoldNotice({
      reasonCode: 'WEATHER',
      customerResponsible: false,
      redeliveryFee: null,
      redeliveryPayable: false,
    }),
    {
      title: '날씨 때문에 배송을 미뤘어요',
      lines: ['안전한 배송이 어려워 배송을 미뤘어요.', REDELIVERY_FREE_LINE],
    },
  );
});

test('고객 책임 보류는 사유별 제목과 재배송비 결제 안내를 보인다', () => {
  const cases = [
    [
      'ACCESS_UNAVAILABLE',
      '출입이 어려워 배송하지 못했어요',
      '공동현관·출입 방법을 확인하지 못해 배송하지 못했어요.',
    ],
    [
      'ADDRESS_ISSUE',
      '주소를 찾지 못해 배송하지 못했어요',
      '적어 주신 주소로 배송지를 찾지 못했어요.',
    ],
    [
      'CUSTOMER_UNREACHABLE',
      '연락이 닿지 않아 배송하지 못했어요',
      '받는 분과 연락이 닿지 않아 배송하지 못했어요.',
    ],
    ['OTHER', '배송하지 못했어요', '배송을 진행하지 못했어요.'],
  ];
  for (const [reasonCode, title, sentence] of cases) {
    assert.deepEqual(
      deliveryHoldNotice({
        reasonCode,
        customerResponsible: true,
        redeliveryFee: 3000,
        redeliveryPayable: true,
      }),
      { title, lines: [sentence, '재배송비 3,000원을 결제하면 다시 배송해요.'] },
      reasonCode,
    );
  }
});

test('재배송비를 이미 결제했으면 결제 요청 문장을 빼고 사유만 남긴다', () => {
  assert.deepEqual(
    deliveryHoldNotice({
      reasonCode: 'ADDRESS_ISSUE',
      customerResponsible: true,
      redeliveryFee: 3000,
      redeliveryPayable: false,
    }).lines,
    ['적어 주신 주소로 배송지를 찾지 못했어요.'],
  );
});

test('고객 책임이 아닌 보류는 재배송비가 없다고 안내하고, 그 밖 사유는 저희 사정이라고 말한다', () => {
  assert.deepEqual(
    deliveryHoldNotice({
      reasonCode: 'OTHER',
      customerResponsible: false,
      redeliveryFee: null,
      redeliveryPayable: false,
    }),
    {
      title: '배송을 잠시 미뤘어요',
      lines: ['저희 사정으로 배송이 늦어지고 있어요.', REDELIVERY_FREE_LINE],
    },
  );
  assert.deepEqual(
    deliveryHoldNotice({
      reasonCode: 'ACCESS_UNAVAILABLE',
      customerResponsible: false,
      redeliveryFee: null,
      redeliveryPayable: false,
    }).lines,
    ['공동현관·출입 방법을 확인하지 못해 배송하지 못했어요.', REDELIVERY_FREE_LINE],
  );
});

test('수령 거부는 다른 고객 사유처럼 사유 문구와 재배송비 결제 안내를 보인다', () => {
  assert.deepEqual(
    deliveryHoldNotice({
      reasonCode: 'RECEIPT_REFUSED',
      customerResponsible: true,
      redeliveryFee: 10000,
      redeliveryPayable: true,
    }),
    {
      title: '수령을 거부하셔서 배송하지 못했어요',
      lines: [
        '받는 분이 상품 수령을 거부하셔서 배송하지 못했어요.',
        '재배송비 10,000원을 결제하면 다시 배송해요.',
      ],
    },
  );
});

test('상품 파손은 가게 취소·환불 안내만 보이고 재배송비 없음 줄을 붙이지 않는다', () => {
  const notice = deliveryHoldNotice({
    reasonCode: 'PRODUCT_DAMAGED',
    customerResponsible: false,
    redeliveryFee: null,
    redeliveryPayable: false,
  });
  assert.deepEqual(notice, {
    title: '상품이 파손돼 배송하지 못했어요',
    lines: ['배송 중 상품이 파손돼 배송하지 못했어요. 가게에서 주문 취소·환불을 진행해요.'],
  });
  assert.ok(!notice.lines.includes(REDELIVERY_FREE_LINE));
});

test('어떤 문구에도 내부 용어(고객 책임·보류 코드)가 드러나지 않는다', () => {
  for (const reasonCode of [
    'WEATHER',
    'ACCESS_UNAVAILABLE',
    'ADDRESS_ISSUE',
    'CUSTOMER_UNREACHABLE',
    'RECEIPT_REFUSED',
    'PRODUCT_DAMAGED',
    'OTHER',
  ]) {
    for (const customerResponsible of [true, false]) {
      const notice = deliveryHoldNotice({
        reasonCode,
        customerResponsible,
        redeliveryFee: customerResponsible ? 5000 : null,
        redeliveryPayable: customerResponsible,
      });
      const text = [notice.title, ...notice.lines, REDELIVERY_UNPAID_NOTICE].join(' ');
      assert.doesNotMatch(text, /고객 책임|[A-Z_]{4,}/, `${reasonCode}/${customerResponsible}`);
    }
  }
});

const redeliveryPayment = (status, extra = {}) => ({
  required: true,
  status,
  canPay: false,
  paid: false,
  requiresRecovery: false,
  ...extra,
});

test('재배송비를 지금 결제할 수 있는지는 상태마다 한 함수가 정한다', () => {
  const cases = [
    ['결제 전', redeliveryPayment('MISSING', { canPay: true }), true],
    ['결제를 마저 할 주문', redeliveryPayment('PENDING', { canPay: true }), true],
    ['결제 완료', redeliveryPayment('PAID', { paid: true }), false],
    ['재배송비 없음', redeliveryPayment('NOT_REQUIRED', { required: false }), false],
    ['취소 진행 중(결제 전)', redeliveryPayment('MISSING'), false],
    ['취소 진행 중(결제 중)', redeliveryPayment('PENDING'), false],
    ...['MISSING', 'FAILED', 'REFUNDED', 'MISMATCHED'].map((status) => [
      `고객센터 확인(${status})`,
      redeliveryPayment(status, { requiresRecovery: true }),
      false,
    ]),
  ];
  for (const [name, payment, expected] of cases) {
    assert.equal(isRedeliveryFeePayable(payment), expected, name);
  }
});

test('결제 확인이 멈춘 재배송비는 결제할 수 있다는 응답이 와도 결제하라고 하지 않는다', () => {
  for (const [status, overrides] of [
    ['PENDING', {}],
    ['PENDING', { canPay: true }],
    ['FAILED', { requiresRecovery: true }],
    ['MISMATCHED', { requiresRecovery: true }],
  ]) {
    const payment = redeliveryPayment(status, { ...overrides, onHold: true });
    const name = `${status} ${JSON.stringify(overrides)}`;
    assert.equal(isRedeliveryFeePayable(payment), false, name);
    assert.equal(nextDeliveryLabel(payment), null, name);
    assert.equal(nextDeliveryLabel(payment, 'REFUND_FAILED'), null, name);
    const { lines } = deliveryHoldNotice({
      reasonCode: 'CUSTOMER_UNREACHABLE',
      customerResponsible: true,
      redeliveryFee: 3000,
      redeliveryPayable: isRedeliveryFeePayable(payment),
    });
    assert.doesNotMatch(lines.join(' '), /결제하면 다시 배송해요|재배송비는 없어요/, name);
  }
  assert.equal(
    isRedeliveryFeePayable(redeliveryPayment('PENDING', { canPay: true, onHold: false })),
    true,
  );
});

test('재배송비를 내지 않았는데 지금 결제할 수 없으면 결제 요청 문장만 빠진다', () => {
  for (const reasonCode of [
    'ACCESS_UNAVAILABLE',
    'ADDRESS_ISSUE',
    'CUSTOMER_UNREACHABLE',
    'RECEIPT_REFUSED',
    'OTHER',
  ]) {
    const input = { reasonCode, customerResponsible: true, redeliveryFee: 3000 };
    const payable = deliveryHoldNotice({ ...input, redeliveryPayable: true });
    const blocked = deliveryHoldNotice({ ...input, redeliveryPayable: false });
    assert.equal(blocked.title, payable.title, reasonCode);
    assert.deepEqual(blocked.lines, payable.lines.slice(0, 1), reasonCode);
    // 재배송비가 있는 주문이므로 "재배송비는 없어요."가 대신 나오면 안 된다.
    assert.ok(!blocked.lines.includes(REDELIVERY_FREE_LINE), reasonCode);
  }
});

test('주문 상세 보류 안내는 결제 가능 여부를 이 함수로 넘긴다', async () => {
  const detailSource = await readFile(
    new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    detailSource,
    /deliveryHoldNotice\(\{[^}]*redeliveryPayable: redeliveryFeePayable,[^}]*\}\)/,
  );
});

test('재배송비를 지금 결제할 수 있으면 다음 배송 앞에 결제 조건을 붙인다', () => {
  // 아직 결제를 시작하지 않음 / 결제를 시작했지만 끝내지 않음
  for (const status of ['MISSING', 'PENDING']) {
    assert.equal(
      nextDeliveryLabel(redeliveryPayment(status, { canPay: true })),
      '결제하면 다음 배송',
      status,
    );
  }
});

test('재배송비를 냈거나 재배송비가 없으면 다음 배송 그대로다', () => {
  assert.equal(nextDeliveryLabel(redeliveryPayment('PAID', { paid: true })), '다음 배송');
  assert.equal(
    nextDeliveryLabel(redeliveryPayment('NOT_REQUIRED', { required: false })),
    '다음 배송',
  );
});

test('재배송비를 내지 않았고 지금 결제할 수도 없으면 다음 배송 줄을 숨긴다', () => {
  // 고객센터 확인이 필요한 결제
  for (const status of ['MISSING', 'FAILED', 'REFUNDED', 'MISMATCHED']) {
    assert.equal(
      nextDeliveryLabel(redeliveryPayment(status, { requiresRecovery: true })),
      null,
      status,
    );
  }
  // 주문 취소가 진행 중이라 서버가 결제를 막은 상태. 취소 값을 읽지 못해도 결제 상태만으로 숨긴다.
  for (const status of ['MISSING', 'PENDING']) {
    assert.equal(nextDeliveryLabel(redeliveryPayment(status)), null, status);
  }
});

test('주문 상세의 제목과 결제 버튼은 같은 결제 가능 조건을 쓴다', async () => {
  const detailSource = await readFile(
    new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    detailSource,
    /const redeliveryFeePayable =\s*redeliveryRefusal === null && isRedeliveryFeePayable\(redeliveryPayment\);/,
  );
  assert.match(
    detailSource,
    /orderStatusTitle\(isCancelled \? 'CANCELLED' : displayStatus, \{\s*holdActive,\s*redeliveryFeePayable,?\s*\}\)/,
  );
  assert.match(detailSource, /\{redeliveryFeePayable && \(\s*<>[\s\S]*?'재배송비 결제'\}/);
  assert.doesNotMatch(detailSource, /redeliveryPayment\.canPay/);
});

test('주문 취소가 진행 중이면 재배송비와 상관없이 다음 배송 줄을 숨긴다', () => {
  const payments = [
    redeliveryPayment('NOT_REQUIRED', { required: false }),
    redeliveryPayment('PAID', { paid: true }),
    redeliveryPayment('MISSING', { canPay: true }),
    redeliveryPayment('PENDING'),
  ];
  for (const cancellationStatus of [
    'REFUNDING',
    'LOCAL_PENDING',
    'LOCAL_FAILED',
    'REFUND_FAILED',
  ]) {
    for (const payment of payments) {
      assert.equal(
        nextDeliveryLabel(payment, cancellationStatus),
        null,
        `${cancellationStatus}/${payment.status}`,
      );
    }
  }
  // 취소 기록이 없거나 진행 중이 아닌 값이면 재배송비 상태만 본다.
  for (const cancellationStatus of [undefined, null, 'COMPLETED', 'UNKNOWN']) {
    assert.equal(
      nextDeliveryLabel(redeliveryPayment('PAID', { paid: true }), cancellationStatus),
      '다음 배송',
      String(cancellationStatus),
    );
  }
});

test('취소가 진행 중인 상태 목록은 API와 같다', async () => {
  const apiSource = await readFile(
    new URL('../../../api/src/orders/order-cancellation-state.ts', import.meta.url),
    'utf8',
  );
  const block = /CANCELLATION_IN_PROGRESS_STATUSES = \[([^\]]*)\]/.exec(apiSource);
  assert.ok(block);
  const apiStatuses = [...block[1].matchAll(/'([A-Z_]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...CANCELLATION_IN_PROGRESS_STATUSES].sort(), apiStatuses.sort());
});

test('주문 상세 보류 안내는 이 라벨로 다음 배송 줄을 쓴다', async () => {
  const detailSource = await readFile(
    new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    detailSource,
    /const nextDeliveryLine = nextDeliveryLabel\(\s*redeliveryPayment,\s*detail\.cancellationStatus,?\s*\);/,
  );
  // 라벨이 null이면 날짜까지 줄 전체를 그리지 않는다.
  assert.match(
    detailSource,
    /\{nextDeliveryLine && detail\.deliveryHold\.nextDeliveryAt && \(\s*<p className="m-0 text-sm">\s*\{nextDeliveryLine\}: \{formatDateTime\(detail\.deliveryHold\.nextDeliveryAt\)\}/,
  );
});
