'use client';

import { useState } from 'react';
import { useOrderStatusUpdate } from '@/hooks/useOrderStatusUpdate';
import type {
  OrderCommandFailure,
  OrderCommandOutcome,
} from '@/hooks/useOrderStatusUpdate.outcome';
import type { DeliveryHoldPayload } from '../delivery-hold-form';
import type { RedeliveryFeeCommand } from '../redelivery-fee';
import { shouldReconcileOrderDetailAfterMutation } from './useOrderDetail.recovery';

export { shouldReconcileOrderDetailAfterMutation } from './useOrderDetail.recovery';

export interface UseOrderDetailActionsResult {
  actionLoading: boolean;
  /** 마지막 명령의 실패. 창을 닫아도 남고, 다음 명령을 시작하거나 창을 새로 열 때 지운다. */
  actionFailure: OrderCommandFailure | null;
  setActionFailure: (failure: OrderCommandFailure | null) => void;
  showPrepareForm: boolean;
  setShowPrepareForm: (v: boolean) => void;
  preparedAt: string | null;
  setPreparedAt: (v: string | null) => void;
  showCancelModal: boolean;
  setShowCancelModal: (v: boolean) => void;
  cancelReason: string;
  setCancelReason: (v: string) => void;
  showHoldModal: boolean;
  setShowHoldModal: (v: boolean) => void;
  showReleaseConfirm: boolean;
  setShowReleaseConfirm: (v: boolean) => void;
  handlePrepare: () => Promise<void>;
  handleCancel: () => Promise<void>;
  handleShipParcel: () => Promise<void>;
  handleHold: (deliveryHold: DeliveryHoldPayload) => Promise<boolean>;
  handleReleaseHold: () => Promise<void>;
  /** 결제 전 재배송비 고치기·받지 않기·다시 요청. 성공하면 true. */
  handleRedeliveryFee: (heldAt: string, command: RedeliveryFeeCommand) => Promise<boolean>;
}

/**
 * 주문 상세 페이지용 액션 — 프리셋 준비 폼 + 모달 취소 사유.
 * 상태 변경(PATCH)만 담당하며 detail GET의 owner가 되지 않는다.
 * mutation 성공 후에는 `onReconciled`가 가리키는
 * `useOrderDetail`의 authoritative refresh/reconcile 하나만 호출한다.
 * 결과를 모르면 `reloadOrder`로 실제 상태를 다시 읽은 뒤 창을 닫고, 화면이 그 사실을 알린다.
 * 재조회(GET) 실패를 command 실패(`actionFailure`)로 기록하지 않는다 —
 * GET 실패는 detail hook의 stale indication이 소유한다.
 * 명령은 거절돼도 운영 기록을 남길 수 있어, 끝나면 결과와 상관없이 `onSettled`를 부른다.
 */
export function useOrderDetailActions(
  storeId: string | null,
  orderId: string,
  reloadOrder: () => Promise<unknown>,
  onReconciled?: () => void,
  onSettled?: () => void,
): UseOrderDetailActionsResult {
  const { actionLoading, actionFailure, setActionFailure, updateStatus, holdDelivery, adjustRedeliveryFee } =
    useOrderStatusUpdate(storeId, orderId, reloadOrder);
  const [showPrepareForm, setShowPrepareForm] = useState(false);
  const [preparedAt, setPreparedAt] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showHoldModal, setShowHoldModal] = useState(false);
  const [showReleaseConfirm, setShowReleaseConfirm] = useState(false);

  function reconcileAfterCommand(result: OrderCommandOutcome['kind']) {
    onSettled?.();
    if (shouldReconcileOrderDetailAfterMutation(result === 'confirmed')) onReconciled?.();
  }

  // 거절되면 창과 입력을 그대로 두어 고쳐 누르게 한다. 결과를 모르면 다시 누르지 않게 창을 닫는다.
  const closesDialog = (result: OrderCommandOutcome['kind']) => result !== 'rejected';

  async function handlePrepare() {
    const result = await updateStatus('PREPARING', preparedAt ? { preparedAt } : undefined);
    if (closesDialog(result)) {
      setShowPrepareForm(false);
      setPreparedAt(null);
    }
    reconcileAfterCommand(result);
  }

  async function handleCancel() {
    if (cancelReason.trim().length < 5) return;
    const result = await updateStatus('CANCELLED', { reason: cancelReason.trim() });
    if (closesDialog(result)) {
      setShowCancelModal(false);
      setCancelReason('');
    }
    reconcileAfterCommand(result);
  }

  // BUG-16 T3: 택배 발송 완료 — PREPARING → DELIVERED 직행 (백엔드가 parcel 가드).
  async function handleShipParcel() {
    reconcileAfterCommand(await updateStatus('DELIVERED'));
  }

  // 기사가 가져가기 전 판매자 보류(PREPARING → DELIVERY_HELD). 거절되면 창을 열어 둔 채 오류를 보인다.
  async function handleHold(deliveryHold: DeliveryHoldPayload) {
    const result = await holdDelivery(deliveryHold);
    if (closesDialog(result)) setShowHoldModal(false);
    reconcileAfterCommand(result);
    return result === 'confirmed';
  }

  // 보류 해소 — 재배송 준비(DELIVERY_HELD → PREPARING). 알림톡 여부는 서버가 보류 내용으로 정한다.
  async function handleReleaseHold() {
    const result = await updateStatus('PREPARING');
    setShowReleaseConfirm(false);
    reconcileAfterCommand(result);
  }

  // 거절은 그사이 결제했거나 주문이 바뀐 것이라 주문을 다시 읽어 지금 상태를 보인다.
  async function handleRedeliveryFee(heldAt: string, command: RedeliveryFeeCommand) {
    const result = await adjustRedeliveryFee(heldAt, command);
    if (result === 'rejected') void reloadOrder();
    reconcileAfterCommand(result);
    return result === 'confirmed';
  }

  return {
    actionLoading,
    actionFailure,
    setActionFailure,
    showPrepareForm,
    setShowPrepareForm,
    preparedAt,
    setPreparedAt,
    showCancelModal,
    setShowCancelModal,
    cancelReason,
    setCancelReason,
    showHoldModal,
    setShowHoldModal,
    showReleaseConfirm,
    setShowReleaseConfirm,
    handlePrepare,
    handleCancel,
    handleShipParcel,
    handleHold,
    handleReleaseHold,
    handleRedeliveryFee,
  };
}
