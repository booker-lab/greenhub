import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  allowedBuckets,
  CHECKS,
  checkData,
  evaluate,
  evaluatePayments,
  isOwnStorageUrl,
  READ_FIELDS,
  summarize,
  toMarkdown,
} from './pre-deploy-check.mjs';

const buckets = allowedBuckets('green-e4fe3');
const own =
  'https://firebasestorage.googleapis.com/v0/b/green-e4fe3.appspot.com/o/products%2Fs1%2Fa.jpg?alt=media';

test('자사 bucket 다운로드·GCS URL만 자사 이미지로 본다', () => {
  assert.equal(isOwnStorageUrl(own, buckets), true);
  assert.equal(
    isOwnStorageUrl(
      'https://storage.googleapis.com/green-e4fe3.firebasestorage.app/products/s1/a.jpg',
      buckets,
    ),
    true,
  );
  assert.equal(
    isOwnStorageUrl('https://firebasestorage.googleapis.com/v0/b/other.appspot.com/o/x', buckets),
    false,
  );
  assert.equal(isOwnStorageUrl('https://cdn.example.com/a.jpg', buckets), false);
  assert.equal(
    isOwnStorageUrl(
      'http://firebasestorage.googleapis.com/v0/b/green-e4fe3.appspot.com/o/x',
      buckets,
    ),
    false,
  );
  assert.equal(isOwnStorageUrl(42, buckets), false);
});

test('정상 데이터는 모든 점검을 통과한다', () => {
  const result = summarize(
    evaluate(
      {
        orders: [
          { id: 'o1', data: { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } } },
          { id: 'o2', data: { deliveryHold: { redeliveryFee: 3000 } } },
          { id: 'o3', data: { deliveryHold: { redeliveryFee: null } } },
        ],
        stores: [{ id: 's1', data: { ownerId: 'u1' } }],
        users: [{ id: 'u1', data: { role: 'seller', storeId: 's1' } }],
        products: [
          { id: 'p1', data: { images: [own] } },
          { id: 'p2', data: {} },
        ],
      },
      { buckets },
    ),
  );
  assert.equal(result.ok, true);
  assert.ok(result.checks.every((check) => check.count === 0));
});

test('각 위험 데이터를 해당 점검에 문서 ID로 잡는다', () => {
  const findings = evaluate(
    {
      orders: [
        { id: 'cancelling', data: { cancellation: { status: 'REFUND_FAILED' } } },
        { id: 'fee-big', data: { deliveryHold: { redeliveryFee: 50_001 } } },
        { id: 'fee-frac', data: { deliveryHold: { redeliveryFee: 3000.5 } } },
        { id: 'fee-negative', data: { deliveryHold: { redeliveryFee: -1 } } },
      ],
      stores: [
        { id: 's1', data: { ownerId: 'admin-1' } },
        { id: 's2', data: { ownerId: 'u2' } },
        { id: 's3', data: { ownerId: 'u2' } },
        { id: 's4', data: {} },
      ],
      users: [
        { id: 'admin-1', data: { role: 'admin' } },
        { id: 'u2', data: { role: 'seller', storeId: 's2' } },
        { id: 'u3', data: { role: 'seller', storeId: 's1' } },
      ],
      products: [{ id: 'p-ext', data: { images: [own, 'https://cdn.example.com/a.jpg'] } }],
    },
    { buckets },
  );
  assert.deepEqual(findings.cancellationInProgress, ['cancelling']);
  assert.deepEqual(findings.invalidRedeliveryFee, ['fee-big', 'fee-frac', 'fee-negative']);
  assert.deepEqual(findings.storeOwnerNotSeller, ['s1', 's4']);
  assert.deepEqual(findings.ownerWithMultipleStores, ['u2']);
  assert.deepEqual(findings.sellerStoreOwnerMismatch, ['u3']);
  assert.deepEqual(findings.productImageNotOwnBucket, ['p-ext']);
  assert.equal(summarize(findings).ok, false);
});

