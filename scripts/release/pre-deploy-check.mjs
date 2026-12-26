#!/usr/bin/env node
/**
 * 배포·되돌리기 전 운영 데이터 점검(읽기 전용). 회차 런북 §10·§11.2가 0건인지 보라고 하는 항목을 한 번에 센다.
 * 평소에는 `.github/workflows/prod-config-check.yml`의 "운영 데이터 점검"으로 실행한다.
 *
 *   FIREBASE_SERVICE_ACCOUNT_JSON='…' node scripts/release/pre-deploy-check.mjs
 *   node scripts/release/pre-deploy-check.mjs              # apps/api/firebase-adminsdk.json 사용
 *   node scripts/release/pre-deploy-check.mjs --bucket=green-e4fe3.appspot.com
 *   node scripts/release/pre-deploy-check.mjs --warn-only --expect-project=green-e4fe3   # workflow
 *
 * Firestore 읽기만 하고, 판정에 쓰는 칸만 골라 읽는다(이름·전화·주소는 읽지 않는다). Actions 기록은 공개라 건수만 내고
 * 문서 ID는 내지 않는다. 대신 항목마다 어디서 찾는지 적는다. 없는 칸(그 기능이 나가기 전)은 0건이 된다.
 * 하나라도 걸리면 exit 1이다. 어떤 항목이 0건이어야 하는지는 하려는 일마다 다르므로 workflow는 `--warn-only`로
 * 경고만 남긴다. 읽지 못하면 언제나 exit 2다. GITHUB_STEP_SUMMARY가 있으면 같은 결과를 표로 덧붙인다.
 */
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CANCELLATION_IN_PROGRESS_STATUSES = [
  'REFUNDING',
  'LOCAL_PENDING',
  'LOCAL_FAILED',
  'REFUND_FAILED',
];
export const MAX_REDELIVERY_FEE_KRW = 50_000;
/** 닫힌 주문·실패한 재배송비의 결제 완료 웹훅이 늦게 올 수 있는 기간. API의 늦은 결제 확인과 같다. */
export const LATE_PAYMENT_LOOKBACK_MS = 72 * 60 * 60 * 1000;
const SYSTEM_CLOSE_REASONS = ['timeout', 'payment_failed'];
const PAYMENT_HELD_STATUS = 'HELD';
const REFUNDED_STATUS = 'REFUNDED';
const CONTEXT_MISMATCH_REASON = 'payment_context_mismatch';
/** 재배송비 결제에 기대어 다시 배송할 주문 상태. */
const REDELIVERY_WAITING_STATUSES = ['DELIVERY_HELD', 'PREPARING'];

/** 프로젝트 기본 bucket 두 이름과 지정 bucket. API `resolveAllowedImageBuckets`와 같은 규칙. */
export function allowedBuckets(projectId, extraBucket) {
  const buckets = new Set();
  if (projectId) {
    buckets.add(`${projectId}.appspot.com`);
    buckets.add(`${projectId}.firebasestorage.app`);
  }
  if (extraBucket) buckets.add(extraBucket);
  return buckets;
}

/** 자사 bucket의 Firebase 다운로드 URL 또는 GCS 공개 URL인지. */
export function isOwnStorageUrl(value, buckets) {
  if (typeof value !== 'string') return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const segments = url.pathname.split('/');
  if (url.host === 'firebasestorage.googleapis.com') {
    return segments.length === 6 && segments[1] === 'v0' && buckets.has(segments[3]);
  }
  if (url.host === 'storage.googleapis.com') {
    return segments.length >= 3 && buckets.has(segments[1]);
  }
  return false;
}

/**
 * 순수 판정. 입력은 `{ id, data }` 배열들이고 결과는 점검별 걸린 문서 ID 목록이다.
 */
