'use client';

import {
  apiPathSegment,
  type OrderStatus,
  POST_DELIVERY_REFUND_MEMO_MAX_LENGTH,
  POST_DELIVERY_REFUND_REASON_CODES,
  POST_DELIVERY_REFUND_REASON_LABEL,
  type PostDeliveryRefundReasonCode,
} from '@greenhub/shared';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { Input } from '@greenhub/ui/components/input';
import { RadioGroup, RadioItem } from '@greenhub/ui/components/radio';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useId, useState } from 'react';
import {
  ORDER_COMMAND_TIMEOUT_MS,
  type OrderCommandFailure,
  settleOrderCommand,
} from '@/hooks/useOrderStatusUpdate.outcome';
import { apiJson } from '@/lib/api';
import { Button } from '../../../../components/Button';
import { closeWhenIdle } from '../../../../components/dialog-close';
import { Field, FieldLabel } from '../../../../components/Field';
import {
  canSubmitPostDeliveryRefund,
  formatRefundDeadline,
  isPostDeliveryRefundRetry,
  postDeliveryRefundBlockedMessage,
  type SellerRefundEligibility,
  shouldCheckPostDeliveryRefund,
} from '../post-delivery-refund';

interface PostDeliveryRefundSectionProps {
  storeId: string | null;
  orderId: string;
  status: OrderStatus;
  /** 어느 주문인지(주문번호·주문자·상품). 다른 주문을 환불하는 실수를 막는다. */
  target: string;
  /** 다른 처리 중이거나 지금 상태를 몰라 새 요청을 막을 때 true. */
  locked: boolean;
  /** 결과를 모를 때 주문을 다시 읽는다. */
  reloadOrder: () => Promise<unknown>;
  /** 결과를 모르는 채 창을 닫았다는 것을 화면에 알린다(이 영역은 주문이 취소되면 사라진다). */
  onUnknown: (failure: OrderCommandFailure) => void;
  /** 환불이 끝난 뒤 주문 상세를 다시 불러온다. */
  onRefunded: () => void;
}

const smallText = { fontSize: 'var(--font-size-sm)' } as const;

// ① 외형 유지(UI 교체 P4): Mantine Text(p, 여백 0, 줄 높이 1.55)·Stack·Button·Modal(가운데 아님, radius lg)·
// Radio.Group(라벨 600, Radio sm)·TextInput(radius md)과 같은 값. 라디오는 어드민 배송 후 환불 확인창(#714)과 같은 계산값이다.
const TEXT = 'm-0 p-0 text-base font-normal';
// 라디오·체크 줄은 누르는 높이를 44px로 잡는다. 동그라미·네모(20px)는 그대로 두고 라벨이 줄 전체를 덮는다.
const RADIO_ROW =
  'items-center [&>div:first-child]:shrink-0 [&>div:last-child]:flex-1 [&_label]:flex [&_label]:min-h-11 [&_label]:items-center';
const GROUP_LABEL = 'inline-block cursor-default text-sm/[1.55] font-bold break-words text-ui-ink';

/**
 * 배송 완료 주문의 "배송 후 환불" 버튼과 확인 창(계획서 R6).
 * 판매자는 배송 완료 7일까지·정산 지급 전까지만 직접 환불하고, 그 밖에는 관리자 문의 안내를 보여 준다.
 * 실제 허용 여부는 서버가 같은 규칙으로 다시 확인한다.
 */