test('관리자 겸 판매자 계정은 자기 매장의 정상 소유자다', () => {
  const check = (users, stores) => {
    const found = evaluate({ orders: [], products: [], users, stores }, { buckets });
    return [found.storeOwnerNotSeller, found.sellerStoreOwnerMismatch];
  };
  const dual = { id: 'dual', data: { role: 'admin', storeId: 's1' } };
  const store = (id, ownerId) => ({ id, data: { ownerId } });
  assert.deepEqual(check([dual], [store('s1', 'dual')]), [[], []]);
  // 매장이 없는 관리자는 판매자 연결을 보지 않는다.
  assert.deepEqual(check([{ id: 'plain', data: { role: 'admin' } }], []), [[], []]);
  // 다른 매장에 연결된 겸직 계정이 소유한 매장과, 소유자가 다른 매장에 연결된 겸직 계정은 잡는다.
  assert.deepEqual(check([dual], [store('s1', 'dual'), store('s2', 'dual')]), [['s2'], []]);
  assert.deepEqual(
    check([dual, { id: 'u2', data: { role: 'seller', storeId: 's1' } }], [store('s1', 'u2')]),
    [[], ['dual']],
  );
  assert.deepEqual(
    check([{ id: 'driver', data: { role: 'driver', storeId: 's1' } }], [store('s1', 'driver')]),
    [['s1'], []],
  );
});

test('요약은 건수와 찾는 곳만 싣는다', () => {
  const ids = Array.from({ length: 25 }, (_, index) => `o${index}`);
  const [check] = summarize({ cancellationInProgress: ids }).checks;
  assert.equal(check.count, 25);
  assert.deepEqual(Object.keys(check).sort(), ['count', 'find', 'key', 'label', 'ok', 'when']);
  for (const [key, { find }] of Object.entries(CHECKS)) {
    assert.match(find, /^(판매자 앱|관리자 콘솔|Firestore) /, key);
    assert.doesNotMatch(find, /\|/, key);
  }
});

const NOW = Date.parse('2027-01-10T12:20:00.000Z');
const hoursAgo = (hours) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();
const timestamp = (iso) => ({ toMillis: () => Date.parse(iso) });
const paymentFindings = (input) =>
  evaluatePayments({ orders: [], charges: [], rounds: [], ...input }, { nowMs: NOW });

test('주문을 받는 회차는 API가 계산하는 상태로 센다', () => {
  const schedule = { orderOpenAt: hoursAgo(1), orderCloseAt: hoursAgo(-1) };
  const ended = { orderOpenAt: hoursAgo(5), orderCloseAt: hoursAgo(1) };
  const later = { orderOpenAt: hoursAgo(-1), orderCloseAt: hoursAgo(-5) };
  const { acceptingRounds } = paymentFindings({
    rounds: [
      { id: 'open', data: { status: 'OPEN', schedule } },
      { id: 'scheduled-started', data: { status: 'SCHEDULED', schedule } },
      { id: 'full', data: { status: 'CLOSED', closeReason: 'CAPACITY', schedule } },
      { id: 'open-unreadable', data: { status: 'OPEN' } },
      { id: 'open-ended', data: { status: 'OPEN', schedule: ended } },
      { id: 'scheduled-later', data: { status: 'SCHEDULED', schedule: later } },
      { id: 'closed', data: { status: 'CLOSED', closeReason: 'MANUAL', schedule } },
      {
        id: 'cancelling',
        data: { status: 'OPEN', schedule, cancellation: { status: 'CANCELLING' } },
      },
      { id: 'cancelled', data: { status: 'CANCELLED', schedule } },
    ],
  });
  assert.deepEqual(acceptingRounds, ['open', 'scheduled-started', 'full', 'open-unreadable']);
});

