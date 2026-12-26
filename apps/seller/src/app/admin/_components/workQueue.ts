// 어드민 첫 화면 "처리할 일"의 응답 읽기·묶음 순서·문장·갈 곳 — 순수 함수(vitest에서 '@/' alias 없이 검증한다).
// 응답 계약은 docs/specs/api/admin.md §2A `GET /admin/work-queue`, 규칙은 ui-redesign-plan.md §5.6이다.
//
// 갈 곳 규칙: 판매자 화면(/orders/…, /operations, /sale-rounds/…)은 로그인한 계정에 연결된 가게만 읽는다.
// 그래서 그 가게의 일(own)만 판매자 화면으로 잇고, 나머지는 어드민 안에서 볼 수 있는 곳으로 잇는다.
// 어드민에 처리하는 화면이 없으면 버튼으로 속이지 않고 무엇을 해야 하는지 적는다.

import {
  type AdminHeldOrderRow,
  type AdminOpenIssueRow,
  type AdminStalledCancellationRow,
  type AdminStalledRoundRow,
  type AdminWorkQueue,
  type OrderStatus,
  POST_DELIVERY_REFUNDABLE_STATUSES,
} from '@greenhub/shared';
import type { ChipTone } from '../../../components/StatusChip';
import { HOLD_REASON_LABEL } from '../../orders/[id]/delivery-hold-form';
import { describeIssue, ISSUE_LABELS, isKnownIssueType } from '../../orders/[id]/operation-issues';
import { isRefundable, ORDER_STATUS_TABS } from '../orders/_lib';
import { transferablePayout } from '../settlements/_lib';
import { formatAdminDate, formatAdminDateTime } from './adminFormat';
import { type IssueResolveTarget, readIssueResolveTarget } from './issueResolve';
import type { AdminTodoCount, AdminTodoKey } from './navItems';

export const ADMIN_WORK_QUEUE_PATH = '/admin/work-queue';

// ── 응답 읽기 ─────────────────────────────────────────────────────

const LIST_KEYS = ['stalledCancellations', 'stalledRounds', 'openIssues', 'heldOrders'] as const;
const UNAVAILABLE = { status: 'unavailable' } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTotal(value: unknown): boolean {
  return isRecord(value) && typeof value.count === 'number' && typeof value.netAmount === 'number';
}

/**
 * 모양이 다른 묶음은 0건이 아니라 "읽지 못함"으로 둔다. 응답 자체가 아니면 던져서 조회 실패로 보이게 한다.
 */
export function readAdminWorkQueue(body: unknown): AdminWorkQueue {
  if (!isRecord(body) || typeof body.generatedAt !== 'string') {
    throw new Error('처리할 일 응답을 확인할 수 없습니다.');
  }
  const out: Record<string, unknown> = { generatedAt: body.generatedAt };
  for (const key of LIST_KEYS) {
    const section = body[key];
    const ok =
      isRecord(section) &&
      section.status === 'ok' &&
      typeof section.count === 'number' &&
      Array.isArray(section.items);
    out[key] = ok ? section : UNAVAILABLE;
  }
  const { payouts, pendingDrivers } = body;
  out.payouts =
    isRecord(payouts) &&
    payouts.status === 'ok' &&
    isTotal(payouts.payable) &&
    isTotal(payouts.held)
      ? payouts
      : UNAVAILABLE;
  out.pendingDrivers =
    isRecord(pendingDrivers) &&
    pendingDrivers.status === 'ok' &&
    typeof pendingDrivers.count === 'number'
      ? pendingDrivers
      : UNAVAILABLE;
  return out as unknown as AdminWorkQueue;
}

// ── 다시 읽는 때 ──────────────────────────────────────────────────

/**
 * 켜 둔 화면이 스스로 다시 읽는 간격. 한 번 읽을 때 할 일이 없으면 문서 8건, 있으면 지급 대기 정산·진행 중 취소·
 * 보류 주문·기사 수만큼 든다. 5분이면 하루 8시간 켜 둬도 96번이다.
 */