export function PostDeliveryRefundSection({
  storeId,
  orderId,
  status,
  target,
  locked,
  reloadOrder,
  onUnknown,
  onRefunded,
}: PostDeliveryRefundSectionProps) {
  const { data: session } = useSession();
  const token = session?.user.accessToken ?? '';
  const [eligibility, setEligibility] = useState<SellerRefundEligibility | null>(null);
  const [opened, setOpened] = useState(false);
  const [reasonCode, setReasonCode] = useState<PostDeliveryRefundReasonCode | null>(null);
  const [memo, setMemo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 결과를 모르는 채 끝나면 환불 가능 여부를 다시 묻는다(주문 상태는 그대로일 수 있다).
  const [checkKey, setCheckKey] = useState(0);
  const reasonLabelId = useId();
  const reasonName = useId();
  const memoId = useId();

  const basePath =
    storeId &&
    `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/post-delivery-refund`;
  const check = shouldCheckPostDeliveryRefund(status);

  // biome-ignore lint/correctness/useExhaustiveDependencies: checkKey는 다시 묻기 신호다.
  useEffect(() => {
    if (!check || !basePath || !token) return;
    let cancelled = false;
    apiJson<SellerRefundEligibility>(basePath, token)
      .then((result) => {
        if (!cancelled) setEligibility(result);
      })
      .catch(() => {
        // 판단을 못 하면 버튼을 숨긴다(fail closed). 서버도 실행 때 다시 확인한다.
        if (!cancelled) setEligibility(null);
      });
    return () => {
      cancelled = true;
    };
  }, [check, basePath, token, checkKey]);

  const close = useCallback(() => {
    setOpened(false);
    setReasonCode(null);
    setMemo('');
  }, []);

  async function submit() {
    if (!basePath || !canSubmitPostDeliveryRefund(reasonCode, memo)) return;
    setLoading(true);
    setError(null);
    const outcome = await settleOrderCommand(
      () =>
        apiJson(basePath, token, {
          method: 'POST',
          timeoutMs: ORDER_COMMAND_TIMEOUT_MS,
          body: JSON.stringify({ reasonCode, memo: memo.trim() }),
        }),
      reloadOrder,
    );
    setLoading(false);
    if (outcome.kind === 'rejected') {
      setError(outcome.message);
      return;
    }
    close();
    if (outcome.kind === 'confirmed') {
      onRefunded();
    } else {
      setCheckKey((key) => key + 1);
      onUnknown(outcome);
    }
  }

  if (!check) {
    // 배송 중(DELIVERING·HUB_ARRIVED) 주문은 판매자가 취소·환불할 수 없다.
    return (
      <p
        className={`${TEXT} py-2.5 text-center`}
        style={{ ...smallText, color: 'var(--color-text-secondary)' }}
      >
        배송 중입니다. 취소·환불이 필요하면 관리자에게 문의해 주세요.
      </p>
    );
  }
  if (!eligibility) return null;

  if (!eligibility.eligible) {
    const message = postDeliveryRefundBlockedMessage(eligibility.reason);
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

  const retry = isPostDeliveryRefundRetry(eligibility.reason);
  const deadline = retry ? null : formatRefundDeadline(eligibility.deadline);
  const amountText =
    eligibility.amount != null ? `${eligibility.amount.toLocaleString('ko-KR')}원` : '결제 금액';

  return (
    <>
      <div className="mt-6 flex flex-col gap-1.5">
        <Button
          onClick={() => {
            setError(null);
            setOpened(true);
          }}
          disabled={locked}
          size="md"
          variant="outline-destructive"
          className="h-12 w-full rounded-[14px]"
        >
          {retry ? '배송 후 환불 다시 시도' : '배송 후 환불'}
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
        {retry && (
          <p
            className={`${TEXT} text-center`}
            style={{ ...smallText, color: 'var(--color-text-secondary)' }}
          >
            앞선 환불이 끝나지 않았어요. 다시 시도하면 처음 고른 사유로 이어서 처리합니다.
          </p>
        )}
        {deadline && (
          <p
            className={`${TEXT} text-center`}
            style={{ ...smallText, color: 'var(--color-text-secondary)' }}
          >
            {deadline}까지 직접 환불할 수 있어요. 그 뒤는 관리자에게 문의해 주세요.
          </p>
        )}
      </div>

      <Dialog open={opened} onOpenChange={closeWhenIdle(loading, close)}>
        <DialogContent align="top" className="break-keep [overflow-wrap:anywhere]">
          <DialogHeader>
            <DialogTitle className="leading-[1.55] font-bold">배송 후 환불</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-3">
              <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
                {target}
              </p>
              <p className={TEXT} style={{ ...smallText, color: 'var(--color-text-secondary)' }}>
                고객에게 {amountText} 전액을 돌려주고 주문을 취소합니다. 되돌릴 수 없어요.
                고객에게는 카카오 알림톡으로 취소 안내가 갑니다.
              </p>
              <div>
                <div id={reasonLabelId} className={GROUP_LABEL}>
                  환불 사유
                </div>
                <RadioGroup
                  aria-labelledby={reasonLabelId}
                  name={reasonName}
                  value={reasonCode}
                  onValueChange={setReasonCode}
                >
                  <div className="mt-1 flex flex-col">
                    {POST_DELIVERY_REFUND_REASON_CODES.map((code) => (
                      <RadioItem
                        key={code}
                        value={code}
                        className={RADIO_ROW}
                        label={POST_DELIVERY_REFUND_REASON_LABEL[code]}
                      />
                    ))}
                  </div>
                </RadioGroup>
              </div>
              <Field>
                <FieldLabel htmlFor={memoId}>메모 (고객에게는 보이지 않아요)</FieldLabel>
                <Input
                  id={memoId}
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  maxLength={POST_DELIVERY_REFUND_MEMO_MAX_LENGTH}
                  placeholder="예: 받은 날 꽃잎이 시들어 사진과 함께 연락 옴"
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
                  onClick={submit}
                  disabled={loading || !canSubmitPostDeliveryRefund(reasonCode, memo)}
                  className="h-11 flex-1"
                >
                  {loading ? '처리 중...' : '전액 환불 확정'}
                </Button>
                <Button
                  onClick={close}
                  disabled={loading}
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