test('끝나지 않은 결제·재배송비를 항목마다 문서 ID로 잡는다', () => {
  const held = { paymentContextHold: { status: 'HELD' } };
  const mismatch = { reason: 'payment_context_mismatch' };
  const findings = paymentFindings({
    orders: [
      { id: 'pending', data: { status: 'PENDING' } },
      { id: 'held', data: { status: 'PENDING', ...held } },
      { id: 'released', data: { status: 'ACCEPTED', paymentContextHold: { status: 'RELEASED' } } },
      { id: 'refunding', data: { finalizationRefund: { ...mismatch, status: 'REQUESTED' } } },
      { id: 'refunded', data: { finalizationRefund: { ...mismatch, status: 'REFUNDED' } } },
      {
        id: 'late',
        data: { status: 'CANCELLED', cancelReason: 'timeout', updatedAt: timestamp(hoursAgo(71)) },
      },
      {
        id: 'old',
        data: { status: 'CANCELLED', cancelReason: 'timeout', updatedAt: timestamp(hoursAgo(73)) },
      },
      {
        id: 'by-customer',
        data: { status: 'CANCELLED', cancelReason: '고객 요청', updatedAt: timestamp(hoursAgo(1)) },
      },
      {
        id: 'before-payment',
        data: {
          status: 'CANCELLED',
          cancelReason: 'customer_cancelled',
          cancelledBeforePaymentAt: timestamp(hoursAgo(71)),
        },
      },
      {
        id: 'before-payment-old',
        data: { status: 'CANCELLED', cancelledBeforePaymentAt: timestamp(hoursAgo(73)) },
      },
      { id: 'waiting', data: { status: 'DELIVERY_HELD' } },
      { id: 'done', data: { status: 'DELIVERED' } },
      {
        id: 'revised-unpaid',
        data: {
          status: 'DELIVERY_HELD',
          redeliveryChargeRevision: 1,
          deliveryHold: { redeliveryFee: 5000, resolvedAt: null },
        },
      },
      {
        id: 'revised-paid',
        data: {
          status: 'PREPARING',
          redeliveryChargeRevision: 1,
          redeliveryChargeId: 'paid-waiting',
          deliveryHold: { redeliveryFee: 5000, resolvedAt: null },
        },
      },
      {
        id: 'revised-waived',
        data: {
          status: 'PREPARING',
          redeliveryChargeRevision: 1,
          deliveryHold: { redeliveryFee: 0, resolvedAt: null },
        },
      },
    ],
    charges: [
      { id: 'charge-pending', data: { status: 'PENDING' } },
      { id: 'charge-held', data: { status: 'PENDING', ...held } },
      { id: 'charge-failed', data: { status: 'FAILED', failedAt: timestamp(hoursAgo(2)) } },
      {
        id: 'charge-mismatch',
        data: { status: 'PAID', paymentContextMismatch: { field: 'currency' } },
      },
      { id: 'charge-mismatch-refunded', data: { status: 'REFUNDED', paymentContextMismatch: {} } },
      {
        id: 'charge-cancelled',
        data: { status: 'PAID', providerCancelledAt: timestamp(hoursAgo(9)) },
      },
      // 다시 출발했거나 끝난 재배송의 취소는 서버를 되돌려도 달라질 것이 없다. 주문을 찾지 못하면 센다.
      {
        id: 'charge-cancelled-waiting',
        data: { status: 'PAID', orderId: 'waiting', providerCancelledAt: timestamp(hoursAgo(9)) },
      },
      {
        id: 'charge-cancelled-done',
        data: { status: 'PAID', orderId: 'done', providerCancelledAt: timestamp(hoursAgo(9)) },
      },
      { id: 'paid-waiting', data: { status: 'PAID', orderId: 'waiting' } },
      { id: 'paid-done', data: { status: 'PAID', orderId: 'done' } },
    ],
  });
  assert.deepEqual(findings, {
    acceptingRounds: [],
    pendingOrders: ['pending', 'held'],
    pendingCharges: ['charge-pending', 'charge-held'],
    recentlyClosedUnpaidOrders: ['late', 'before-payment'],
    recentlyFailedCharges: ['charge-failed'],
    heldOrders: ['held'],
    heldCharges: ['charge-held'],
    mismatchedPaidCharges: ['charge-mismatch'],
    providerCancelledPaidCharges: ['charge-cancelled', 'charge-cancelled-waiting'],
    unfinishedContextRefunds: ['refunding'],
    unpaidRevisedFees: ['revised-unpaid'],
    paidChargesAwaitingRedelivery: ['charge-cancelled-waiting', 'paid-waiting'],
  });
});

