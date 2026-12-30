'use client';

import { apiPathSegment, type CustomerFaultClosureEligibility } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';
import {
  describeOrderCommandFailure,
  ORDER_COMMAND_TIMEOUT_MS,
  type OrderCommandOutcome,
  settleOrderCommand,
} from '../../../../hooks/useOrderStatusUpdate.outcome';
import { apiJson } from '@/lib/api';
import {
  parseCustomerFaultClosureEligibility,
  SETTLEMENT_RECONCILE_BUTTON_LABEL,
} from '../customer-fault-closure';

/** 고객 사유 종결 API 경로. 매장·주문 id는 경로 조각으로 인코딩한다. */
export function buildCustomerFaultClosurePath(storeId: string, orderId: string): string {
  return `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/customer-fault-closure`;
}

/** 종결 요청 본문. 메모 앞뒤 공백은 지운다. */
export function buildCustomerFaultClosureRequest(memo: string): RequestInit {
  return { method: 'POST', body: JSON.stringify({ memo: memo.trim() }) };
}

/**
 * 정산 다시 맞추기 요청 본문. 이미 종결한 주문에 같은 종결 요청을 보내면 서버는 메모를 쓰지 않고
 * 정산만 맞춘다(종결 기록은 첫 종결 그대로). 서버가 빈 메모를 거절하므로 고정 문구를 보낸다.
 */
export function buildSettlementReconcileRequest(): RequestInit {
  return buildCustomerFaultClosureRequest(SETTLEMENT_RECONCILE_BUTTON_LABEL);
}

/** 판정을 읽는다. 요청이 실패하거나 응답 모양이 다르면 null(버튼을 숨긴다). */
export async function loadCustomerFaultClosureEligibility(
  path: string,
  request: (path: string) => Promise<unknown>,
): Promise<CustomerFaultClosureEligibility | null> {
  try {
    return parseCustomerFaultClosureEligibility(await request(path));
  } catch {
    return null;
  }
}

export interface UseCustomerFaultClosureResult {
  eligibility: CustomerFaultClosureEligibility | null;
  submitting: boolean;
  error: string | null;
  clearError: () => void;
  /** 종결을 보내고 결과를 돌려준다. 거절된 이유는 error에 남긴다. */
  submit: (memo: string) => Promise<OrderCommandOutcome>;
  /** 종결한 주문의 정산을 다시 맞춘다. 성공하면 판정을 다시 읽고 true. */
  reconcileSettlement: () => Promise<boolean>;
}

/**
 * 고객 사유 종결 판정 조회와 종결 요청. enabled가 false면 묻지 않는다.
 * 결과를 모르면 reloadOrder로 주문을 다시 읽고 판정도 다시 묻는다.
 * 성공 뒤 주문 상세 재조회는 호출부(onClosed)가 맡는다.
 */
export function useCustomerFaultClosure(
  storeId: string | null,
  orderId: string,
  enabled: boolean,
  reloadOrder: () => Promise<unknown>,
): UseCustomerFaultClosureResult {
  const { data: session } = useSession();
  const token = session?.user.accessToken ?? '';
  const [eligibility, setEligibility] = useState<CustomerFaultClosureEligibility | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 정산 다시 맞추기 뒤 판정을 다시 읽는다(주문 상태는 그대로라 다른 의존값이 바뀌지 않는다).
  const [reloadKey, setReloadKey] = useState(0);
  const path = storeId ? buildCustomerFaultClosurePath(storeId, orderId) : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey는 다시 읽기 신호다.
  useEffect(() => {
    setEligibility(null);
    if (!enabled || !path || !token) return;
    let cancelled = false;
    void loadCustomerFaultClosureEligibility(path, (p) => apiJson(p, token)).then((result) => {
      if (!cancelled) setEligibility(result);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, path, token, reloadKey]);

  const send = useCallback(
    async (init: RequestInit): Promise<OrderCommandOutcome> => {
      if (!path || !token) {
        return {
          kind: 'rejected',
          message: '로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.',
        };
      }
      setSubmitting(true);
      setError(null);
      const outcome = await settleOrderCommand(
        () => apiJson(path, token, { ...init, timeoutMs: ORDER_COMMAND_TIMEOUT_MS }),
        reloadOrder,
      );
      setSubmitting(false);
      if (outcome.kind === 'rejected') setError(outcome.message);
      if (outcome.kind === 'unknown') setReloadKey((key) => key + 1);
      return outcome;
    },
    [path, token, reloadOrder],
  );

  const submit = useCallback(
    (memo: string) => send(buildCustomerFaultClosureRequest(memo)),
    [send],
  );

  const reconcileSettlement = useCallback(async () => {
    const outcome = await send(buildSettlementReconcileRequest());
    if (outcome.kind === 'confirmed') setReloadKey((key) => key + 1);
    // 이 버튼은 창이 없으므로 결과를 모르는 것도 버튼 옆에 알린다.
    if (outcome.kind === 'unknown') setError(describeOrderCommandFailure(outcome, false));
    return outcome.kind === 'confirmed';
  }, [send]);

  const clearError = useCallback(() => setError(null), []);

  return { eligibility, submitting, error, clearError, submit, reconcileSettlement };
}