export function evaluate({ orders, stores, users, products }, { buckets }) {
  const usersById = new Map(users.map((user) => [user.id, user.data]));
  const storesById = new Map(stores.map((store) => [store.id, store.data]));

  const cancellationInProgress = orders
    .filter((order) => CANCELLATION_IN_PROGRESS_STATUSES.includes(order.data?.cancellation?.status))
    .map((order) => order.id);

  const invalidRedeliveryFee = orders
    .filter((order) => {
      const fee = order.data?.deliveryHold?.redeliveryFee;
      if (fee === null || fee === undefined) return false;
      return !Number.isInteger(fee) || fee < 0 || fee > MAX_REDELIVERY_FEE_KRW;
    })
    .map((order) => order.id);

  // 관리자 겸 판매자 계정(role=admin에 storeId가 있음, CL-52)도 그 매장의 정상 소유자다.
  const storeOwnerNotSeller = stores
    .filter((store) => {
      const owner = usersById.get(store.data?.ownerId);
      return owner?.role !== 'seller' && !(owner?.role === 'admin' && owner.storeId === store.id);
    })
    .map((store) => store.id);

  const storesByOwner = new Map();
  for (const store of stores) {
    const owner = store.data?.ownerId;
    if (!owner) continue;
    storesByOwner.set(owner, [...(storesByOwner.get(owner) ?? []), store.id]);
  }
  const ownerWithMultipleStores = [...storesByOwner.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([owner]) => owner);

  const sellerStoreOwnerMismatch = users
    .filter((user) => ['seller', 'admin'].includes(user.data?.role) && user.data?.storeId)
    .filter((user) => storesById.get(user.data.storeId)?.ownerId !== user.id)
    .map((user) => user.id);

  const productImageNotOwnBucket = products
    .filter((product) => {
      const images = Array.isArray(product.data?.images) ? product.data.images : [];
      return images.some((image) => !isOwnStorageUrl(image, buckets));
    })
    .map((product) => product.id);

  return {
    cancellationInProgress,
    invalidRedeliveryFee,
    storeOwnerNotSeller,
    ownerWithMultipleStores,
    sellerStoreOwnerMismatch,
    productImageNotOwnBucket,
  };
}

/** Firestore Timestamp·ISO 문자열·숫자를 epoch ms로. 읽을 수 없으면 NaN. */
function toMillis(value) {
  if (typeof value === 'number') return value;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}

/**
 * 지금 주문을 받을 수 있는 회차인지. 저장된 상태가 아니라 API가 계산하는 상태(`resolveAutomaticState`)를 따른다:
 * SCHEDULED도 주문 시작 시각이 지나면 열리고, 자리가 차서 닫힌 회차도 자리가 나면 다시 열린다.
 */
function mayAcceptOrders(round, nowMs) {
  if (round?.cancellation) return false;
  const reopenable = round?.status === 'CLOSED' && round.closeReason === 'CAPACITY';
  if (!['SCHEDULED', 'OPEN'].includes(round?.status) && !reopenable) return false;
  const openAt = toMillis(round.schedule?.orderOpenAt);
  const closeAt = toMillis(round.schedule?.orderCloseAt);
  // 시각을 읽을 수 없으면 저장된 상태로 본다.
  if (Number.isNaN(openAt) || Number.isNaN(closeAt)) return round.status === 'OPEN';
  return openAt <= nowMs && nowMs < closeAt;
}