test('판정에 쓰는 칸만 읽고, 결과에 개인정보와 문서 ID를 싣지 않는다', async () => {
  const old = '2020-01-01T00:00:00.000Z';
  const docs = {
    orders: [
      {
        status: 'PENDING',
        buyerName: '홍길동',
        buyerPhone: '01012345678',
        cancellation: { status: 'REFUNDING' },
        paymentContextHold: { status: 'HELD' },
        finalizationRefund: { reason: 'payment_context_mismatch', status: 'REQUESTED' },
      },
      { status: 'CANCELLED', cancelReason: 'timeout', updatedAt: hoursAgo(1) },
      {
        status: 'DELIVERY_HELD',
        redeliveryChargeRevision: 1,
        deliveryHold: { redeliveryFee: 50_001 },
      },
    ],
    orderCharges: [
      { status: 'PENDING', orderId: 'orders-2', paymentContextHold: { status: 'HELD' } },
      { status: 'FAILED', orderId: 'orders-2', failedAt: hoursAgo(1) },
      {
        status: 'PAID',
        orderId: 'orders-2',
        paymentContextMismatch: { field: 'currency' },
        providerCancelledAt: old,
      },
    ],
    saleRounds: [{ status: 'OPEN' }],
    stores: [{ ownerId: 'users-9' }, { ownerId: 'users-9' }],
    users: [{ role: 'seller', storeId: 'stores-0', name: '홍길동' }],
    products: [{ images: ['https://cdn.example.com/a.jpg'] }],
  };
  const read = [];
  // select()는 고른 칸만 돌려주지만, 여기서는 결과에 새지 않는지까지 보려고 문서를 통째로 준다.
  const db = {
    collection: (name) => ({
      select: (...fields) => ({
        get: async () => {
          read.push([name, fields]);
          return {
            docs: (docs[name] ?? []).map((data, i) => ({ id: `${name}-${i}`, data: () => data })),
          };
        },
      }),
    }),
  };
  const result = await checkData(db, { buckets, nowMs: NOW });
  assert.deepEqual(Object.fromEntries(read), { ...READ_FIELDS });
  assert.doesNotMatch(
    Object.values(READ_FIELDS).flat().join(' '),
    /name|phone|address|note|gift|email|label/i,
  );
  // 모든 항목이 걸린 자료에서도 나가는 글(로그 JSON과 표)에 문서 ID가 없다.
  assert.ok(result.checks.every(({ count }) => count > 0));
  const output = `${JSON.stringify(result)}${toMarkdown(result)}`;
  assert.doesNotMatch(output, /홍길동|01012345678|cdn\.example/);
  assert.doesNotMatch(output, /(?:orders|orderCharges|saleRounds|stores|users|products)-\d/);
  assert.match(
    output,
    /\| ⚠️ 결제 대기\(PENDING\) 주문 \| 1 \| .* \| 관리자 콘솔 주문의 '결제 대기' 탭 \|/,
  );
  // 모든 항목이 결과에 있다.
  assert.deepEqual(result.checks.map(({ key }) => key).sort(), Object.keys(CHECKS).sort());

  // 자료가 없으면 모두 0건이고 찾는 곳도 적지 않는다.
  for (const name of Object.keys(docs)) docs[name] = [{}];
  docs.stores = [];
  const empty = await checkData(db, { buckets, nowMs: NOW });
  assert.ok(empty.checks.every(({ count }) => count === 0));
  assert.doesNotMatch(toMarkdown(empty), /Firestore|관리자 콘솔/);
});

test('참고 건수는 0건이 아니어도 걸린 것으로 보지 않는다', () => {
  assert.equal(summarize({ paidChargesAwaitingRedelivery: ['c1'] }).ok, true);
  assert.equal(summarize({ heldOrders: ['o1'] }).ok, false);
});

test('workflow: 키는 점검 단계에만 넘기고, 0건이 아니어도 경고로만 남긴다', () => {
  const workflow = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/prod-config-check.yml', import.meta.url)),
    'utf8',
  );
  const job = workflow.slice(
    workflow.indexOf('\n  data-check:'),
    workflow.indexOf('\n  index-drift:'),
  );
  assert.match(
    job,
    /github\.actor == github\.repository_owner && github\.triggering_actor == github\.repository_owner/,
  );
  assert.match(job, /pre-deploy-check\.mjs --warn-only --expect-project=green-e4fe3/);
  assert.equal(job.match(/secrets\./g).length, 1);
  assert.ok(job.indexOf('pnpm install') < job.indexOf('secrets.'));
});
