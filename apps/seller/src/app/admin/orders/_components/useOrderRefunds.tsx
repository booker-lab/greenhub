'use client';

import type { PostDeliveryRefundReasonCode } from '@greenhub/shared';
import { useRef, useState } from 'react';
import { notify } from '@/components/AppToaster';
import {
  type AdminOrder,
  describeAdminCommandOutcome,
  describeRefundRecovery,
  type useAdminOrders,
} from '@/hooks/useAdmin';
import { describeRefundTarget, normalizeRefundReason } from '../_lib';
import { PostDeliveryRefundModal } from './PostDeliveryRefundModal';
import { RefundConfirmModal } from './RefundConfirmModal';

type RefundCommands = Pick<ReturnType<typeof useAdminOrders>, 'forceRefund' | 'postDeliveryRefund'>;

/**
 * 주문 환불 한 벌(확인창 → 처리 중 잠금 → 결과 알림). 주문 목록과 주문 찾기가 같은 규칙을 쓴다.
 * `dialogs`는 화면 끝에 한 번 그린다.
 */
export function useOrderRefunds({
  forceRefund,
  postDeliveryRefund,
  onSettled,
}: RefundCommands & {
  /** 요청이 끝난 뒤(성공·실패 모두) 처리할 일을 다시 읽어 건수를 맞춘다. */
  onSettled: () => unknown;
}) {
  const [refundTarget, setRefundTarget] = useState<AdminOrder | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [deliveredTarget, setDeliveredTarget] = useState<AdminOrder | null>(null);
  const [deliveredReason, setDeliveredReason] = useState<PostDeliveryRefundReasonCode | null>(null);
  const [deliveredMemo, setDeliveredMemo] = useState('');
  // 여러 건을 이어서 환불해도 각 주문의 처리 중 표시가 따로 유지되도록 id 묶음으로 잠근다.
  // ref는 같은 틱의 두 번 클릭을 막고, state는 버튼 표시를 다시 그린다.
  const inFlightRef = useRef(new Set<string>());
  const [processingIds, setProcessingIds] = useState<ReadonlySet<string>>(() => new Set());

  const openRefund = (order: AdminOrder) => {
    setRefundReason('');
    setRefundTarget(order);
  };

  const openDeliveredRefund = (order: AdminOrder) => {
    setDeliveredReason(null);
    setDeliveredMemo('');
    setDeliveredTarget(order);
  };

  const runRefund = () => {
    const target = refundTarget;
    setRefundTarget(null);
    return runLocked(target, (order) => forceRefund(order.id, normalizeRefundReason(refundReason)));
  };

  const runDeliveredRefund = () => {
    const target = deliveredTarget;
    const reasonCode = deliveredReason;
    setDeliveredTarget(null);
    if (!reasonCode) return;
    return runLocked(target, (order) =>
      postDeliveryRefund(order.id, reasonCode, deliveredMemo.trim()),
    );
  };

  // 같은 주문의 환불 요청은 한 번에 하나만 보내고, 결과(회수 필요 포함)를 알림으로 보여 준다.
  const runLocked = async (
    target: AdminOrder | null,
    command: (order: AdminOrder) => ReturnType<typeof forceRefund>,
  ) => {
    if (!target || inFlightRef.current.has(target.id)) return;
    inFlightRef.current.add(target.id);
    setProcessingIds(new Set(inFlightRef.current));
    try {
      const outcome = await command(target);
      if (outcome.recovery) {
        // 이미 지급한 정산의 주문 — 판매자에게 돌려받을 금액은 닫을 때까지 남긴다.
        notify({
          color: 'red',
          autoClose: false,
          title: '환불 완료 · 판매자 회수 필요',
          message: `주문 ${describeRefundTarget(target).orderLabel} — ${describeRefundRecovery(outcome.recovery)}`,
        });
      }
      if (outcome.kind === 'confirmed' && outcome.reconciled) return;
      // stale은 완료+재조회 copy를 사용한다. rejected는 서버 reason 보존, unknown은 재확인 우선.
      const presentation = describeAdminCommandOutcome(outcome, '환불');
      notify({
        color: outcome.kind === 'rejected' ? 'red' : 'yellow',
        title: presentation.title,
        message: `주문 ${describeRefundTarget(target).orderLabel} — ${presentation.message}`,
      });
    } finally {
      inFlightRef.current.delete(target.id);
      setProcessingIds(new Set(inFlightRef.current));
      void onSettled();
    }
  };

  const dialogs = (
    <>
      <RefundConfirmModal
        target={refundTarget}
        reason={refundReason}
        onReasonChange={setRefundReason}
        onConfirm={runRefund}
        onClose={() => setRefundTarget(null)}
      />

      <PostDeliveryRefundModal
        target={deliveredTarget}
        reasonCode={deliveredReason}
        onReasonCodeChange={setDeliveredReason}
        memo={deliveredMemo}
        onMemoChange={setDeliveredMemo}
        onConfirm={runDeliveredRefund}
        onClose={() => setDeliveredTarget(null)}
      />
    </>
  );

  return { processingIds, openRefund, openDeliveredRefund, dialogs };
}
