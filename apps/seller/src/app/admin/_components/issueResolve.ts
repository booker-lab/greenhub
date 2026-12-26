// 처리할 일의 운영 기록을 어드민에서 닫는 규칙 — 순수 함수(vitest에서 '@/' alias 없이 검증한다).
// 서버는 관리자에게 모든 가게·모든 종류의 닫기를 허용한다(operations.service.ts resolveIssueForStore).
// 메모(1~200자 한 줄)는 필수이고, 이미 닫힌 기록은 그대로 돌려주며, 다른 조치가 진행 중이면 409로 거절한다.

import type { AdminOpenIssueRow, OperationIssueType } from '@greenhub/shared';
import type { AdminCommandOutcome } from '../../../hooks/useAdmin.outcome';
import {
  ADMIN_ONLY_MANUAL_RESOLVE_TYPES,
  isValidManualResolveMemo,
  normalizeManualResolveMemo,
} from '../../operations/manual-resolve';
import { ISSUE_LABELS, isKnownIssueType } from '../../orders/[id]/operation-issues';
import { formatAdminDateTime } from './adminFormat';

export interface IssueResolveTarget {
  id: string;
  storeId: string;
  storeName: string | null;
  type: OperationIssueType;
  /** 같은 응답의 다른 묶음에서 찾은 번호. 모르면 null. */
  orderNumber: string | null;
  updatedAt: string | null;
  /** 같은 주문이 지금 "멈춘 취소·환불"에도 있다. */
  refundStillStalled: boolean;
}

/**
 * 닫기 버튼을 둘 기록. 가게를 모르는 기록은 가게 범위 주소를 만들 수 없어 서버가 찾지 못하고,
 * 이 화면이 모르는 종류는 무엇을 확인해야 하는지 알려 줄 수 없으므로 두지 않는다.
 */
export function readIssueResolveTarget(
  row: AdminOpenIssueRow,
  orderNumber: string | null,
  refundStillStalled: boolean,
): IssueResolveTarget | null {
  if (!row.storeId || !isKnownIssueType(row.type)) return null;
  return {
    id: row.id,
    storeId: row.storeId,
    storeName: row.storeName,
    type: row.type,
    orderNumber,
    updatedAt: row.updatedAt,
    refundStillStalled,
  };
}

/** 메모가 비었거나 200자를 넘으면 null(보내지 않음). */
export function buildIssueResolveRequest(
  issue: { storeId: string; id: string },
  memo: string,
): { path: string; init: { method: 'POST'; body: string } } | null {
  if (!isValidManualResolveMemo(memo)) return null;
  return {
    path: `/stores/${encodeURIComponent(issue.storeId)}/operation-issues/${encodeURIComponent(issue.id)}/resolve`,
    init: { method: 'POST', body: JSON.stringify({ memo: normalizeManualResolveMemo(memo) }) },
  };
}

/** 응답에 남은 메모가 보낸 것과 다르면 다른 사람이나 자동 처리가 먼저 닫은 기록이다. */
export function wasClosedByOther(body: unknown, memo: string): boolean {
  if (typeof body !== 'object' || body === null || !('resolution' in body)) return false;
  const saved = (body.resolution as { memo?: unknown } | null)?.memo;
  return saved !== normalizeManualResolveMemo(memo);
}

/**
 * 창 안에 보일 실패 문장. 닫기는 같은 요청을 다시 보내도 서버가 한 번만 닫으므로(멱등), 환불과 달리
 * 결과를 모를 때도 창과 메모를 남기고 다시 누를 수 있게 한다. 확정된 결과면 null이다.
 */
export function describeResolveFailure(outcome: AdminCommandOutcome): string | null {
  if (outcome.kind === 'rejected') return `닫지 못했습니다. ${outcome.message}`;
  if (outcome.kind === 'unknown') {
    return '닫혔는지 확인하지 못했습니다. 메모는 그대로 있습니다. 잠시 뒤 다시 눌러 주세요. 이미 닫혔어도 두 번 닫히지 않습니다.';
  }
  return null;
}

/** 돈이 걸린 기록마다 닫기 전에 확인할 것. 관리자만 닫는 종류(ADMIN_ONLY_MANUAL_RESOLVE_TYPES)와 같다. */
const MONEY_CHECKS: Partial<Record<OperationIssueType, string[]>> = {
  PROVIDER_REVERSAL_DETECTED: [
    'PortOne에서 이 결제가 취소됐는지, 분쟁이 끝났는지 확인했나요?',
    '닫으면 이 주문의 정산 지급 막음이 풀립니다. 판매자에게 지급하면 안 되는 돈이 아닌지 확인했나요?',
  ],
  SETTLEMENT_RECOVERY_REQUIRED: [
    '판매자에게 지급한 돈을 계좌로 모두 돌려받았는지 확인했나요?',
    '닫아도 정산의 회수 필요 표시는 그대로 남습니다.',
  ],
  AUTO_REFUND_FAILED: [
    'PortOne에서 고객에게 돈이 환불됐는지 확인했나요? 본 결제와 재배송비를 따로 봅니다.',
  ],
  FINALIZATION_REFUND_FAILED: [
    'PortOne에서 고객에게 돈이 환불됐는지 확인했나요? 환불을 다시 요청하지 말고 결과만 봅니다.',
  ],
  ORDER_CANCELLATION_STALLED: [
    'PortOne에서 본 결제와 재배송비가 각각 환불됐는지 확인했나요?',
    '주문이 취소로 끝났는지 확인했나요?',
  ],
};

export interface IssueResolveView {
  title: string;
  lead: string;
  facts: Array<{ label: string; value: string }>;
  checks: string[];
  /** 닫으면 안 되는 경우. 확정 버튼 바로 위의 빨간 줄. */
  stop: string;
  /** 스스로 확인하는 체크. 돈이 걸린 기록에만 있다. */
  checkLabel: string | null;
}

export function describeIssueResolve(target: IssueResolveTarget): IssueResolveView {
  const money = ADMIN_ONLY_MANUAL_RESOLVE_TYPES.has(target.type);
  const updatedAt = formatAdminDateTime(target.updatedAt);
  const cause = money
    ? '돈 문제가 남아 있으면 닫지 마세요. 닫으면 알림이 사라져 다시 찾기 어렵습니다.'
    : '문제가 남아 있으면 닫지 마세요.';
  return {
    title: `${ISSUE_LABELS[target.type]} 기록 닫기`,
    lead: "닫으면 처리할 일과 판매자의 '운영 확인'에서 빠지고, 누가 언제 왜 닫았는지 남습니다. 되돌릴 수 없습니다.",
    facts: [
      { label: '가게', value: target.storeName?.trim() || '이름 없는 가게' },
      { label: '주문번호', value: target.orderNumber },
      { label: '마지막 기록', value: updatedAt },
    ].filter((row): row is { label: string; value: string } => row.value !== null),
    checks: MONEY_CHECKS[target.type] ?? [],
    stop:
      money && target.refundStillStalled
        ? `이 주문은 아직 '멈춘 취소·환불'에 있습니다. 환불을 먼저 끝내세요. ${cause}`
        : cause,
    checkLabel: money ? '위 내용을 모두 확인했고, 남은 돈 문제가 없습니다' : null,
  };
}
