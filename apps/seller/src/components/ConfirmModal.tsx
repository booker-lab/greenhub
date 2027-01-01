'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { closeWhenIdle } from './dialog-close';
import { DIALOG } from './form-parts';

interface ConfirmModalProps {
  opened: boolean;
  title: string;
  message: string | ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmColor?: ConfirmColor;
  loading?: boolean;
  /** 확인 버튼만 잠근다(필수 입력 전 등). 처리 중 표시는 loading이 담당한다. */
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

// ① 외형 유지(UI 교체 P2b·P4): Mantine 확인 버튼 color 값을 같은 색의 Button으로 옮긴다. filled gray-6·green-6·dark-6과
// 마우스를 올렸을 때의 gray-7·green-7·dark-7은 Mantine 9 light 계산값이다.
// 다크 모드(D5): 회색·dark 면은 어둠에서 밝아지므로 글자를 종이 색(밝음 흰색)으로 둔다. 초록 green-6은 두 구성 모두 같은 면이다.
/** 확인 버튼 색. 표에 없는 값은 타입 검사에서 걸린다(모르는 값이 빨강으로 빠지지 않게). */
export type ConfirmColor = 'brand' | 'red' | 'gray' | 'green' | 'dark';

const CONFIRM_BUTTON: Record<
  ConfirmColor,
  { variant: 'default' | 'destructive'; className?: string }
> = {
  brand: { variant: 'default' },
  red: { variant: 'destructive' },
  gray: { variant: 'default', className: 'bg-ui-gray-6 text-background hover:bg-ui-gray-7' },
  green: { variant: 'default', className: 'bg-[#40c057] hover:bg-[#37b24d]' },
  dark: {
    variant: 'default',
    className: 'bg-ui-dark text-background hover:bg-ui-dark-filled-hover',
  },
};

export function ConfirmModal({
  opened,
  title,
  message,
  confirmLabel = '확인',
  cancelLabel = '취소',
  confirmColor = 'red',
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  const confirm = CONFIRM_BUTTON[confirmColor];
  return (
    <Dialog open={opened} onOpenChange={closeWhenIdle(loading, onClose)}>
      <DialogContent className={DIALOG}>
        <DialogHeader>
          <DialogTitle className="leading-[1.55] font-bold">{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-4">
            {typeof message === 'string' ? (
              <p
                className="m-0 p-0 text-base break-keep"
                style={{
                  fontSize: 'var(--font-size-sm)',
                  color: 'var(--color-text-secondary)',
                  whiteSpace: 'pre-line',
                }}
              >
                {message}
              </p>
            ) : (
              message
            )}
            {/* 확정·취소 버튼은 판매자 앱의 다른 확인창·하단 버튼과 같은 44px(2026-11-21 결정, 어드민 확인창도 같은 부품). */}
            <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
              <Button
                onClick={onConfirm}
                disabled={loading || confirmDisabled}
                variant={confirm.variant}
                className={`h-11 flex-1 rounded-[14px] ${confirm.className ?? ''}`}
                style={{ fontWeight: 'var(--fw-bold)' }}
              >
                {loading ? '처리 중...' : confirmLabel}
              </Button>
              <Button
                onClick={onClose}
                disabled={loading}
                variant="outline-gray"
                className="h-11 flex-1 rounded-[14px]"
              >
                {cancelLabel}
              </Button>
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