/** 결제·재배송비·회차 판정(순수). 서버 버전을 바꾸기 전에 끝나 있어야 하는 결제를 찾는다. */
export function evaluatePayments({ orders, charges, rounds }, { nowMs }) {
  const ordersById = new Map(orders.map((order) => [order.id, order.data]));
  const pick = (docs, match) => docs.filter(({ data }) => match(data ?? {})).map(({ id }) => id);
  const awaitingRedelivery = (order) => REDELIVERY_WAITING_STATUSES.includes(order?.status);
  const recent = (value) => nowMs - toMillis(value) <= LATE_PAYMENT_LOOKBACK_MS;
  const held = (data) => data.paymentContextHold?.status === PAYMENT_HELD_STATUS;
  const paidCharge = (match) => (data) => data.status === 'PAID' && match(data);

  return {
    acceptingRounds: pick(rounds, (data) => mayAcceptOrders(data, nowMs)),
    pendingOrders: pick(orders, (data) => data.status === 'PENDING'),
    pendingCharges: pick(charges, (data) => data.status === 'PENDING'),
    recentlyClosedUnpaidOrders: pick(
      orders,
      (data) =>
        data.status === 'CANCELLED' &&
        ((SYSTEM_CLOSE_REASONS.includes(data.cancelReason) && recent(data.updatedAt)) ||
          recent(data.cancelledBeforePaymentAt)),
    ),
    recentlyFailedCharges: pick(
      charges,
      (data) => data.status === 'FAILED' && recent(data.failedAt ?? data.updatedAt),
    ),
    heldOrders: pick(orders, held),
    heldCharges: pick(charges, held),
    mismatchedPaidCharges: pick(
      charges,
      paidCharge((data) => Boolean(data.paymentContextMismatch)),
    ),
    providerCancelledPaidCharges: pick(
      charges,
      // 재배송이 이미 출발했거나 끝난 주문은 서버 버전이 바뀌어도 달라질 것이 없다. 주문을 찾지 못하면 센다.
      paidCharge((data) => {
        const order = ordersById.get(data.orderId);
        return Boolean(data.providerCancelledAt) && (!order || awaitingRedelivery(order));
      }),
    ),
    unfinishedContextRefunds: pick(
      orders,
      ({ finalizationRefund: refund }) =>
        refund?.reason === CONTEXT_MISMATCH_REASON && refund.status !== REFUNDED_STATUS,
    ),
    unpaidRevisedFees: pick(orders, (data) => {
      const hold = data.deliveryHold;
      if (!(data.redeliveryChargeRevision > 0 && hold?.redeliveryFee > 0) || hold.resolvedAt) {
        return false;
      }
      return (
        awaitingRedelivery(data) &&
        charges.every(
          ({ id, data: charge }) => id !== data.redeliveryChargeId || charge?.status !== 'PAID',
        )
      );
    }),
    paidChargesAwaitingRedelivery: pick(
      charges,
      paidCharge((data) => awaitingRedelivery(ordersById.get(data.orderId))),
    ),
  };
}

const BEFORE_DEPLOY = '배포 전';
const BEFORE_SERVER_CHANGE = '결제 확정 검증(#829)을 배포하거나 되돌리기 전';
const BEFORE_ROLLBACK = '결제 확정 검증(#829)을 되돌리기 전';

/**
 * when: 0건이어야 하는 때(회차 런북 §10·§11.2). null이면 0건을 요구하지 않는 참고 건수다.
 * find: 0건이 아닐 때 찾는 곳. 화면에서 가려낼 수 있으면 화면을, 없으면 Firestore 콘솔에서 거르는 칸을 적는다.
 */
