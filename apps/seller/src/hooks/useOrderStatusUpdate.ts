'use client';

import type { OrderStatus } from '@greenhub/shared';
import { apiPathSegment } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useState } from 'react';
import type { DeliveryHoldPayload } from '@/app/orders/[id]/delivery-hold-form';
import {
  buildRedeliveryFeeRequest,
  type RedeliveryFeeCommand,
} from '@/app/orders/[id]/redelivery-fee';
import { apiJson } from '@/lib/api';
import {
  ORDER_COMMAND_TIMEOUT_MS,
  type OrderCommandFailure,
  type OrderCommandOutcome,
  settleOrderCommand,
} from './useOrderStatusUpdate.outcome';

export interface OrderStatusExtra {
  reason?: string;
  preparedAt?: string;
}

/**
 * 주문 하나의 상태 변경 PATCH 요청. 상세 화면 훅과 회차 "모두 준비 시작"이 같은 요청을 쓴다.
 * 실패하면 서버 메시지를 담은 `ApiError`를 던진다.
 * ID 형식이 맞지 않으면 요청 없이 `InvalidApiPathSegmentError`로 거절한다.
 */
export async function requestOrderStatusChange(
  storeId: string,
  orderId: string,
  token: string,
  status: OrderStatus,
  extra?: OrderStatusExtra,
): Promise<unknown> {
  return apiJson(
    `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/status`,
    token,
    {
      method: 'PATCH',
      timeoutMs: ORDER_COMMAND_TIMEOUT_MS,
      body: JSON.stringify({ status, ...extra }),
    },
  );
}

/** 배송 보류 기록 PATCH(`→ DELIVERY_HELD`). 기사 앱과 같은 보류 엔드포인트를 쓴다. */
export async function requestDeliveryHold(
  storeId: string,
  orderId: string,
  token: string,
  deliveryHold: DeliveryHoldPayload,
): Promise<unknown> {
  return apiJson(
    `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/delivery-hold`,
    token,
    {
      method: 'PATCH',
      timeoutMs: ORDER_COMMAND_TIMEOUT_MS,
      body: JSON.stringify({ deliveryHold }),
    },
  );
}

/**
 * 주문 상태 변경 PATCH의 공통 코어.
 * 상세 페이지의 `useOrderDetailActions`가 이 훅을 사용한다 —
 * fetch·결과 구분은 여기 한 곳, 사유 입력 UI(모달)는 래퍼에서 담당.
 * 결과를 모르면(연결 끊김·시간 초과·5xx) `reloadOrder`로 주문을 다시 읽을 때까지 처리 중으로 둔다.
 */
export function useOrderStatusUpdate(
  storeId: string | null,
  orderId: string,
  reloadOrder: () => Promise<unknown>,
) {
  const { data: session } = useSession();
  const [actionLoading, setActionLoading] = useState(false);
  const [actionFailure, setActionFailure] = useState<OrderCommandFailure | null>(null);
  const token = session?.user.accessToken ?? '';

  const runCommand = useCallback(
    async (
      request: (storeId: string, token: string) => Promise<unknown>,
    ): Promise<OrderCommandOutcome['kind']> => {
      if (!storeId) return 'rejected';
      setActionLoading(true);
      setActionFailure(null);
      const outcome = await settleOrderCommand(() => request(storeId, token), reloadOrder);
      if (outcome.kind !== 'confirmed') setActionFailure(outcome);
      setActionLoading(false);
      return outcome.kind;
    },
    [storeId, token, reloadOrder],
  );

  const updateStatus = useCallback(
    (status: OrderStatus, extra?: OrderStatusExtra) =>
      runCommand((sid, t) => requestOrderStatusChange(sid, orderId, t, status, extra)),
    [runCommand, orderId],
  );

  const holdDelivery = useCallback(
    (deliveryHold: DeliveryHoldPayload) =>
      runCommand((sid, t) => requestDeliveryHold(sid, orderId, t, deliveryHold)),
    [runCommand, orderId],
  );

  const adjustRedeliveryFee = useCallback(
    (heldAt: string, command: RedeliveryFeeCommand) =>
      runCommand(async (sid, t) => {
        const { path, init } = buildRedeliveryFeeRequest(sid, orderId, heldAt, command);
        return apiJson(path, t, { ...init, timeoutMs: ORDER_COMMAND_TIMEOUT_MS });
      }),
    [runCommand, orderId],
  );

  return {
    actionLoading,
    actionFailure,
    setActionFailure,
    updateStatus,
    holdDelivery,
    adjustRedeliveryFee,
  };
}
