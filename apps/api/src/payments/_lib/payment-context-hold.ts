import type { OperationIssueType } from '@greenhub/shared';
import type { FirestoreService } from '../../firestore/firestore.service';
import {
  type CreateOperationIssueInput,
  operationIssueId,
  type OperationIssueWriterService,
} from '../../operations/operation-issue-writer.service';
import type {
  PortonePaymentContextField,
  PortonePaymentContextMismatch,
} from '../portone-payment-context';

type DocData = Record<string, any>;

/**
 * 결제 멈춤 표시. 본 결제는 주문, 재배송비는 청구 문서의 `paymentContextHold`에 남는다. `HELD`인 동안 PortOne에서
 * PAID로 확인된 돈이 있으므로 확정·환불·시간 초과 취소를 하지 않고, 주기 작업이 다시 확인한다.
 */
const HOLD_FIELD = 'paymentContextHold';
export const PAYMENT_HOLD_STATUS_FIELD = `${HOLD_FIELD}.status`;
export const PAYMENT_HELD_STATUS = 'HELD';
export const PAYMENT_ON_HOLD_REASON = 'payment_context_on_hold';
/** 멈춤 알림이 나가지 않았을 때 다시 보내는 간격. 확인은 매분 돌 수 있다. */
const ALERT_RETRY_MS = 10 * 60 * 1000;

export type PaymentHoldDecision = {
  /** 이번에 처음 멈췄다. 감사 기록은 이때만 남긴다. */
  isNew: boolean;
  /** 운영 기록을 남기거나 알림이 나간 것을 확인해야 한다. 앞선 시도가 중간에 죽었으면 다음 시도가 잇는다. */
  needsRecord: boolean;
  /** 이 멈춤의 기록을 이미 남긴 적이 있다. 그 뒤 닫힌 기록은 사람이 닫은 것이라 다시 열지 않는다. */
  recorded: boolean;
};

function readHold(doc: DocData | null | undefined): DocData | null {
  const hold = doc?.[HOLD_FIELD] as unknown;
  return hold && typeof hold === 'object' ? hold : null;
}

export function isPaymentHeld(doc: DocData | null | undefined): boolean {
  return readHold(doc)?.['status'] === PAYMENT_HELD_STATUS;
}

/** 멈춤 표시를 남긴다. 같은 이유로 이미 멈춘 결제에는 쓰지 않는다. */
export function holdPaymentInTransaction(
  tx: any,
  ref: any,
  doc: DocData,
  mismatch: PortonePaymentContextMismatch,
  now: unknown,
): PaymentHoldDecision {
  const current = isPaymentHeld(doc) ? readHold(doc) : null;
  const recorded = Boolean(current?.['alertAttemptedAtMs'] ?? current?.['alertSettledAt']);
  if (current?.['field'] === mismatch.field) {
    return { isNew: false, needsRecord: isAlertDue(current), recorded };
  }
  // updatedAt은 바꾸지 않는다(주기 작업의 조회 범위 기준).
  tx.update(ref, {
    [HOLD_FIELD]: {
      ...(current ?? { status: PAYMENT_HELD_STATUS, heldAt: now }),
      field: mismatch.field,
    },
  });
  return { isNew: current === null, needsRecord: true, recorded };
}

function isAlertDue(hold: DocData): boolean {
  if (hold['alertSettledAt']) return false;
  const attemptedAtMs = hold['alertAttemptedAtMs'] as unknown;
  return typeof attemptedAtMs !== 'number' || Date.now() - attemptedAtMs >= ALERT_RETRY_MS;
}

/**
 * 멈춤의 운영 기록을 남기고, 알림이 실제로 나갔는지 확인해 표시에 적는다. 나가지 않았으면 간격을 두고 다음 확인이
 * 다시 보낸다. 보낸 뒤 적기 전에 죽으면 한 번 더 갈 수 있다. 그 사이 멈춤이 끝났으면 아무것도 하지 않는다.
 * - `alertAttemptedAtMs`: 보내기 전에 적는다. 겹친 확인이 함께 보내거나 매분 다시 보내지 않게 한다.
 * - `alertSettledAt`: 알림이 나갔거나, 알림이 꺼져 있거나 사람이 이미 닫아 더 보낼 것이 없다.
 */
export async function recordPaymentHold(
  firestore: FirestoreService,
  issueWriter: OperationIssueWriterService,
  ref: any,
  field: PortonePaymentContextField,
  issue: CreateOperationIssueInput,
  recorded: boolean,
): Promise<void> {
  const readCurrent = async (tx: { get(target: any): Promise<any> }) => {
    const doc = (await tx.get(ref)).data() as DocData | undefined;
    return isPaymentHeld(doc) && readHold(doc)!['field'] === field ? readHold(doc) : null;
  };
  const record = await issueWriter.createOrMergeIssue(issue, undefined, {
    keepClosed: recorded,
    skipAlert: true,
    precondition: async (tx) => (await readCurrent(tx)) !== null,
  });
  if (!record) return;
  const settle = (patch: DocData, when: (hold: DocData) => boolean) =>
    firestore.runTransaction(async (tx) => {
      const hold = await readCurrent(tx);
      if (!hold || !when(hold)) return false;
      tx.update(ref, { [HOLD_FIELD]: { ...hold, ...patch } });
      return true;
    });
  const settled = { alertSettledAt: firestore.Timestamp.now() };
  const unsettled = (hold: DocData) => !hold['alertSettledAt'];
  if (!issueWriter.alertsEnabled || record.status !== 'OPEN') {
    await settle(settled, unsettled);
    return;
  }
  if (!(await settle({ alertAttemptedAtMs: Date.now() }, isAlertDue))) return;
  if (await issueWriter.alertIssue(record)) await settle(settled, unsettled);
}

