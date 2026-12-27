'use client';

import { KAKAO_CHANNEL_NEXT_ROUND_TITLE } from '@/lib/kakao-channel-copy';
import { orderDeliveryBy } from '@/lib/order-delivery-date';
import KakaoChannelCta from './KakaoChannelCta';

// 주문 완료 안내(order-success-guide): 실제 도착 날짜, 받는 방법, 다음 할 일.
export default function OrderSuccessGuide({
  requestedDeliveryDate,
  deliveryEndAt,
}: {
  requestedDeliveryDate: string | null;
  /** 그 회차의 도착 시각. 읽지 못했으면 null이고 날짜만 약속한다. */
  deliveryEndAt: string | null;
}) {
  const by = orderDeliveryBy(requestedDeliveryDate, deliveryEndAt) ?? '화요일 오전 9시까지';
  return (
    <div className="mt-3 flex w-full flex-col gap-3">
      <div
        className="block p-4"
        style={{ background: 'var(--color-primary-surface)', borderRadius: 'var(--radius)' }}
      >
        <p
          className="m-0 p-0 text-base"
          style={{ fontWeight: 'var(--fw-extrabold)', color: 'var(--color-primary-dark)' }}
        >
          {by} 문 앞에 둘게요
        </p>
        <p className="m-0 mt-1 p-0 text-sm font-normal">
          경기도 이천시 직접배송이에요. 배송을 마치면 문 앞 사진을 MY 주문 내역에 올려 드려요.
        </p>
      </div>
      <div className="block p-4" style={{ border: 'var(--border)', borderRadius: 'var(--radius)' }}>
        <p className="m-0 mb-1.5 p-0 text-sm" style={{ fontWeight: 'var(--fw-extrabold)' }}>
          받은 뒤에는
        </p>
        <ol
          style={{ fontSize: 'var(--font-size-sm)', lineHeight: 1.7, margin: 0, paddingLeft: 18 }}
        >
          <li>배송 완료 알림을 받으시면 바로 안으로 들여 주세요. 꽃이 추위와 더위에 약해요.</li>
          <li>포장을 풀고 직사광선이 없는 밝은 곳에 두세요.</li>
          <li>바로 물을 주지 말고, 화분 속이 마르면 주세요.</li>
          <li>꽃이나 잎에 문제가 있으면 사진과 함께 고객센터로 알려 주세요.</li>
        </ol>
      </div>
      <KakaoChannelCta compact title={KAKAO_CHANNEL_NEXT_ROUND_TITLE} />
    </div>
  );
}
