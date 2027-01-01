'use client';

import type { Order } from '@greenhub/shared';
import { Phone } from 'lucide-react';
import { useState } from 'react';
import { displayBuyerPhone, toTelHref } from '@/app/orders/[id]/_lib';
import { notify } from '@/components/AppToaster';
import { Button, ButtonLink } from '@/components/Button';
import { apiJson } from '@/lib/api';

const STYLE = 'h-12 min-w-0 flex-1 rounded-[14px] px-3';

/**
 * 전화 걸기. 전화번호는 포장 목록에 없으므로 누를 때 그 주문의 상세에서 읽고, 저장하지 않는다.
 * 읽은 뒤 바로 전화 앱을 열고, 브라우저가 막으면 번호가 적힌 링크를 다시 누르면 된다.
 */
export function CallBuyerButton({
  storeId,
  accessToken,
  orderId,
  name,
}: {
  storeId: string | null;
  accessToken: string | null;
  orderId: string;
  name: string;
}) {
  const [loading, setLoading] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const href = phone && toTelHref(phone);

  const call = async () => {
    if (!storeId || !accessToken || loading) return;
    setLoading(true);
    try {
      const order = await apiJson<Order>(
        `/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}`,
        accessToken,
      );
      const found = displayBuyerPhone(order);
      const tel = found && toTelHref(found);
      if (!tel) {
        notify({ color: 'yellow', message: '이 주문에는 연락처가 없어요.' });
        return;
      }
      setPhone(found);
      window.location.href = tel;
    } catch {
      notify({ color: 'red', message: '연락처를 불러오지 못했어요. 다시 눌러 주세요.' });
    } finally {
      setLoading(false);
    }
  };

  if (href) {
    return (
      <ButtonLink href={href} variant="light" className={STYLE} aria-label={`${name} 전화 걸기`}>
        <Phone className="size-4.5" data-icon="inline-start" aria-hidden />
        {phone}
      </ButtonLink>
    );
  }
  return (
    <Button
      variant="light"
      className={STYLE}
      aria-label={`${name} 전화 걸기`}
      onClick={() => void call()}
      disabled={loading || !storeId}
    >
      <Phone className="size-4.5" data-icon="inline-start" aria-hidden />
      {loading ? '여는 중…' : '전화 걸기'}
    </Button>
  );
}
