import type {
  OperationIssueActionType,
  OperationIssueSeverity,
  OperationIssueStatus,
  OperationIssueType,
} from '@greenhub/shared';

/**
 * 화면이 다루는 기록 종류. 서버가 이 앱보다 먼저 새 종류를 보낼 수 있으므로, 모르는 종류는 버리지 않고
 * UNKNOWN으로 읽어 "확인이 필요한 기록"으로 보인다. 조치 종류도 같다.
 */
export type ReadableIssueType = OperationIssueType | 'UNKNOWN';
export type ReadableActionType = OperationIssueActionType | 'UNKNOWN';

const ISSUE_TYPES = new Set<OperationIssueType>([
  'PAYMENT_LOOKUP_FAILED',
  'AUTO_REFUND_FAILED',
  'CUSTOMER_NOTICE_FAILED',
  'REDELIVERY_FAILED',
  'RETENTION_DELETE_FAILED',
  // 서버가 critical로 남기는 결과 불명확 기록. 목록에서 빠지면 운영자가 볼 수 없다.
  'FINALIZATION_REFUND_FAILED',
  'DELIVERY_PHOTO_RECONCILIATION_REQUIRED',
  // 결제 확정 뒤 PortOne 쪽에서 취소·분쟁이 생긴 critical 기록. 운영 알림이 이 화면을 가리킨다.
  'PROVIDER_REVERSAL_DETECTED',
  // 지급한 정산의 주문이 환불돼 판매자에게 돌려받을 돈이 있는 critical 기록. 관리자만 닫는다.
  'SETTLEMENT_RECOVERY_REQUIRED',
  // 취소가 환불 중에 멈춰 관리자가 확인한 뒤 닫는 critical 기록.
  'ORDER_CANCELLATION_STALLED',
  // 우리 결제인지 확인하지 못해 확정도 환불도 하지 않은 critical 기록. 처리되면 서버가 닫는다.
  'PAYMENT_CONTEXT_HELD',
  // 테스트 채널이나 원화가 아닌 결제를 자동 환불한 기록. 결제 설정을 확인한 관리자가 닫는다.
  'PAYMENT_CONTEXT_REFUNDED',
]);

export const ISSUE_LABELS: Record<ReadableIssueType, string> = {
  UNKNOWN: '확인이 필요한 기록',
  PAYMENT_LOOKUP_FAILED: '결제 조회 확인',
  AUTO_REFUND_FAILED: '환불 재시도 필요',
  CUSTOMER_NOTICE_FAILED: '고객 연락 실패',
  REDELIVERY_FAILED: '재배송 분쟁 기록',
  RETENTION_DELETE_FAILED: '보관 파기 확인',
  FINALIZATION_REFUND_FAILED: '환불 결과 확인',
  DELIVERY_PHOTO_RECONCILIATION_REQUIRED: '배송 사진 확인',
  PROVIDER_REVERSAL_DETECTED: '결제사 취소·분쟁 확인',
  SETTLEMENT_RECOVERY_REQUIRED: '정산 회수 필요',
  ORDER_CANCELLATION_STALLED: '취소 환불 중단 확인',
  PAYMENT_CONTEXT_HELD: '결제 확정 멈춤 확인',
  PAYMENT_CONTEXT_REFUNDED: '받을 수 없는 결제 환불',
};

