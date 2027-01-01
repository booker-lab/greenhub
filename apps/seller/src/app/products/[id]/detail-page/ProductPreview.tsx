'use client';

import { PRODUCT_PREVIEW_UPDATE, type ProductPreviewData } from '@greenhub/shared';
import { Dialog, DialogPopup, DialogPortal, DialogTitle } from '@greenhub/ui/components/dialog';
import { Loader } from '@greenhub/ui/components/loader';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SUB_BUTTON } from '@/components/form-parts';
import {
  isPreviewReadyMessage,
  productPreviewUrl,
  resolveConsumerAppOrigin,
} from '@/lib/consumer-preview';
import { Button } from '../../../../components/Button';

/** 이만큼 기다려도 준비 신호가 없으면 불러오지 못한 것으로 본다. */
const READY_WAIT_MS = 8_000;
/** 적는 동안 바뀐 값을 이만큼 모아서 보낸다. */
const SEND_DELAY_MS = 200;

/**
 * 손님 앱의 실제 상품 화면. 저장하지 않은 값을 postMessage로 보내 바로 보여 준다(product-preview.ts).
 * 불러오지 못해도 이 자리만 안내로 바뀌고 채우기와 저장은 그대로 된다.
 */
export function ProductPreview({ data }: { data: ProductPreviewData }) {
  const [origin] = useState(() => resolveConsumerAppOrigin());
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const dataRef = useRef(data);
  dataRef.current = data;

  const send = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(
      { type: PRODUCT_PREVIEW_UPDATE, data: dataRef.current },
      origin,
    );
  }, [origin]);

  useEffect(() => {
    // 준비 신호는 손님 화면이 다시 뜰 때마다 온다. 늦게 와도 받으면 바로 보인다.
    const onMessage = (event: MessageEvent) => {
      if (!isPreviewReadyMessage(event, frameRef.current?.contentWindow, origin)) return;
      setState('ready');
      send();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, send]);

  useEffect(() => {
    void attempt;
    if (state !== 'loading') return;
    const timer = setTimeout(() => setState('failed'), READY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [state, attempt]);

  useEffect(() => {
    void data;
    if (state !== 'ready') return;
    const timer = setTimeout(send, SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [data, state, send]);

  return (
    <div className="relative size-full overflow-hidden bg-card">
      {/* allow-same-origin이 있어야 손님 앱이 자기 출처로 메시지를 보낸다. 새 창·폼 제출·바깥 화면 이동은 막는다. */}
      <iframe
        key={attempt}
        ref={frameRef}
        src={productPreviewUrl(origin)}
        title="고객 화면 미리보기"
        sandbox="allow-scripts allow-same-origin"
        className="block size-full border-0"
      />
      {state !== 'ready' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card px-6 text-center">
          {state === 'loading' ? (
            <>
              <Loader size="sm" />
              <p role="status" className="m-0 text-sm text-muted-foreground">
                고객 화면을 불러오고 있어요
              </p>
            </>
          ) : (
            <>
              <p role="status" className="m-0 font-bold break-keep">
                미리보기를 불러오지 못했어요
              </p>
              <p className="m-0 text-sm break-keep text-muted-foreground">
                채우기와 저장은 그대로 할 수 있어요.
              </p>
              <Button
                variant="light"
                className={SUB_BUTTON}
                onClick={() => {
                  setAttempt((value) => value + 1);
                  setState('loading');
                }}
              >
                다시 열기
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** PC: 휴대폰 틀 안의 미리보기. 휴대폰 폭(375px)으로 그리고 자리가 좁으면 줄여 보인다. */
export function PreviewPhone({ data }: { data: ProductPreviewData }) {
  return (
    <div className="h-full max-h-[812px] w-[332px] overflow-hidden rounded-[34px] border-8 border-solid border-(--phone-frame) [--phone-frame:#14201a] [--zoom:0.8427] xl:w-[391px] xl:[--zoom:1]">
      <div className="h-[calc(100%/var(--zoom))] w-[375px] origin-top-left [transform:scale(var(--zoom))]">
        <ProductPreview data={data} />
      </div>
    </div>
  );
}

const HISTORY_MARK = 'detailPagePreview';

/** 휴대폰: 전체 화면 미리보기 창. 뒤로 가기로 닫히도록 여는 순간 기록을 하나 쌓는다. */
export function usePreviewDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onPopState = () => setOpen(false);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [open]);
  return {
    open,
    show: () => {
      window.history.pushState({ [HISTORY_MARK]: true }, '');
      setOpen(true);
    },
    close: () => {
      setOpen(false);
      // 닫기 버튼·Esc로 닫으면 쌓아 둔 기록도 치운다.
      if (window.history.state?.[HISTORY_MARK]) window.history.back();
    },
  };
}

export function PreviewDialog({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: ProductPreviewData;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPortal>
        <DialogPopup className="fixed inset-0 z-[60] flex flex-col bg-card text-foreground outline-none">
          <div className="flex min-h-14 items-center justify-between gap-3 pr-1.5 pl-[18px]">
            <DialogTitle className="text-[17px] font-bold">고객 화면 미리보기</DialogTitle>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-11 rounded-[14px]"
              aria-label="미리보기 닫기"
              onClick={onClose}
            >
              <X className="size-5" />
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <ProductPreview data={data} />
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  );
}