export const WORK_QUEUE_INTERVAL_MS = 5 * 60_000;
/** 다른 탭에 잠깐 다녀올 때마다 읽지 않게 두는 최소 간격. */
export const WORK_QUEUE_RETURN_MS = 60_000;

/** 탭이 보일 때만 읽는다. return = 가려졌던 탭이 다시 보임, interval = 켜 둔 채 시간이 지남. */
export function shouldReadWorkQueue(
  reason: 'return' | 'interval',
  state: { visible: boolean; sinceLastReadMs: number },
): boolean {
  if (!state.visible) return false;
  return (
    state.sinceLastReadMs >= (reason === 'return' ? WORK_QUEUE_RETURN_MS : WORK_QUEUE_INTERVAL_MS)
  );
}

/** 읽은 시각 — 오늘이면 "14:32", 다른 날이면 "2026-12-23 14:32"(한국 시간). */
export function describeReadAt(generatedAt: string, now: Date = new Date()): string {
  const text = formatAdminDateTime(generatedAt);
  if (!text) return '알 수 없는 시각';
  const [day, time] = text.split(' ');
  return day === formatAdminDate(now) ? time : text;
}

// ── 건수 ──────────────────────────────────────────────────────────

/** 여러 묶음의 합. 하나라도 읽지 못했거나 상한에 닿았으면 "더 있음"이고, 하나도 읽지 못했으면 null(모름)이다. */
function sumCounts(parts: ReadonlyArray<AdminTodoCount | null>): AdminTodoCount | null {
  const known = parts.filter((part): part is AdminTodoCount => part !== null);
  if (known.length === 0) return null;
  return {
    count: known.reduce((sum, part) => sum + part.count, 0),
    more: known.length < parts.length || known.some((part) => part.more),
  };
}

export interface AdminWorkCounts extends Record<AdminTodoKey, AdminTodoCount | null> {
  held: AdminTodoCount | null;
  stalled: AdminTodoCount | null;
}

/** 메뉴 옆 수. 첫 화면과 같은 응답에서만 세므로 서로 어긋나지 않는다. */
export function countAdminWork(queue: AdminWorkQueue): AdminWorkCounts {
  const of = (section: { status: string; count?: number; capped?: boolean }) =>
    section.status === 'ok' ? { count: section.count ?? 0, more: section.capped === true } : null;
  const stalled = of(queue.stalledCancellations);
  const held = of(queue.heldOrders);
  const settlements =
    queue.payouts.status === 'ok'
      ? { count: transferablePayout(queue.payouts).count, more: queue.payouts.capped }
      : null;
  const drivers = of(queue.pendingDrivers);
  return {
    all: sumCounts([
      stalled,
      of(queue.stalledRounds),
      of(queue.openIssues),
      settlements,
      held,
      drivers,
    ]),
    orders: sumCounts([stalled, held]),
    settlements,
    drivers,
    stalled,
    held,
  };
}

// ── 화면에 그릴 묶음 ──────────────────────────────────────────────

/** search는 주문 찾기 화면에 주문번호를 넘겨 바로 찾는다. 검색어를 주소에 남기지 않으려고 링크로 쓰지 않는다. */
export type WorkQueueAction =
  | { kind: 'link'; href: string; label: string }
  | { kind: 'search'; query: string; label: string };

export interface WorkQueueRow {
  key: string;
  title: string;
  /** 가게·시각 같은 보조 글자 조각. */
  sub: string[];
  chips: Array<{ tone: ChipTone; label: string }>;
  /** 이 줄에서 무슨 일이 있었는지(운영 기록 설명). */
  detail?: string;
  actions: WorkQueueAction[];
  /** 버튼만으로 끝나지 않을 때 사람이 할 일. */
  note?: string;
  /** 이 화면에서 바로 닫을 수 있는 운영 기록. */
  resolve?: IssueResolveTarget;
}

export type WorkQueueSectionKey =
  | 'stalledCancellations'
  | 'stalledRounds'
  | 'criticalIssues'
  | 'payouts'
  | 'heldOrders'
  | 'pendingDrivers'
  | 'otherIssues';