/**
 * 멈춤을 끝내는 write를 준비한다. 트랜잭션의 읽기 단계에서 부르고, 돌려준 함수를 쓰기 단계에서 부른다.
 * 멈춤이 끝나는 것과 그 운영 기록이 닫히는 것이 결과(확정·환불 요청 허가·결제사 취소)와 함께 커밋된다.
 */
export async function preparePaymentHoldRelease(
  firestore: FirestoreService,
  tx: any,
  ref: any,
  doc: DocData,
  portonePaymentId: string,
  now: unknown,
): Promise<() => void> {
  if (!isPaymentHeld(doc)) return () => undefined;
  const issueRef = firestore.doc(
    `operationIssues/${operationIssueId(heldIssueKey(portonePaymentId))}`,
  );
  const issueSnap = await tx.get(issueRef);
  const issueIsOpen = issueSnap.exists && issueSnap.data()?.['status'] === 'OPEN';
  return () => {
    tx.update(ref, { [HOLD_FIELD]: { ...readHold(doc), status: 'RELEASED', releasedAt: now } });
    if (issueIsOpen) {
      tx.update(issueRef, { status: 'RESOLVED', resolvedAt: now, updatedAt: now });
    }
  };
}

type MismatchIssueInput = {
  storeId: string;
  orderId: string;
  /** 재배송비면 넣는다. 본 결제 기록과 구분하고 조치 대상을 가리킨다. */
  chargeId?: string;
  portonePaymentId: string;
  mismatch: PortonePaymentContextMismatch;
};

function heldIssueKey(portonePaymentId: string): string {
  return `payment-context-held:${portonePaymentId}`;
}

// title·message는 알림 본문으로 그대로 나가므로 고정 문장만 쓴다. PortOne이 준 값은 스냅샷에만 둔다.
const HOLD_CAUSES: Record<PortonePaymentContextField, { missing: string; different: string }> = {
  storeId: {
    missing: 'PortOne 응답에 상점 값이 없습니다',
    different: '결제된 PortOne 상점이 서버 설정과 다릅니다',
  },
  currency: {
    missing: 'PortOne 응답에 통화 값이 없습니다',
    different: '결제 통화를 확인할 수 없습니다',
  },
  'channel.type': {
    missing: 'PortOne 응답에 채널 값이 없습니다',
    different: 'PortOne 채널이 LIVE도 TEST도 아닙니다',
  },
  'amount.total': {
    missing: 'PortOne 응답에 결제 금액이 없습니다',
    different: 'PortOne 응답의 결제 금액을 읽을 수 없습니다',
  },
};

export function heldPaymentIssue(input: MismatchIssueInput): CreateOperationIssueInput {
  const { field, actual } = input.mismatch;
  const cause = HOLD_CAUSES[field][actual === null ? 'missing' : 'different'];
  return {
    ...mismatchIssueBase(input, 'payment_context_hold'),
    type: 'PAYMENT_CONTEXT_HELD' satisfies OperationIssueType,
    severity: 'critical',
    title: input.chargeId ? '재배송비 결제 확정이 멈춤' : '결제 확정이 멈춤',
    message: `손님은 결제했지만 ${cause}. 확정도 환불도 하지 않고 멈췄습니다. PortOne 콘솔에서 우리 상점의 결제인지, 서버의 PORTONE_STORE_ID가 맞는지 확인하세요. 설정을 고치면 자동으로 다시 확인해 처리하고 이 기록을 닫습니다. 돌려줘야 하는 결제면 PortOne 콘솔에서 취소하세요.`,
    idempotencyKey: heldIssueKey(input.portonePaymentId),
  };
}

const REFUND_CAUSES: Partial<Record<PortonePaymentContextField, string>> = {
  storeId: '상점이 다른 결제라',
  currency: '원화가 아닌 통화로 결제돼',
  'channel.type': '시험용(TEST) 채널로 결제돼',
};

/** 결제 설정이 틀리면 결제마다 기록이 열린다. 원인이 하나이므로 알림은 함께 묶어 30분에 한 번만 보낸다. */
export const REFUNDED_PAYMENT_ALERT_KEY = 'payment-context-refunded';

export function refundedPaymentIssue(input: MismatchIssueInput): CreateOperationIssueInput {
  return {
    ...mismatchIssueBase(input, 'payment_context_refund'),
    type: 'PAYMENT_CONTEXT_REFUNDED' satisfies OperationIssueType,
    severity: 'critical',
    title: input.chargeId ? '받을 수 없는 재배송비 결제를 환불' : '받을 수 없는 결제를 환불',
    message: `${REFUND_CAUSES[input.mismatch.field] ?? '받을 수 없는 결제라'} ${
      input.chargeId ? '재배송비를 받지 않고' : '주문을 받지 않고'
    } 전액 환불합니다. 지금 손님 앱의 결제 채널 키를 확인하고, 키가 틀렸으면 새 주문을 멈춘 뒤 고치세요(회차 런북 §6.1). 고칠 때까지 같은 결제는 모두 환불되고, 알림은 30분에 한 번만 옵니다. 환불이 끝나지 않으면 따로 알립니다.`,
    idempotencyKey: `payment-context-refunded:${input.portonePaymentId}`,
  };
}

function mismatchIssueBase(input: MismatchIssueInput, failureStage: string) {
  const { field, expected, actual } = input.mismatch;
  return {
    storeId: input.storeId,
    orderId: input.orderId,
    paymentId: input.chargeId ? null : input.orderId,
    ...(input.chargeId ? { chargeId: input.chargeId } : {}),
    latestSnapshot: {
      failureStage,
      providerStatus: 'PAID',
      contextField: field,
      contextExpected: expected,
      contextActual: actual,
    },
  };
}
