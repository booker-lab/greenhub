'use client';

import {
  CUSTOMER_FAULT_CLOSURE_MEMO_MAX_LENGTH,
  type CustomerFaultClosureEligibility,
  type Order,
} from '@greenhub/shared';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { Input } from '@greenhub/ui/components/input';
import { useCallback, useId, useState } from 'react';
import { Button } from '../../../../components/Button';
import { closeWhenIdle } from '../../../../components/dialog-close';
import { Field, FieldLabel } from '../../../../components/Field';
import type {
  OrderCommandFailure,
  OrderCommandOutcome,
} from '../../../../hooks/useOrderStatusUpdate.outcome';
import { useCustomerFaultClosure } from '../_hooks/useCustomerFaultClosure';
import {
  CUSTOMER_FAULT_CLOSURE_BUTTON_LABEL,
  CUSTOMER_FAULT_CLOSURE_CONFIRM_MESSAGE,
  canSubmitCustomerFaultClosure,
  customerFaultClosureBlockedMessage,
  describeCustomerFaultClosureEligible,
  describeCustomerFaultClosureRecord,
  SETTLEMENT_RECONCILE_BUTTON_LABEL,
  shouldCheckCustomerFaultClosure,
  shouldCheckCustomerFaultClosureSettlement,
} from '../customer-fault-closure';

type ClosureOrder = Pick<
  Order,
  | 'status'
  | 'roundId'
  | 'deliveryMethod'
  | 'deliveryHold'
  | 'redeliveryPayment'
  | 'customerFaultClosure'
>;

interface CustomerFaultClosureSectionProps {
  storeId: string | null;
  orderId: string;
  order: ClosureOrder;
  /** 다른 처리 중이거나 지금 상태를 몰라 새 요청을 막을 때 true. */
  locked: boolean;
  /** 결과를 모를 때 주문을 다시 읽는다. */
  reloadOrder: () => Promise<unknown>;
  /** 결과를 모르는 채 창을 닫았다는 것을 화면에 알린다. */
  onUnknown: (failure: OrderCommandFailure) => void;
  /** 종결이 끝난 뒤 주문 상세를 다시 불러온다. */
  onClosed: () => void;
}

const smallText = { fontSize: 'var(--font-size-sm)' } as const;
// PostDeliveryRefundSection과 같은 글자·버튼·확인 창 모양을 쓴다.
const TEXT = 'm-0 p-0 text-base font-normal';

/**
 * 고객 사유 종결(환불 없음). 고객 책임 보류 주문에서 손님이 수령을 거부했거나 재배송비를 기한까지
 * 결제하지 않았을 때 판매자가 손님과 연락한 내용을 남기고 주문을 종결한다. 종결한 주문은 기록을 보여 준다.
 */
export function CustomerFaultClosureSection({
  storeId,
  orderId,
  order,
  locked,
  reloadOrder,
  onUnknown,
  onClosed,
}: CustomerFaultClosureSectionProps) {
  const closed = shouldCheckCustomerFaultClosureSettlement(order);
  // 종결한 주문도 판정을 물어 정산이 없는지(종결 뒤 정산 생성 실패) 확인한다.
  const enabled = closed || shouldCheckCustomerFaultClosure(order);
  const { eligibility, submitting, error, clearError, submit, reconcileSettlement } =
    useCustomerFaultClosure(storeId, orderId, enabled, reloadOrder);

  if (closed) {
    return (
      <CustomerFaultClosureRecordView
        record={order.customerFaultClosure ?? null}
        settlementMissing={
          eligibility?.reason === 'ALREADY_CLOSED' && eligibility.settlementMissing === true
        }
        reconciling={submitting}
        error={error}
        onReconcileSettlement={() => {
          void reconcileSettlement();
        }}
      />
    );
  }
  if (!enabled || !eligibility) return null;
  return (
    <CustomerFaultClosurePanel
      eligibility={eligibility}
      submitting={submitting}
      error={error}
      onClearError={clearError}
      locked={locked}
      onSubmit={async (memo) => {
        const outcome = await submit(memo);
        if (outcome.kind === 'confirmed') onClosed();
        if (outcome.kind === 'unknown') onUnknown(outcome);
        return outcome.kind;
      }}
    />
  );
}

interface CustomerFaultClosureRecordViewProps {
  record: Order['customerFaultClosure'] | null;
  /** 종결 뒤 정산 생성이 실패해 정산이 없다. */
  settlementMissing?: boolean;
  reconciling?: boolean;
  error?: string | null;
  onReconcileSettlement?: () => void;
}

/**
 * 종결한 주문의 기록. 손님과 연락한 메모는 판매자에게만 보인다.
 * 종결 뒤 정산이 만들어지지 않았으면 "정산 다시 맞추기"로 같은 종결 요청을 다시 보낸다.
 */