export type WorkQueueSection =
  | { key: WorkQueueSectionKey; title: string; state: 'unavailable' }
  | {
      key: WorkQueueSectionKey;
      title: string;
      state: 'ok';
      count: number;
      /** "3건" 또는 상한에 닿았을 때 "500건 이상". */
      countLabel: string;
      /** 건수보다 크게 볼 값(이체할 금액). */
      value?: string;
      /** 무엇을 해야 하는지 한 줄. */
      guide: string;
      rows: WorkQueueRow[];
      action: WorkQueueAction | null;
      notes: string[];
      /** 줄을 다 펼쳐도 남는 줄이 있을 때. */
      listNote?: string;
    };

export type WorkQueueOkSection = Extract<WorkQueueSection, { state: 'ok' }>;

const TITLES: Record<WorkQueueSectionKey, string> = {
  stalledCancellations: '멈춘 취소·환불',
  stalledRounds: '멈춘 회차 취소',
  criticalIssues: '긴급 운영 기록',
  payouts: '이체할 돈',
  heldOrders: '배송 보류',
  pendingDrivers: '기사 승인',
  otherIssues: '그 밖의 운영 기록',
};

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;
const countText = (count: number, atLeast: boolean) => `${count}건${atLeast ? ' 이상' : ''}`;
const storeText = (name: string | null) => name?.trim() || '이름 없는 가게';
const orderText = (orderNumber: string | null) => orderNumber ?? '주문번호 없음';
const since = (time: string | null, suffix: string) => {
  const text = formatAdminDateTime(time);
  return text ? `${text}${suffix}` : null;
};
const subParts = (parts: Array<string | null | false>) =>
  parts.filter((part): part is string => Boolean(part));

/** 온전한 주문번호만 검색 한 번으로 그 주문을 찾는다(서버 검색 규칙과 같은 모양). */
const FULL_ORDER_NUMBER = /^\d{8}-\d{6}$/;
const TAB_STATUSES = new Set<string>(ORDER_STATUS_TABS.map((tab) => tab.key).filter(Boolean));

/** 어드민 안에서 그 주문을 볼 곳. 번호를 모르면 그 가게의 주문 목록으로 잇는다. */
function findOrderAction(
  order: { orderNumber: string | null; storeId: string; status?: OrderStatus | null },
  label: string,
): WorkQueueAction[] {
  if (order.orderNumber && FULL_ORDER_NUMBER.test(order.orderNumber)) {
    return [{ kind: 'search', query: order.orderNumber, label }];
  }
  if (!order.storeId) return [];
  const params = new URLSearchParams({ store: order.storeId });
  if (order.status && TAB_STATUSES.has(order.status)) params.set('status', order.status);
  return [{ kind: 'link', href: `/admin/orders?${params}`, label: '가게 주문 보기' }];
}

const sellerOrderAction = (orderId: string): WorkQueueAction => ({
  kind: 'link',
  href: `/orders/${encodeURIComponent(orderId)}`,
  label: '주문 상세 열기',
});

const STALLED_KIND_LABEL: Record<AdminStalledCancellationRow['kind'], string> = {
  legacy_cancel: '주문 취소',
  round_cancel: '주문 취소',
  post_delivery_refund: '배송 후 환불',
  redelivery_charge_refund: '재배송비 환불',
};
/** 멈춘 뒤의 말이라 진행 중("환불 진행 중")으로 쓰지 않는다. */
const STALLED_STATUS_LABEL: Record<string, string> = {
  REFUND_FAILED: '환불 실패',
  LOCAL_FAILED: '취소 마무리 실패',
  REFUNDING: '환불 중 멈춤',
  LOCAL_PENDING: '취소 처리 중 멈춤',
};

/** 어드민 주문 목록·검색 결과에 다시 누를 환불 버튼이 있는지(그 화면이 쓰는 판정과 같다). */
function adminCanRetry(row: AdminStalledCancellationRow): boolean {
  if (!row.orderStatus || row.kind === 'redelivery_charge_refund') return false;
  if (row.kind === 'post_delivery_refund') {
    return POST_DELIVERY_REFUNDABLE_STATUSES.includes(row.orderStatus);
  }
  return isRefundable(
    row.kind === 'round_cancel'
      ? { status: row.orderStatus, schemaVersion: 2, roundId: 'round' }
      : { status: row.orderStatus },
  );
}

