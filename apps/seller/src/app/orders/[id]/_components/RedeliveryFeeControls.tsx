'use client';

import type { RedeliveryFeeActions } from '@greenhub/shared';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { useId, useState } from 'react';
import { Button } from '../../../../components/Button';
import { ConfirmModal } from '../../../../components/ConfirmModal';
import { closeWhenIdle } from '../../../../components/dialog-close';
import { Field, FieldLabel } from '../../../../components/Field';
import { DIALOG, SUB_BUTTON } from '../../../../components/form-parts';
import {
  changeFeeConfirmMessage,
  checkNewRedeliveryFee,
  hasRedeliveryFeeActions,
  REDELIVERY_FEE_DONE_MESSAGE,
  type RedeliveryFeeCommand,
  requestsLeftMessage,
  waiveFeeConfirmMessage,
} from '../redelivery-fee';
import { FeeInput } from './FeeInput';

// CustomerFaultClosureSection·PostDeliveryRefundSection과 같은 글자·버튼·창 모양을 쓴다.
const TEXT = 'm-0 p-0 text-base font-normal';
const small = { fontSize: 'var(--font-size-sm)' } as const;
/** 휴대폰 한 줄에 세 개가 들어간다. */
const FEE_BUTTON = `${SUB_BUTTON} flex-1 px-2 text-sm`;
const secondary = { ...small, color: 'var(--color-text-secondary)' } as const;

export interface RedeliveryFeeControlsProps {
  /** 지금 재배송비. 받지 않기로 한 보류에는 없다(null). */
  fee: number | null;
  actions: RedeliveryFeeActions | undefined;
  /** 이 화면의 명령을 처리하고 있다. */
  busy: boolean;
  /** 다른 처리 중이거나 지금 상태를 몰라 새 요청을 막을 때 true. */
  locked: boolean;
  /** 명령을 보내고 성공했는지 돌려준다. 실패 안내와 주문 다시 읽기는 화면이 맡는다. */
  onCommand: (command: RedeliveryFeeCommand) => Promise<boolean>;
}

/** 고객이 아직 결제하지 않은 재배송비를 고치거나, 받지 않거나, 다시 요청하는 버튼과 확인 창. */
export function RedeliveryFeeControls({
  fee,
  actions,
  busy,
  locked,
  onCommand,
}: RedeliveryFeeControlsProps) {
  const [dialog, setDialog] = useState<'change' | 'waive' | null>(null);
  const [amount, setAmount] = useState<string | number>('');
  const [done, setDone] = useState<string | null>(null);
  const amountId = useId();
  const hintId = useId();

  async function run(command: RedeliveryFeeCommand) {
    setDone(null);
    const succeeded = await onCommand(command);
    // 거절은 그사이 결제했거나 주문이 바뀐 것이라, 창을 닫고 다시 읽은 주문과 이유를 화면에서 보인다.
    setDialog(null);
    if (succeeded) setDone(REDELIVERY_FEE_DONE_MESSAGE[command.kind]);
  }

  const doneText = done && (
    <p className={TEXT} role="status" style={small}>
      {done}
    </p>
  );
  if (fee === null || !hasRedeliveryFeeActions(actions)) {
    return doneText ? <div className="mt-3">{doneText}</div> : null;
  }

  const next = checkNewRedeliveryFee(amount, fee);
  return (
    <div className="mt-3 flex flex-col gap-2" data-testid="seller-redelivery-fee-controls">
      {actions.canChangeAmount && (
        <p className={TEXT} style={secondary}>
          {requestsLeftMessage(actions.requestsLeftToday)}
        </p>
      )}
      <div className="flex flex-row flex-wrap gap-2">
        {actions.canChangeAmount && (
          <Button
            onClick={() => {
              setDone(null);
              setAmount(fee);
              setDialog('change');
            }}
            disabled={locked}
            variant="outline-gray"
            className={FEE_BUTTON}
          >
            금액 고치기
          </Button>
        )}
        {actions.canWaive && (
          <Button
            onClick={() => {
              setDone(null);
              setDialog('waive');
            }}
            disabled={locked}
            variant="outline-gray"
            className={FEE_BUTTON}
          >
            받지 않기
          </Button>
        )}
        {actions.canChangeAmount && (
          <Button
            onClick={() => void run({ kind: 'request' })}
            disabled={locked || !actions.canRequestPayment}
            variant="outline-gray"
            className={FEE_BUTTON}
          >
            결제 다시 요청
          </Button>
        )}
      </div>
      {doneText}

      <Dialog open={dialog === 'change'} onOpenChange={closeWhenIdle(busy, () => setDialog(null))}>
        <DialogContent className={`${DIALOG} break-keep [overflow-wrap:anywhere]`}>
          <DialogHeader>
            <DialogTitle className="leading-[1.55] font-bold">재배송비 고치기</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor={amountId}>새 재배송비</FieldLabel>
                <FeeInput
                  id={amountId}
                  value={amount}
                  disabled={busy}
                  describedBy={hintId}
                  onChange={setAmount}
                />
              </Field>
              <p id={hintId} className={TEXT} style={secondary}>
                {next.ok ? changeFeeConfirmMessage(fee, next.amount) : next.hint}
              </p>
              <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
                <Button
                  onClick={() => {
                    if (next.ok) void run({ kind: 'change', amount: next.amount });
                  }}
                  disabled={busy || !next.ok}
                  className={`${SUB_BUTTON} flex-1`}
                  style={{ fontWeight: 'var(--fw-bold)' }}
                >
                  {busy ? '처리 중...' : '금액 바꾸기'}
                </Button>
                <Button
                  onClick={() => setDialog(null)}
                  disabled={busy}
                  variant="outline-gray"
                  className={`${SUB_BUTTON} flex-1`}
                >
                  취소
                </Button>
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <ConfirmModal
        opened={dialog === 'waive'}
        title="재배송비 받지 않기"
        message={waiveFeeConfirmMessage(fee)}
        confirmLabel="받지 않기"
        confirmColor="brand"
        loading={busy}
        onConfirm={() => run({ kind: 'waive' })}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}