export const CHECKS = Object.freeze({
  acceptingRounds: {
    when: BEFORE_SERVER_CHANGE,
    label: '지금 주문을 받는 회차',
    find: "판매자 앱 회차에서 '판매 중'인 회차, 자리가 차서 '주문 마감'이 된 주문 기간 안의 회차",
  },
  pendingOrders: {
    when: BEFORE_SERVER_CHANGE,
    label: '결제 대기(PENDING) 주문',
    find: "관리자 콘솔 주문의 '결제 대기' 탭",
  },
  pendingCharges: {
    when: BEFORE_SERVER_CHANGE,
    label: '결제 대기(PENDING) 재배송비',
    find: 'Firestore orderCharges에서 status == PENDING, orderId가 그 주문',
  },
  heldOrders: {
    when: BEFORE_ROLLBACK,
    label: '결제 확인이 멈춘 주문',
    find: 'Firestore orders에서 paymentContextHold.status == HELD',
  },
  heldCharges: {
    when: BEFORE_ROLLBACK,
    label: '결제 확인이 멈춘 재배송비',
    find: 'Firestore orderCharges에서 paymentContextHold.status == HELD, orderId가 그 주문',
  },
  mismatchedPaidCharges: {
    when: BEFORE_ROLLBACK,
    label: '받을 수 없어 환불할 결제됨(PAID) 재배송비',
    find: 'Firestore orderCharges에서 paymentContextMismatch != null, 그중 status가 PAID',
  },
  providerCancelledPaidCharges: {
    when: BEFORE_ROLLBACK,
    label: '재배송을 기다리는데 결제사에서 취소된 결제됨(PAID) 재배송비',
    find: 'Firestore orderCharges에서 providerCancelledAt != null, 그중 status가 PAID이고 orderId 주문이 DELIVERY_HELD·PREPARING이거나 없는 것',
  },
  unfinishedContextRefunds: {
    when: BEFORE_ROLLBACK,
    label: '받을 수 없는 결제의 환불이 끝나지 않은 주문',
    find: 'Firestore orders에서 finalizationRefund.reason == payment_context_mismatch, 그중 finalizationRefund.status가 REFUNDED가 아닌 것',
  },
  unpaidRevisedFees: {
    when: '재배송비 고치기가 없는 서버로 되돌리기 전',
    label: '재배송비를 고친 뒤 아직 결제되지 않은 주문',
    find: 'Firestore orders에서 redeliveryChargeRevision > 0, 그중 판매자 앱 주문 상세에 재배송비 결제가 끝나지 않은 것',
  },
  cancellationInProgress: {
    when: BEFORE_DEPLOY,
    label: '취소가 진행 중인 주문(cancellation.status 진행 상태)',
    find: "관리자 콘솔 주문에서 상태 옆에 '환불 진행 중'·'환불 실패'·'취소 처리 중'·'취소 마무리 실패'가 붙은 주문",
  },
  invalidRedeliveryFee: {
    when: BEFORE_DEPLOY,
    label: `재배송비가 정수가 아니거나 0~${MAX_REDELIVERY_FEE_KRW}원 밖인 보류 주문`,
    find: 'Firestore orders를 deliveryHold.redeliveryFee로 정렬해 0보다 작거나 50000보다 큰 것, 정수가 아닌 것',
  },
  storeOwnerNotSeller: {
    when: BEFORE_DEPLOY,
    label: '소유자 계정이 없거나, 판매자도 그 매장의 관리자 겸 판매자도 아닌 매장',
    find: 'Firestore stores의 ownerId로 users 문서를 찾아, 문서가 없거나 role이 seller도 아니고 그 매장을 storeId로 가진 admin도 아닌 것. 역할은 그대로 두고 연결을 바로잡는다',
  },
  ownerWithMultipleStores: {
    when: BEFORE_DEPLOY,
    label: '매장을 2개 이상 가진 계정',
    find: 'Firestore stores를 ownerId로 정렬해 같은 값이 둘 이상인 것',
  },
  sellerStoreOwnerMismatch: {
    when: BEFORE_DEPLOY,
    label: '판매자·관리자 겸 판매자 계정의 storeId 매장 ownerId가 본인이 아님',
    find: 'Firestore users에서 role이 seller 또는 admin이고 storeId가 있는 것, 그중 그 매장의 ownerId가 그 계정이 아닌 것. 역할은 그대로 두고 연결을 바로잡는다',
  },
  productImageNotOwnBucket: {
    when: BEFORE_DEPLOY,
    label: '자사 Storage bucket이 아닌 이미지를 가진 상품',
    find: 'Firestore products의 images에서 주소가 우리 Storage가 아닌 것',
  },
  recentlyClosedUnpaidOrders: {
    when: null,
    label:
      '최근 72시간에 시간 초과·결제 실패·결제 전 취소로 닫힌 주문(PortOne에서 결제됨인지 본다)',
    find: 'Firestore orders에서 cancelReason이 timeout 또는 payment_failed, 그중 updatedAt이 최근 72시간. 또는 cancelledBeforePaymentAt이 최근 72시간',
  },
  recentlyFailedCharges: {
    when: null,
    label: '최근 72시간에 결제 실패로 닫힌 재배송비(PortOne에서 결제됨인지 본다)',
    find: 'Firestore orderCharges에서 status == FAILED, 그중 failedAt이 최근 72시간',
  },
  paidChargesAwaitingRedelivery: {
    when: null,
    label: '결제됐고 재배송을 기다리는 재배송비',
    find: 'Firestore orderCharges에서 status == PAID, 그중 orderId 주문이 DELIVERY_HELD·PREPARING인 것',
  },
});