function stalledCancellationRow(row: AdminStalledCancellationRow, own: boolean): WorkQueueRow {
  const order = { orderNumber: row.orderNumber, storeId: row.storeId, status: row.orderStatus };
  let actions: WorkQueueAction[];
  let note: string | undefined;
  if (adminCanRetry(row)) {
    actions = findOrderAction(order, '환불할 주문 열기');
  } else if (row.kind === 'redelivery_charge_refund') {
    actions = own ? [sellerOrderAction(row.orderId)] : findOrderAction(order, '주문 보기');
    note = own
      ? '재배송비만 돌려주지 못했습니다. 주문 상세의 운영 기록에 환불 재시도가 있으면 누르고, 없으면 기술 담당자에게 알리세요.'
      : '재배송비만 돌려주지 못했습니다. PortOne에서 재배송비가 환불됐는지 확인하고, 안 됐으면 기술 담당자에게 알리세요.';
  } else if (row.kind === 'legacy_cancel' && row.orderStatus === 'DELIVERY_HELD') {
    actions = own ? [sellerOrderAction(row.orderId)] : findOrderAction(order, '주문 보기');
    note = own
      ? '주문 상세에서 취소·환불을 다시 누르세요.'
      : '이 주문은 어드민에 환불 버튼이 없습니다. 판매자에게 주문 상세의 취소·환불을 다시 눌러 달라고 알리세요.';
  } else {
    actions = findOrderAction(order, '주문 보기');
    note =
      '화면에 다시 누를 버튼이 없습니다. PortOne에서 환불됐는지 확인하고 기술 담당자에게 알리세요.';
  }
  return {
    key: `${row.kind}:${row.orderId}`,
    title: orderText(row.orderNumber),
    sub: subParts([storeText(row.storeName), since(row.stalledSince, '부터')]),
    chips: [
      {
        tone: 'problem',
        label: STALLED_STATUS_LABEL[row.cancellationStatus ?? ''] ?? '환불 멈춤',
      },
      { tone: 'done', label: STALLED_KIND_LABEL[row.kind] },
    ],
    actions,
    note,
  };
}

function stalledRoundRow(row: AdminStalledRoundRow, own: boolean): WorkQueueRow {
  const cause = row.failedOrderId
    ? findOrderAction(
        { orderNumber: row.failedOrderNumber, storeId: row.storeId },
        '원인 주문 열기',
      )
    : [];
  return {
    key: row.roundId,
    title: row.roundName?.trim() || '이름 없는 회차',
    sub: subParts([
      storeText(row.storeName),
      since(row.stalledSince, '부터'),
      row.failedOrderId !== null && `원인 주문 ${orderText(row.failedOrderNumber)}`,
    ]),
    chips: [{ tone: 'problem', label: '회차 취소 멈춤' }],
    actions: own
      ? [
          ...cause,
          {
            kind: 'link',
            href: `/sale-rounds/${encodeURIComponent(row.roundId)}`,
            label: '회차 열기',
          },
        ]
      : cause,
    note: own
      ? undefined
      : '회차 취소를 다시 진행하는 버튼은 이 가게가 연결된 관리자 계정의 회차 화면에만 있습니다. 그런 계정이 없으면 기술 담당자에게 알리세요.',
  };
}

const SEVERITY_CHIP: Record<AdminOpenIssueRow['severity'], { tone: ChipTone; label: string }> = {
  critical: { tone: 'problem', label: '긴급' },
  warning: { tone: 'prep', label: '주의' },
  info: { tone: 'done', label: '참고' },
};
/** 정산을 봐야 하는 기록. 어드민 정산 목록에서 지급 보류·회수 필요 표시를 볼 수 있다. */
const SETTLEMENT_ISSUES = new Set<string>([
  'PROVIDER_REVERSAL_DETECTED',
  'SETTLEMENT_RECOVERY_REQUIRED',
]);