export const ISSUE_DESCRIPTIONS: Record<ReadableIssueType, string> = {
  UNKNOWN:
    '이 화면이 아직 모르는 종류의 기록이에요. 새로고침해도 이렇게 보이면 관리자에게 알려 주세요.',
  PAYMENT_LOOKUP_FAILED: '결제가 됐는지 확인하는 중인 기록입니다.',
  AUTO_REFUND_FAILED: '자동 환불이 끝나지 않아 다시 시도해야 하는 기록입니다.',
  CUSTOMER_NOTICE_FAILED: '알림톡과 대신 보낸 문자가 모두 실패한 연락 기록입니다.',
  REDELIVERY_FAILED: '유료 재배송까지 실패해 자동 환불 판단 없이 남긴 분쟁 기록입니다.',
  RETENTION_DELETE_FAILED: '보관 기간이 지난 자료를 지우지 못해 관리자 확인이 필요한 기록입니다.',
  FINALIZATION_REFUND_FAILED:
    '결제 확정 중 환불 요청 결과를 확정하지 못했습니다. 재시도하지 말고 PortOne 콘솔에서 환불 여부를 확인하세요.',
  DELIVERY_PHOTO_RECONCILIATION_REQUIRED:
    '배송 사진 저장 결과를 자동으로 확정하지 못했습니다. 사진과 주문 배송 상태를 확인하세요.',
  PROVIDER_REVERSAL_DETECTED:
    '주문을 받은 뒤 PortOne에서 결제가 취소되거나 분쟁이 접수됐습니다. PortOne 콘솔에서 결제를 확인하고, 정산 지급과 배송 진행 여부를 점검하세요.',
  SETTLEMENT_RECOVERY_REQUIRED:
    '이미 판매자에게 지급한 정산의 주문이 환불됐습니다. 지급한 금액을 판매자에게서 돌려받아야 하며, 관리자가 회수를 확인한 뒤 닫습니다.',
  ORDER_CANCELLATION_STALLED:
    '결제된 주문의 취소·환불이 중간에 멈췄습니다. 먼저 PortOne에서 본 결제와 재배송비가 각각 환불됐는지 확인하세요. 배송 완료 주문은 관리자 주문 목록에서 배송 후 환불을 누르세요. 재배송비도 함께 환불합니다. 그 밖의 주문은 관리자 주문 목록에서 환불을 누르세요. 본 결제가 이미 환불됐어도 남은 재배송비를 환불하고 취소를 끝냅니다. 실패하면 두 번까지 더 누르세요. 버튼이 없거나 그래도 끝나지 않으면 기술 담당자에게 알리세요.',
  PAYMENT_CONTEXT_HELD:
    '손님은 결제했지만 우리 상점의 결제인지 확인하지 못해 확정도 환불도 하지 않고 멈췄습니다. PortOne 콘솔에서 이 결제의 상점과 채널을, 서버에서 PORTONE_STORE_ID를 확인하세요. 설정을 고치면 자동으로 다시 확인해 처리하고 이 기록을 닫습니다. 돌려줘야 하는 결제면 PortOne 콘솔에서 취소하세요. 고칠 설정이 없으면 기술 담당자에게 알리세요.',
  PAYMENT_CONTEXT_REFUNDED:
    '테스트 채널이거나 원화가 아닌 결제라 확정하지 않고 자동으로 환불하는 기록입니다. 손님 앱의 결제 채널 키와 PortOne 채널 설정을 확인한 뒤 닫으세요. 환불이 끝나지 않으면 다른 기록이 따로 열립니다.',
};
/**
 * 판매자에게 보여 줄 문장. 이 기록들은 관리자만 닫고(명세 #510) 판매자는 결제사 콘솔에 들어갈 수 없으므로,
 * 판매자에게는 누가 처리하는지만 알린다. 관리자는 위 ISSUE_DESCRIPTIONS(결제사 확인 안내)를 그대로 본다.
 */
const SELLER_ISSUE_DESCRIPTIONS: Partial<Record<ReadableIssueType, string>> = {
  FINALIZATION_REFUND_FAILED:
    '결제를 확정하는 중에 환불이 됐는지 확인하지 못했습니다. 결제사 확인이 필요해 관리자가 확인한 뒤 닫습니다.',
  PROVIDER_REVERSAL_DETECTED:
    '주문을 받은 뒤 결제사에서 결제가 취소되거나 분쟁이 접수됐습니다. 관리자가 결제사에서 확인한 뒤 닫으며, 그때까지 이 주문의 정산은 보류됩니다.',
  ORDER_CANCELLATION_STALLED:
    '결제된 주문의 취소가 중간에 멈췄습니다. 관리자가 확인한 뒤 닫습니다.',
  PAYMENT_CONTEXT_HELD:
    '손님이 결제했지만 결제 정보를 확인하지 못해 확정이 멈췄습니다. 관리자가 확인하며, 처리되면 자동으로 닫힙니다.',
  PAYMENT_CONTEXT_REFUNDED:
    '받을 수 없는 방식으로 결제돼 자동으로 환불하는 기록입니다. 관리자가 결제 설정을 확인한 뒤 닫습니다.',
};

