'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { Textarea } from '@greenhub/ui/components/textarea';
import { Button } from '../../../../components/Button';
import { closeWhenIdle } from '../../../../components/dialog-close';

interface CancelOrderModalProps {
  opened: boolean;
  cancelReason: string;
  setCancelReason: (v: string) => void;
  actionLoading: boolean;
  actionError: string | null;
  onClose: () => void;
  onConfirm: () => void;
  title?: string;
  /** 어느 주문인지(주문번호·주문자·상품). 다른 주문을 취소하는 실수를 막는다. */
  target?: string;
  /** 사유 안내 아래에 덧붙일 설명(환불 금액·범위와 되돌릴 수 없음) */
  note?: string;
}

// ① 외형 유지(UI 교체 P4): Mantine Modal(가운데 아님 = 위 5dvh, radius lg)·Stack(gap sm = 12px)·
// Text(p, 여백 0, 줄 높이 1.55)·Textarea(rows 3, radius md)·Group(gap xs)과 같은 값.
const TEXT = 'm-0 p-0 text-base font-normal';

export function CancelOrderModal({
  opened,
  cancelReason,
  setCancelReason,
  actionLoading,
  actionError,
  onClose,
  onConfirm,
  title = '주문 취소',
  target,
  note,
}: CancelOrderModalProps) {
  return (
    <Dialog open={opened} onOpenChange={closeWhenIdle(actionLoading, onClose)}>
      <DialogContent align="top" className="break-keep [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle className="leading-[1.55] font-bold">{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {target && (
              <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
                {target}
              </p>
            )}
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
            >
              취소 사유를 적어 주세요. 고객에게 알림톡으로 전해져요.
            </p>
            {/* 환불 금액·되돌릴 수 없음은 확정 전에 꼭 읽어야 해서 사유 안내보다 진하게 쓴다. */}
            {note && (
              <p
                className={TEXT}
                style={{
                  fontSize: 'var(--font-size-sm)',
                  color: 'var(--color-text)',
                  fontWeight: 'var(--fw-bold)',
                }}
              >
                {note}
              </p>
            )}
            <Textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="취소 사유 입력 (최소 5자)"
              rows={3}
              disabled={actionLoading}
              className="rounded-[8px]"
            />
            {cancelReason.length > 0 && cancelReason.trim().length < 5 && (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
              >
                최소 5자 이상 입력해주세요
              </p>
            )}
            {actionError && (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
              >
                {actionError}
              </p>
            )}
            <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
              <Button
                onClick={onConfirm}
                disabled={actionLoading || cancelReason.trim().length < 5}
                className="h-11 flex-1"
                style={{ fontWeight: 'var(--fw-bold)' }}
              >
                {actionLoading ? '처리 중...' : '취소 확정'}
              </Button>
              <Button
                onClick={onClose}
                disabled={actionLoading}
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
  );
}