/** 조치 버튼이 판매자 주문 상세에만 있는 기록(getAllowedOperationAction). 다른 가게면 판매자에게 부탁해야 한다. */
const SELLER_ACTION_NOTE: Partial<Record<AdminOpenIssueRow['type'], string>> = {
  AUTO_REFUND_FAILED: '환불 재시도 버튼은 판매자 주문 상세의 운영 기록에 있습니다.',
  CUSTOMER_NOTICE_FAILED: '문자 재발송 버튼은 판매자 주문 상세의 운영 기록에 있습니다.',
};

function issueRow(
  row: AdminOpenIssueRow,
  own: boolean,
  orderNumbers: ReadonlyMap<string, string>,
  stalledOrderIds: ReadonlySet<string>,
): WorkQueueRow {
  const orderNumber = row.orderId ? (orderNumbers.get(row.orderId) ?? null) : null;
  // 서버가 이 앱보다 먼저 보낸 새 종류도 이름과 할 일을 비우지 않는다.
  const type = isKnownIssueType(row.type) ? row.type : 'UNKNOWN';
  let actions: WorkQueueAction[];
  if (own) {
    actions = row.orderId ? [sellerOrderAction(row.orderId)] : [];
  } else if (SETTLEMENT_ISSUES.has(row.type) && row.storeId) {
    actions = [
      {
        kind: 'link',
        href: `/admin/settlements?${new URLSearchParams({ store: row.storeId })}`,
        label: '가게 정산 보기',
      },
    ];
  } else {
    actions = findOrderAction({ orderNumber, storeId: row.storeId }, '주문 보기');
  }
  const resolve = readIssueResolveTarget(
    row,
    orderNumber,
    row.orderId !== null && stalledOrderIds.has(row.orderId),
  );
  return {
    key: row.id,
    title: ISSUE_LABELS[type],
    sub: subParts([
      storeText(row.storeName),
      orderNumber && `주문 ${orderNumber}`,
      since(row.updatedAt, ''),
    ]),
    chips: [SEVERITY_CHIP[row.severity] ?? SEVERITY_CHIP.warning],
    // 멈춘 취소는 맨 위 묶음에도 있으므로 긴 처리 순서를 되풀이하지 않는다.
    detail:
      row.type === 'ORDER_CANCELLATION_STALLED'
        ? '결제된 주문의 취소·환불이 중간에 멈췄습니다. 환불을 끝낸 뒤 이 기록을 닫습니다.'
        : // 모르는 종류의 설명은 판매자에게 하는 말이다. 여기서는 아래 note가 할 일을 알린다.
          type === 'UNKNOWN'
          ? undefined
          : describeIssue(type, 'admin'),
    actions,
    note: !resolve
      ? '화면에서 닫을 수 없는 기록입니다. 조치를 마치면 기술 담당자에게 알리세요.'
      : own
        ? undefined
        : SELLER_ACTION_NOTE[row.type],
    resolve: resolve ?? undefined,
  };
}

/** 고객 책임 재배송비 상태. 이 칸을 주지 않는 서버의 응답이면 없다. */
export type HeldOrderRowWithFee = AdminHeldOrderRow & {
  redeliveryFeeState?: 'WAITING' | 'PAID' | null;
};

const REDELIVERY_FEE_CHIP: Record<string, { tone: ChipTone; label: string }> = {
  WAITING: { tone: 'prep', label: '재배송비 결제 대기' },
  PAID: { tone: 'paid', label: '결제됨 · 재배송 필요' },
};

function heldOrderRow(row: HeldOrderRowWithFee, own: boolean): WorkQueueRow {
  const next = formatAdminDateTime(row.nextDeliveryAt);
  const feeChip = REDELIVERY_FEE_CHIP[row.redeliveryFeeState ?? ''];
  return {
    key: row.orderId,
    title: orderText(row.orderNumber),
    sub: subParts([
      storeText(row.storeName),
      since(row.heldAt, '부터'),
      next ? `다음 배송 ${next}` : '다음 배송을 정하지 않음',
    ]),
    chips: [
      { tone: 'problem', label: row.reasonCode ? HOLD_REASON_LABEL[row.reasonCode] : '사유 없음' },
      ...(feeChip ? [feeChip] : []),
    ],
    actions: own
      ? [sellerOrderAction(row.orderId)]
      : findOrderAction({ ...row, status: 'DELIVERY_HELD' }, '주문 보기'),
  };
}