/** 로그인한 역할에 맞는 기록 설명. 관리자는 결제사 확인 안내를, 그 밖의 역할은 판매자 문장을 본다. */
export function describeIssue(type: ReadableIssueType, role: string | null | undefined): string {
  if (role !== 'admin') {
    const sellerDescription = SELLER_ISSUE_DESCRIPTIONS[type];
    if (sellerDescription) return sellerDescription;
  }
  return ISSUE_DESCRIPTIONS[type];
}
const ISSUE_STATUSES = new Set<OperationIssueStatus>(['OPEN', 'RESOLVED', 'DISMISSED']);
const ISSUE_SEVERITIES = new Set<OperationIssueSeverity>(['info', 'warning', 'critical']);
const ACTION_TYPES = new Set<OperationIssueActionType>(['RETRY_REFUND', 'RESEND_SMS']);
const ACTION_STATUSES = new Set(['SUCCEEDED', 'FAILED']);
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9:_-]{1,160}$/;
const SAFE_STATE_FIELDS = ['orderStatus', 'paymentStatus'] as const;
const SAFE_SNAPSHOT_FIELDS = [
  ...SAFE_STATE_FIELDS,
  'failureStage',
  'templateCode',
  'providerStatus',
  'providerEvent',
  'settlementStatus',
] as const;

export interface OperationStateSnapshot {
  orderStatus: string | null;
  paymentStatus: string | null;
}

export interface OperationSnapshot extends OperationStateSnapshot {
  failureStage: string | null;
  templateCode: string | null;
  providerStatus: string | null;
  providerEvent: string | null;
  settlementStatus: string | null;
}

export interface OrderOperationAction {
  actorId: string;
  actionType: ReadableActionType;
  performedAt: string;
  status: 'SUCCEEDED' | 'FAILED';
  failureReason?: string;
}

export interface OrderOperationIssue {
  id: string;
  storeId: string;
  /** 주문과 이어지지 않은 기록은 null. */
  orderId: string | null;
  /** 가게 목록의 열린 기록에만 온다(예전 서버·닫힌 기록은 null). */
  orderNumber: string | null;
  paymentId: string | null;
  type: ReadableIssueType;
  /** 서버가 정한 기록 제목. 모르는 종류와 고객 연락 실패에 쓴다. */
  title: string | null;
  /** 서버가 정한 설명. 고객 연락 실패에만 온다(예전 서버는 null). */
  message: string | null;
  status: OperationIssueStatus;
  severity: OperationIssueSeverity;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  latestSnapshot: OperationSnapshot;
  currentState: OperationStateSnapshot | null;
  actions: OrderOperationAction[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readIdentifier(value: unknown): string | null {
  return typeof value === 'string' && SAFE_IDENTIFIER_PATTERN.test(value) ? value : null;
}

function readNullableIdentifier(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return readIdentifier(value) ?? undefined;
}

function readSafeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\r\n\t]/g, ' ').trim();
  return text.length > 0 && text.length <= maxLength ? text : null;
}

