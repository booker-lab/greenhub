'use client';

import type { Order } from '@greenhub/shared';
import { useState } from 'react';
import { HINT, SUB_BUTTON } from '@/components/form-parts';
import { Button } from '../../../../components/Button';
import { WorkCard } from '../../../../components/WorkCard';
import { formatArrivalTime } from '../_lib';

/**
 * 도착 사진과 완료 시각. "꽃이 안 왔어요" 전화를 받은 채로 답할 수 있게 배송 정보 위에 둔다.
 * 사진 주소는 15분만 열리므로, 한 번 보인 사진은 주문을 다시 읽어 주소가 바뀌어도 그대로 두고
 * 읽지 못한 사진만 새 주소로 다시 부른다.
 */
export function ArrivalPhotoCard({
  order,
  onReload,
}: {
  order: Pick<Order, 'deliveredAt' | 'deliveryPhotoUrl'> & {
    /** 사진 보관 기간이 지났다(판매자 주문 상세 응답에만). 지난 뒤에도 남겨 둔 사진은 읽힌다. */
    deliveryPhotoRetentionEnded?: boolean;
  };
  /** 주문을 다시 읽어 새 사진 주소를 받는다. */
  onReload: () => Promise<unknown>;
}) {
  const { deliveryPhotoUrl: url } = order;
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloading, setReloading] = useState(false);
  const time = formatArrivalTime(order.deliveredAt);
  // 사진 칸이 없으면 사진 없이 끝난 배송이고, null이면 서버가 사진 주소를 만들지 못한 것이다.
  if (!time && url === undefined) return null;

  const src = shownUrl ?? url;
  const unreadable = url !== undefined && (!src || failed);
  const reload = async () => {
    setReloading(true);
    await onReload();
    setFailed(false);
    setReloading(false);
  };

  return (
    <WorkCard title={time ? `${time} 완료` : '도착 사진'}>
      {src && !failed && (
        // biome-ignore lint/performance/noImgElement: 15분만 열리는 서명 주소라 이미지 최적화 서버를 거치지 않는다.
        <img
          src={src}
          alt="도착 사진"
          onLoad={() => setShownUrl(src)}
          onError={() => {
            setShownUrl(null);
            setFailed(true);
          }}
          className="mt-3 block max-h-[420px] w-full rounded-[14px] bg-frame object-contain"
        />
      )}
      {unreadable && order.deliveryPhotoRetentionEnded && (
        <p className={`${HINT} mt-2`}>보관 기간이 지나 사진이 없어요.</p>
      )}
      {unreadable && !order.deliveryPhotoRetentionEnded && (
        <Button
          variant="outline-gray"
          className={`${SUB_BUTTON} mt-3 w-full`}
          onClick={reload}
          disabled={reloading}
        >
          {reloading ? '불러오는 중…' : '사진 다시 불러오기'}
        </Button>
      )}
    </WorkCard>
  );
}