/** 줄에 담긴 주문번호. 운영 기록에는 주문번호가 없어 같은 응답의 다른 묶음에서 찾아 쓴다. */
function collectOrderNumbers(queue: AdminWorkQueue): Map<string, string> {
  const numbers = new Map<string, string>();
  const add = (id: string | null, orderNumber: string | null) => {
    if (id && orderNumber) numbers.set(id, orderNumber);
  };
  if (queue.stalledCancellations.status === 'ok') {
    for (const row of queue.stalledCancellations.items) add(row.orderId, row.orderNumber);
  }
  if (queue.stalledRounds.status === 'ok') {
    for (const row of queue.stalledRounds.items) add(row.failedOrderId, row.failedOrderNumber);
  }
  if (queue.heldOrders.status === 'ok') {
    for (const row of queue.heldOrders.items) add(row.orderId, row.orderNumber);
  }
  return numbers;
}

/** 돈이 걸린 것부터: 멈춘 취소·환불 → 멈춘 회차 취소 → 긴급 운영 기록 → 이체할 돈 → 배송 보류 → 기사 승인. */
export function buildWorkQueueSections(
  queue: AdminWorkQueue,
  ownStoreId: string | null,
): WorkQueueSection[] {
  const isOwn = (row: { storeId: string }) => ownStoreId !== null && row.storeId === ownStoreId;
  const unavailable = (key: WorkQueueSectionKey, title = TITLES[key]): WorkQueueSection => ({
    key,
    title,
    state: 'unavailable',
  });
  const list = (
    key: WorkQueueSectionKey,
    section: { count: number; capped: boolean; more: boolean },
    guide: string,
    rows: WorkQueueRow[],
    extra: { action?: WorkQueueAction; order?: string; countLabel?: string } = {},
  ): WorkQueueSection => ({
    key,
    title: TITLES[key],
    state: 'ok',
    count: section.count,
    countLabel: extra.countLabel ?? countText(section.count, section.capped),
    guide,
    rows,
    action: extra.action ?? null,
    notes: [],
    listNote: section.more
      ? `${extra.order ?? '오래된'} 순으로 ${rows.length}건까지만 보입니다.`
      : undefined,
  });

  const { stalledCancellations, stalledRounds, openIssues, payouts, heldOrders, pendingDrivers } =
    queue;
  const sections: WorkQueueSection[] = [];

  sections.push(
    stalledCancellations.status === 'ok'
      ? list(
          'stalledCancellations',
          stalledCancellations,
          'PortOne에서 환불됐는지 먼저 확인한 뒤 주문을 열어 환불을 다시 누릅니다. 실패하면 두 번까지 더 누르고, 그래도 끝나지 않으면 기술 담당자에게 알립니다.',
          stalledCancellations.items.map((row) => stalledCancellationRow(row, isOwn(row))),
        )
      : unavailable('stalledCancellations'),
  );

  sections.push(
    stalledRounds.status === 'ok'
      ? list(
          'stalledRounds',
          stalledRounds,
          '원인 주문의 환불을 먼저 끝낸 뒤 회차 취소를 다시 진행합니다.',
          stalledRounds.items.map((row) => stalledRoundRow(row, isOwn(row))),
        )
      : unavailable('stalledRounds'),
  );

  let otherIssues: WorkQueueSection | null = null;
  if (openIssues.status === 'ok') {
    const numbers = collectOrderNumbers(queue);
    const stalledIds = new Set(
      stalledCancellations.status === 'ok'
        ? stalledCancellations.items.map((row) => row.orderId)
        : [],
    );
    const toRow = (row: AdminOpenIssueRow) => issueRow(row, isOwn(row), numbers, stalledIds);
    const critical = openIssues.items.filter((row) => row.severity === 'critical');
    const others = openIssues.items.filter((row) => row.severity !== 'critical');
    // 긴급이 먼저 오므로, 받은 줄에 긴급이 아닌 것이 하나라도 있으면 긴급은 모두 받은 것이다.
    const criticalComplete = !openIssues.more || others.length > 0;
    const { capped } = openIssues;
    sections.push(
      list(
        'criticalIssues',
        {
          count: criticalComplete ? critical.length : openIssues.count,
          capped,
          more: !criticalComplete,
        },
        '기록마다 적힌 대로 확인하고 조치한 뒤 닫습니다. 문제가 남아 있으면 닫지 않습니다.',
        critical.map(toRow),
        {
          order: '최근',
          // 받은 줄이 모두 긴급이면 긴급이 몇 건인지 정확히 모른다(count는 긴급이 아닌 기록까지 센 수다).
          countLabel: criticalComplete ? undefined : countText(critical.length, true),
        },
      ),
    );
    if (criticalComplete) {
      const count = openIssues.count - critical.length;
      otherIssues = list(
        'otherIssues',
        { count, capped, more: count > others.length },
        '돈이 급하게 걸린 일은 아닙니다. 확인하고 닫습니다.',
        others.map(toRow),
        { order: '최근' },
      );
    }
  } else {
    // 긴급인지 아닌지도 모르므로 묶음 이름을 나누지 않는다.
    sections.push(unavailable('criticalIssues', '운영 기록'));
  }

  if (payouts.status === 'ok') {
    const transfer = transferablePayout(payouts);
    sections.push({
      key: 'payouts',
      title: TITLES.payouts,
      state: 'ok',
      count: transfer.count,
      countLabel: countText(transfer.count, payouts.capped),
      value: won(transfer.netAmount),
      guide:
        '은행 앱에서 이체를 마친 뒤 정산마다 지급 완료로 기록합니다. 기록은 돈을 보내지 않습니다.',
      rows: [],
      action: { kind: 'link', href: '/admin/settlements?status=confirmed', label: '정산 열기' },
      notes: [
        ...(payouts.held.count > 0
          ? [
              `지급 보류 ${payouts.held.count}건 ${won(payouts.held.netAmount)}은 뺐습니다. 결제사 취소·분쟁 확인이나 취소·환불이 끝날 때까지 이체하지 않습니다.`,
            ]
          : []),
        ...(payouts.capped ? ['정산이 많아 일부만 더한 값입니다.'] : []),
      ],
    });
  } else sections.push(unavailable('payouts'));

  sections.push(
    heldOrders.status === 'ok'
      ? list(
          'heldOrders',
          heldOrders,
          '판매자가 다시 배송할 날을 정했는지 확인하고, 배송할 수 없는 주문은 환불합니다.',
          heldOrders.items.map((row) => heldOrderRow(row, isOwn(row))),
          {
            action: {
              kind: 'link',
              href: '/admin/orders?status=DELIVERY_HELD',
              label: '보류 주문 모두 보기',
            },
          },
        )
      : unavailable('heldOrders'),
  );

  sections.push(
    pendingDrivers.status === 'ok'
      ? {
          key: 'pendingDrivers',
          title: TITLES.pendingDrivers,
          state: 'ok',
          count: pendingDrivers.count,
          countLabel: countText(pendingDrivers.count, pendingDrivers.capped),
          guide:
            '신청한 사람을 확인하고 승인합니다. 승인하면 배송 목록과 받는 분 전화번호를 봅니다.',
          rows: [],
          action: { kind: 'link', href: '/admin/drivers', label: '기사 승인하기' },
          notes: [],
        }
      : unavailable('pendingDrivers'),
  );

  if (otherIssues) sections.push(otherIssues);
  return sections;
}

/** 화면에 카드로 그릴 묶음과, 읽었지만 할 일이 없어 이름만 적을 묶음으로 나눈다. */
export function splitWorkQueueSections(sections: readonly WorkQueueSection[]): {
  shown: WorkQueueSection[];
  empty: WorkQueueOkSection[];
} {
  const shown: WorkQueueSection[] = [];
  const empty: WorkQueueOkSection[] = [];
  for (const section of sections) {
    // 이체할 돈이 0원이어도 지급 보류가 있으면 그 사실을 보여야 한다.
    if (section.state === 'ok' && section.count === 0 && section.notes.length === 0) {
      empty.push(section);
    } else shown.push(section);
  }
  return { shown, empty };
}