function readTimestamp(value: unknown): string | null {
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (!isRecord(value)) return null;
  const seconds = value._seconds ?? value.seconds;
  const nanoseconds = value._nanoseconds ?? value.nanoseconds ?? 0;
  if (
    typeof seconds !== 'number' ||
    !Number.isSafeInteger(seconds) ||
    typeof nanoseconds !== 'number' ||
    !Number.isSafeInteger(nanoseconds) ||
    nanoseconds < 0 ||
    nanoseconds >= 1_000_000_000
  ) {
    return null;
  }
  const date = new Date(seconds * 1000 + Math.floor(nanoseconds / 1_000_000));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readNullableTimestamp(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return readTimestamp(value) ?? undefined;
}

function readSnapshot<T extends readonly string[]>(
  value: unknown,
  fields: T,
): { [K in T[number]]: string | null } {
  const source = isRecord(value) ? value : {};
  return Object.fromEntries(fields.map((field) => [field, readSafeText(source[field], 80)])) as {
    [K in T[number]]: string | null;
  };
}

function readAction(value: unknown): OrderOperationAction | null {
  if (!isRecord(value)) return null;
  const actorId = readIdentifier(value.actorId);
  const performedAt = readTimestamp(value.performedAt);
  if (
    !actorId ||
    typeof value.actionType !== 'string' ||
    typeof value.status !== 'string' ||
    !ACTION_STATUSES.has(value.status) ||
    !performedAt
  ) {
    return null;
  }
  const failureReason =
    value.status === 'FAILED' ? readSafeText(value.failureReason, 300) : undefined;
  if (value.status === 'FAILED' && !failureReason) return null;
  return {
    actorId,
    actionType: ACTION_TYPES.has(value.actionType as OperationIssueActionType)
      ? (value.actionType as OperationIssueActionType)
      : 'UNKNOWN',
    performedAt,
    status: value.status as 'SUCCEEDED' | 'FAILED',
    ...(failureReason ? { failureReason } : {}),
  };
}

export function readOperationIssue(value: unknown): OrderOperationIssue | null {
  if (!isRecord(value)) return null;
  const id = readIdentifier(value.id);
  const storeId = readIdentifier(value.storeId);
  const orderId = readNullableIdentifier(value.orderId);
  const paymentId = readNullableIdentifier(value.paymentId);
  const createdAt = readTimestamp(value.createdAt);
  const updatedAt = readTimestamp(value.updatedAt);
  const resolvedAt = readNullableTimestamp(value.resolvedAt);
  if (
    !id ||
    !storeId ||
    orderId === undefined ||
    paymentId === undefined ||
    typeof value.type !== 'string' ||
    typeof value.status !== 'string' ||
    !ISSUE_STATUSES.has(value.status as OperationIssueStatus) ||
    typeof value.severity !== 'string' ||
    !createdAt ||
    !updatedAt ||
    resolvedAt === undefined ||
    !Array.isArray(value.actions)
  ) {
    return null;
  }
  const actions = value.actions.map(readAction);
  if (actions.some((action) => action === null)) return null;
  return {
    id,
    storeId,
    orderId,
    orderNumber: readSafeText(value.orderNumber, 40),
    paymentId,
    type: ISSUE_TYPES.has(value.type as OperationIssueType)
      ? (value.type as OperationIssueType)
      : 'UNKNOWN',
    title: readSafeText(value.title, 80),
    message: readSafeText(value.message, 300),
    status: value.status as OperationIssueStatus,
    severity: ISSUE_SEVERITIES.has(value.severity as OperationIssueSeverity)
      ? (value.severity as OperationIssueSeverity)
      : 'warning',
    createdAt,
    updatedAt,
    resolvedAt,
    latestSnapshot: readSnapshot(value.latestSnapshot, SAFE_SNAPSHOT_FIELDS),
    currentState: isRecord(value.currentState)
      ? readSnapshot(value.currentState, SAFE_STATE_FIELDS)
      : null,
    actions: actions as OrderOperationAction[],
  };
}

/**
 * 형식이 깨져 보일 수 없는 기록 수. 이미 닫힌 기록과 다른 가게·다른 주문의 기록은 세지 않는다.
 * 목록에서 빠진 기록이 있다는 사실을 화면이 숨기지 않게 한다.
 */
export function countUnreadableOperationIssues(
  value: unknown,
  expected: { storeId: string; orderId?: string },
): number {
  if (!isRecord(value) || !Array.isArray(value.items)) return 0;
  return value.items.filter((item) => {
    if (readOperationIssue(item) !== null) return false;
    if (!isRecord(item)) return true;
    if (item.status === 'RESOLVED' || item.status === 'DISMISSED') return false;
    if (typeof item.storeId === 'string' && item.storeId !== expected.storeId) return false;
    return !(
      expected.orderId !== undefined &&
      typeof item.orderId === 'string' &&
      item.orderId !== expected.orderId
    );
  }).length;
}

export function unreadableIssuesMessage(count: number): string {
  return `운영 기록 ${count.toLocaleString()}건을 읽지 못했어요. 새로고침해도 그대로면 관리자에게 알려 주세요.`;
}

/** 기록 이름. 모르는 종류는 서버가 준 제목을 붙이고, 고객 연락 실패는 경우마다 다른 서버 제목을 그대로 쓴다. */
export function issueTitle(issue: Pick<OrderOperationIssue, 'type' | 'title'>): string {
  const label = ISSUE_LABELS[issue.type];
  if (issue.type === 'CUSTOMER_NOTICE_FAILED') return issue.title ?? label;
  return issue.type === 'UNKNOWN' && issue.title ? `${label}: ${issue.title}` : label;
}

/** 기록 설명. 고객 연락 실패는 서버가 준 설명을 쓰고, 없으면 종류별 고정 설명을 쓴다. */
export function issueDescription(
  issue: Pick<OrderOperationIssue, 'type' | 'message'>,
  role: string | null | undefined,
): string {
  if (issue.type === 'CUSTOMER_NOTICE_FAILED' && issue.message) return issue.message;
  return describeIssue(issue.type, role);
}

/** 문자를 다시 보내기 전에 보일 안내. */
export const RESEND_SMS_CHECK_GUIDE = '누르기 전에 알리고에서 이미 갔는지 봐 주세요.';

/** 서버가 문자를 보내지 않고 기록을 그대로 돌려줬을 때의 안내. */
export const RESEND_SMS_NOT_SENT_MESSAGE = '문자를 보내지 않았어요. 전화로 알려 주세요.';

/** 모르는 종류의 기록이 가리키는 주문. 주문번호가 없으면 주문 화면과 같은 대체 표기를 쓴다. */
export function issueOrderText(
  issue: Pick<OrderOperationIssue, 'orderId' | 'orderNumber'>,
): string {
  if (issue.orderNumber) return `주문 ${issue.orderNumber}`;
  return issue.orderId ? `주문 #${issue.orderId.slice(-8).toUpperCase()}` : '연결된 주문 없음';
}

export function readOperationIssueList(
  value: unknown,
  expected: { storeId: string; orderId: string },
): OrderOperationIssue[] {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error('운영 기록 응답을 확인할 수 없습니다.');
  }
  return value.items
    .map(readOperationIssue)
    .filter(
      (issue): issue is OrderOperationIssue =>
        issue !== null && issue.storeId === expected.storeId && issue.orderId === expected.orderId,
    )
    .sort((left, right) => {
      if (left.status === 'OPEN' && right.status !== 'OPEN') return -1;
      if (left.status !== 'OPEN' && right.status === 'OPEN') return 1;
      return right.updatedAt.localeCompare(left.updatedAt);
    });
}

