'use client';

import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogOverlay,
  DialogPopup,
  DialogPortal,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { cn } from '@greenhub/ui/lib/utils';
import { useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  clearPendingPhotoQueue,
  usePendingPhotoCount,
} from '@/app/board/[orderId]/photo/pending-photo-client';
import { AppButton } from '@/components/app-button';
import {
  dialogActions,
  dialogBody,
  dialogHeader,
  dialogPopup,
  dialogTitle,
  text,
} from '@/components/look';
import { clearDeliveryOrder } from '@/lib/delivery-order';
import { clearDeliverySheet } from '@/lib/delivery-sheet/browser';
import { type ActiveDeliverySummary, logoutConfirmMessage } from '@/lib/logout-confirm';

/**
 * 로그아웃 주 버튼. 폼의 실제 제출 상태(useFormStatus)로 잠근다. server action이 끝나면(정상은 signOut
 * 리다이렉트로 화면을 떠나고, 오류면 error boundary로 간다) 대기 상태가 풀리므로 시간으로 추정하지 않는다.
 */
function LogoutSubmitButton({
  confirmMessage,
  onOpenConfirm,
}: {
  confirmMessage: string | null;
  onOpenConfirm: () => void;
}) {
  const { pending } = useFormStatus();
  return (
    <AppButton
      type={confirmMessage ? 'button' : 'submit'}
      fullWidth
      tone="card"
      size="md"
      loading={pending}
      disabled={pending}
      onClick={confirmMessage ? onOpenConfirm : undefined}
    >
      로그아웃
    </AppButton>
  );
}

/**
 * 내 정보 로그아웃 버튼. 배송 중·보류 주문이나 올리지 못한 사진이 있으면(confirmMessage) 확인 창을 거친 뒤
 * 같은 server action을 제출한다. 사진 대기열을 아직 읽지 못했거나 읽기에 실패해도 묻는다. 확인 문구가 없으면(올리지
 * 못한 사진이 없고, 주문이 없거나 수를 모름) 바로 제출한다.
 *
 * 로그아웃은 이 기기의 사진 업로드 대기열·배송표·배송 순서를 지운다(세션 만료로 끝난 로그아웃은 배송표만
 * 지운다, delivery-sheet-keeper.tsx).
 * 확인 창에서는 지운 뒤 제출하고, 바로 제출할 때는 제출과 함께 지운다.
 */
export function LogoutButton({
  action,
  activeDeliveries,
}: {
  action: () => Promise<void>;
  activeDeliveries: ActiveDeliverySummary | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [opened, setOpened] = useState(false);
  const pendingPhotos = usePendingPhotoCount();
  const confirmMessage = logoutConfirmMessage(activeDeliveries, pendingPhotos);

  return (
    <form
      ref={formRef}
      action={action}
      onSubmit={() => {
        void clearPendingPhotoQueue();
        void clearDeliverySheet();
        clearDeliveryOrder();
      }}
    >
      <LogoutSubmitButton confirmMessage={confirmMessage} onOpenConfirm={() => setOpened(true)} />
      {confirmMessage && (
        <Dialog open={opened} onOpenChange={setOpened}>
          <DialogPortal>
            {/* 하단 탭(z 100) 위를 덮도록 배송 보류 창과 같은 z 200으로 둔다. */}
            <DialogOverlay className="z-[200]" />
            <DialogPopup
              data-slot="dialog-content"
              className={cn('fixed inset-0 z-[200]', dialogPopup)}
            >
              <DialogHeader className={dialogHeader}>
                <DialogTitle className={dialogTitle}>로그아웃</DialogTitle>
              </DialogHeader>
              <DialogBody className={dialogBody}>
                <div className="flex flex-col gap-4">
                  <p className={cn(text, '[word-break:keep-all]')}>{confirmMessage}</p>
                  <div className={dialogActions}>
                    <AppButton tone="default" size="md" onClick={() => setOpened(false)}>
                      취소
                    </AppButton>
                    <AppButton
                      tone="red"
                      size="md"
                      onClick={() => {
                        setOpened(false);
                        // 올리지 못한 사진과 배송표를 먼저 지우고 로그아웃을 제출한다.
                        void Promise.all([clearPendingPhotoQueue(), clearDeliverySheet()]).finally(
                          () => formRef.current?.requestSubmit(),
                        );
                      }}
                    >
                      로그아웃
                    </AppButton>
                  </div>
                </div>
              </DialogBody>
            </DialogPopup>
          </DialogPortal>
        </Dialog>
      )}
    </form>
  );
}