export function CustomerFaultClosureRecordView({
  record,
  settlementMissing = false,
  reconciling = false,
  error = null,
  onReconcileSettlement,
}: CustomerFaultClosureRecordViewProps) {
  const summary = describeCustomerFaultClosureRecord(record);
  return (
    <div
      className="flex flex-col gap-1.5 py-2.5"
      style={{ borderTop: '1px solid var(--color-border)' }}
    >
      <p className={TEXT} style={{ ...smallText, fontWeight: 'var(--fw-bold)' }}>
        고객 사유 종결
      </p>
      <p className={TEXT} style={{ ...smallText, color: 'var(--color-text-secondary)' }}>
        {summary ?? '환불 없이 종결한 주문이에요. 상품은 직접 처리해 주세요.'}
      </p>
      {record?.memo && (
        <p className={TEXT} style={{ ...smallText, color: 'var(--color-text-secondary)' }}>
          고객과 연락한 내용: {record.memo}
        </p>
      )}
      {settlementMissing && onReconcileSettlement && (
        <>
          <p className={TEXT} style={{ ...smallText, color: 'var(--color-danger)' }}>
            종결은 됐지만 정산이 아직 만들어지지 않았어요. 아래 버튼으로 다시 맞춰 주세요.
          </p>
          {error && (
            <p className={TEXT} style={{ ...smallText, color: 'var(--color-danger)' }}>
              {error}
            </p>
          )}
          <Button
            onClick={onReconcileSettlement}
            disabled={reconciling}
            size="md"
            variant="outline-gray"
            className="w-full"
          >
            {reconciling ? '맞추는 중...' : SETTLEMENT_RECONCILE_BUTTON_LABEL}
          </Button>
        </>
      )}
    </div>
  );
}

interface CustomerFaultClosurePanelProps {
  eligibility: CustomerFaultClosureEligibility;
  submitting: boolean;
  error: string | null;
  onClearError: () => void;
  locked?: boolean;
  onSubmit: (memo: string) => Promise<OrderCommandOutcome['kind']>;
}

/** 판정에 따라 안내 또는 종결 버튼·확인 창을 보여 준다. */
export function CustomerFaultClosurePanel({
  eligibility,
  submitting,
  error,
  onClearError,
  locked = false,
  onSubmit,
}: CustomerFaultClosurePanelProps) {
  const [opened, setOpened] = useState(false);
  const [memo, setMemo] = useState('');
  const memoId = useId();

  const close = useCallback(() => {
    setOpened(false);
    setMemo('');
  }, []);

  if (!eligibility.eligible) {
    const message = customerFaultClosureBlockedMessage(eligibility);
    if (!message) return null;
    return (
      <p
        className={`${TEXT} py-2.5 text-center`}
        style={{ ...smallText, color: 'var(--color-text-secondary)' }}
      >
        {message}
      </p>
    );
  }

  async function confirm() {
    if (!canSubmitCustomerFaultClosure(memo)) return;
    // 거절되면 창에 이유를 보인다. 결과를 모르면 창을 닫고 화면이 알린다.
    if ((await onSubmit(memo)) !== 'rejected') close();
  }

  return (
    <>
      <div className="mt-6 flex flex-col gap-1.5">
        <p
          className={`${TEXT} text-center`}
          style={{ ...smallText, color: 'var(--color-text-secondary)' }}
        >
          {describeCustomerFaultClosureEligible(eligibility)}
        </p>
        <Button
          onClick={() => {
            onClearError();
            setOpened(true);
          }}
          disabled={locked}
          size="md"
          variant="outline-destructive"
          className="h-12 w-full rounded-[14px]"
        >
          {CUSTOMER_FAULT_CLOSURE_BUTTON_LABEL}
        </Button>
        {/* 창을 닫은 뒤에도 마지막 실패는 남긴다. 창을 새로 열면 지운다. */}
        {error && !opened && (
          <p
            className={`${TEXT} text-center`}
            role="alert"
            style={{ ...smallText, color: 'var(--color-danger)' }}
          >
            {error}
          </p>
        )}
      </div>

      <Dialog open={opened} onOpenChange={closeWhenIdle(submitting, close)}>
        <DialogContent align="top" className="break-keep [overflow-wrap:anywhere]">
          <DialogHeader>
            <DialogTitle className="leading-[1.55] font-bold">
              {CUSTOMER_FAULT_CLOSURE_BUTTON_LABEL}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-3">
              <p className={TEXT} style={{ ...smallText, color: 'var(--color-text-secondary)' }}>
                {CUSTOMER_FAULT_CLOSURE_CONFIRM_MESSAGE}
              </p>
              <Field>
                <FieldLabel htmlFor={memoId}>
                  고객과 연락한 내용 (고객에게는 보이지 않아요)
                </FieldLabel>
                <Input
                  id={memoId}
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  maxLength={CUSTOMER_FAULT_CLOSURE_MEMO_MAX_LENGTH}
                  placeholder="예: 11/14 두 번 통화, 수령하지 않겠다고 함"
                  className="rounded-[8px]"
                />
              </Field>
              {error && (
                <p className={TEXT} style={{ ...smallText, color: 'var(--color-danger)' }}>
                  {error}
                </p>
              )}
              <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
                <Button
                  onClick={confirm}
                  disabled={submitting || !canSubmitCustomerFaultClosure(memo)}
                  className="h-11 flex-1"
                >
                  {submitting ? '처리 중...' : '종결 확정'}
                </Button>
                <Button
                  onClick={close}
                  disabled={submitting}
                  variant="outline-gray"
                  className="h-11 flex-1"
                >
                  닫기
                </Button>
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