function compareIssues(left: OrderOperationIssue, right: OrderOperationIssue) {
  if (left.status === 'OPEN' && right.status !== 'OPEN') return -1;
  if (left.status !== 'OPEN' && right.status === 'OPEN') return 1;
  if (left.status === 'OPEN' && left.severity !== right.severity) {
    if (left.severity === 'critical') return -1;
    if (right.severity === 'critical') return 1;
  }
  return right.updatedAt.localeCompare(left.updatedAt);
}

/** 가게 전체 운영 기록: 열린 기록 → critical 우선 → 최근 순. 다른 가게 기록은 버린다. */
export function readStoreOperationIssueList(
  value: unknown,
  expectedStoreId: string,
): OrderOperationIssue[] {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error('운영 기록 응답을 확인할 수 없습니다.');
  }
  return value.items
    .map(readOperationIssue)
    .filter(
      (issue): issue is OrderOperationIssue => issue !== null && issue.storeId === expectedStoreId,
    )
    .sort(compareIssues);
}

export function getAllowedOperationAction(
  issue: OrderOperationIssue,
): OperationIssueActionType | null {
  if (issue.status !== 'OPEN') return null;
  if (issue.type === 'AUTO_REFUND_FAILED') return 'RETRY_REFUND';
  if (issue.type === 'CUSTOMER_NOTICE_FAILED') return 'RESEND_SMS';
  return null;
}