/** 건수로 바꾼다. 여기서부터는 문서 ID가 없다. */
export function summarize(findings) {
  const checks = Object.entries(CHECKS)
    .filter(([key]) => findings[key])
    .map(([key, { label, when, find }]) => {
      const count = findings[key].length;
      return { key, label, when, count, ok: when === null || count === 0, find };
    });
  return { ok: checks.every((check) => check.ok), checks };
}

/** Step summary에 덧붙일 표. */
export function toMarkdown({ checks }) {
  const row = ({ label, when, count, ok, find }) =>
    `| ${ok ? '' : '⚠️ '}${label} | ${count} | ${when ?? '참고'} | ${count > 0 ? find : '-'} |`;
  return [
    '### 운영 데이터 점검',
    '',
    '하려는 일에 해당하는 줄만 0건이면 된다(회차 런북 §10·§11.2).',
    '',
    '| 항목 | 건수 | 0건이어야 하는 때 | 어디서 찾나 |',
    '| --- | --- | --- | --- |',
    ...checks.map(row),
    '',
  ].join('\n');
}

function parseServiceAccount(text) {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    // 원래 오류 메시지에는 키 내용 일부가 들어간다.
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON을 JSON으로 읽지 못했습니다.');
  }
}

async function loadFirestore(expectedProject) {
  const [{ initializeApp, cert }, { getFirestore }, { createRequire }, { dirname, join }] =
    await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/firestore'),
      import('node:module'),
      import('node:path'),
    ]);
  const envJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  let account;
  if (envJson) {
    account = parseServiceAccount(envJson);
  } else {
    const require = createRequire(import.meta.url);
    const here = dirname(fileURLToPath(import.meta.url));
    account = require(join(here, '../../apps/api/firebase-adminsdk.json'));
  }
  if (expectedProject && account.project_id !== expectedProject) {
    throw new Error(
      `서비스 계정 프로젝트(${account.project_id})가 ${expectedProject}이(가) 아닙니다.`,
    );
  }
  initializeApp({ credential: cert(account) });
  return { db: getFirestore(), projectId: account.project_id };
}

/** 판정에 쓰는 칸만 읽는다. 개인정보 칸은 넣지 않는다. */
export const READ_FIELDS = Object.freeze({
  orders: [
    'status',
    'cancelReason',
    'cancelledBeforePaymentAt',
    'updatedAt',
    'cancellation.status',
    'deliveryHold.redeliveryFee',
    'deliveryHold.resolvedAt',
    'redeliveryChargeId',
    'redeliveryChargeRevision',
    'paymentContextHold.status',
    'finalizationRefund.status',
    'finalizationRefund.reason',
  ],
  orderCharges: [
    'orderId',
    'status',
    'failedAt',
    'updatedAt',
    'paymentContextHold.status',
    'paymentContextMismatch',
    'providerCancelledAt',
  ],
  saleRounds: ['status', 'closeReason', 'cancellation', 'schedule'],
  stores: ['ownerId'],
  users: ['role', 'storeId'],
  products: ['images'],
});

/** @param db Firestore. `collection(name).select(...fields).get()`만 부른다. */
export async function checkData(db, { buckets, nowMs = Date.now() }) {
  const [orders, charges, rounds, stores, users, products] = await Promise.all(
    Object.entries(READ_FIELDS).map(async ([name, fields]) => {
      const snap = await db
        .collection(name)
        .select(...fields)
        .get();
      return snap.docs.map((doc) => ({ id: doc.id, data: doc.data() }));
    }),
  );
  return summarize({
    ...evaluate({ orders, stores, users, products }, { buckets }),
    ...evaluatePayments({ orders, charges, rounds }, { nowMs }),
  });
}

async function main() {
  const option = (name) =>
    process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const { db, projectId } = await loadFirestore(option('expect-project'));
  const result = await checkData(db, { buckets: allowedBuckets(projectId, option('bucket')) });
  console.log(JSON.stringify({ projectId, ...result }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${toMarkdown(result)}\n`);
  }
  if (result.ok) return;
  if (process.argv.includes('--warn-only')) {
    console.log(
      '::warning title=운영 데이터 점검::0건이 아닌 항목이 있습니다. Step summary에서 하려는 일에 해당하는 줄을 확인하세요.',
    );
  } else {
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`pre-deploy-check 실패: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 2;
  });
}
