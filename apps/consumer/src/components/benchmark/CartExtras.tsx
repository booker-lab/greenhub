'use client';

import type { SaleRoundItem } from '@greenhub/shared';
import Link from 'next/link';
import Script from 'next/script';
import { useState } from 'react';
import type { CartItem } from '@/hooks/useCart';
import { useQuickAdd } from '@/hooks/useQuickAdd';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { isFeatureOn } from '@/lib/features';
import { addedToCartMessage } from '@/lib/korean-particle';
import { formatRoundTime } from '@/lib/round-schedule-label';

// 장바구니의 벤치마킹 비교 기능(도착 시각·배송 지역 미리 확인·추가 제안).

/** 결제 마감 안내 아래 도착 시각(arrival-everywhere). */
export function CartArrivalLine({ round }: { round: PublicSaleRound }) {
  if (!isFeatureOn('arrival-everywhere')) return null;
  const arrival = formatRoundTime(round.schedule.deliveryEndAt);
  if (!arrival) return null;
  return (
    <div
      className="px-4 py-3"
      style={{
        background: 'var(--color-primary-surface)',
        borderRadius: 'var(--radius)',
        color: 'var(--color-primary-dark)',
        fontSize: 'var(--font-size-sm)',
        fontWeight: 'var(--fw-bold)',
      }}
    >
      {arrival}까지 문 앞에 도착해요
    </div>
  );
}

/** 이천시 주소로 시작하는지(결제 화면 isIcheonDeliveryAddress와 같은 기준). */
export function isIcheonAddress(value: string): boolean {
  return /^(?:(?:경기도|경기)\s+)?이천시(?:\s|$)/.test(value.trim());
}

/** 결제 전에 배송 지역을 미리 확인(icheon-precheck). 주소 찾기 창으로 고른 주소만 판정한다. */
export function IcheonPrecheck() {
  const [result, setResult] = useState<{ address: string; ok: boolean } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  if (!isFeatureOn('icheon-precheck')) return null;
  return (
    <div className="p-4" style={{ border: 'var(--border)', borderRadius: 'var(--radius)' }}>
      <Script
        src="https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js"
        strategy="lazyOnload"
      />
      {/* 글이 열 글자 폭도 못 쓰면(큰 글자) 버튼이 아래로 내려간다. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex-[1_1_10em]" style={{ minWidth: 0 }}>
          <p className="m-0 p-0 text-sm font-extrabold">우리 집도 배송되나요?</p>
          <p
            className="m-0 p-0 text-sm font-normal"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            경기도 이천시만 직접 배송해요. 결제 전에 주소로 확인해 보세요.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const daum = (window as unknown as { daum?: Window['daum'] }).daum;
            // 주소 찾기는 화면이 다 뜬 뒤에 받는다. 아직 없으면 눌러도 열 수 없다고 알린다.
            setUnavailable(!daum?.Postcode);
            if (!daum?.Postcode) return;
            new daum.Postcode({
              oncomplete(data) {
                setResult({ address: data.address, ok: isIcheonAddress(data.address) });
              },
            }).open();
          }}
          style={{
            background: 'var(--secondary)',
            border: 0,
            color: 'var(--secondary-foreground)',
            borderRadius: 'var(--radius)',
            cursor: 'pointer',
            flexShrink: 0,
            fontSize: 'var(--font-size-sm)',
            fontWeight: 800,
            minHeight: 'var(--touch-target)',
            padding: '0 14px',
          }}
        >
          주소로 확인
        </button>
      </div>
      {unavailable && (
        <p
          role="alert"
          className="m-0 mt-3 p-0 text-sm font-bold"
          style={{ color: 'var(--color-danger)' }}
        >
          주소 찾기를 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.
        </p>
      )}
      {result && (
        <p
          role="status"
          className="m-0 mt-3 p-0 text-sm font-bold"
          style={{ color: result.ok ? 'var(--color-primary-dark)' : 'var(--color-danger)' }}
        >
          {result.ok
            ? `${result.address} — 배송할 수 있어요.`
            : `${result.address} — 이천시 밖이라 이번 회차는 배송할 수 없어요.`}
        </p>
      )}
    </div>
  );
}

/** 장바구니에 없는 이번 회차 상품 제안(cart-upsell). */
export function CartUpsell({ round, items }: { round: PublicSaleRound; items: CartItem[] }) {
  const { quickAdd, pendingIds, toast } = useQuickAdd((item) =>
    addedToCartMessage(item.productNameSnapshot),
  );
  if (!isFeatureOn('cart-upsell') || round.status !== 'OPEN') return null;
  const inCart = new Set(items.map((item) => item.roundItemId));
  const candidates = round.items
    .filter((item: SaleRoundItem) => item.status === 'ACTIVE' && !inCart.has(item.id))
    .slice(0, 4);
  if (candidates.length === 0) return null;
  return (
    <section aria-labelledby="upsell-title" className="mb-5">
      <p id="upsell-title" className="m-0 mb-3 p-0 text-base font-extrabold">
        이번 회차 다른 꽃도 함께 받아 보세요
      </p>
      <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 4 }}>
        {candidates.map((item) => (
          <div
            key={item.id}
            className="p-3"
            style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius)',
              flex: '0 0 150px',
            }}
          >
            <Link
              href={`/products/${encodeURIComponent(item.productId)}?round=${encodeURIComponent(round.id)}`}
              className="m-0 line-clamp-2 p-0 text-sm font-bold text-ellipsis"
              style={{ color: 'var(--color-text)', textDecoration: 'none' }}
            >
              {item.productNameSnapshot}
            </Link>
            <p className="m-0 mt-0.5 p-0 text-sm font-extrabold">
              {item.roundPrice.toLocaleString()}원
            </p>
            <button
              type="button"
              aria-disabled={pendingIds.has(item.id) || undefined}
              onClick={() => quickAdd(item)}
              style={{
                background: 'var(--color-bg)',
                border: 'var(--border)',
                borderRadius: 'var(--radius)',
                cursor: 'pointer',
                fontSize: 'var(--font-size-sm)',
                fontWeight: 800,
                marginTop: 8,
                minHeight: 'var(--touch-target)',
                width: '100%',
              }}
            >
              {pendingIds.has(item.id) ? '담는 중…' : '+ 담기'}
            </button>
          </div>
        ))}
      </div>
      {toast && (
        <p
          role="status"
          className="m-0 mt-1.5 p-0 text-sm font-normal"
          style={{ color: 'var(--color-primary-dark)' }}
        >
          {toast.message}
        </p>
      )}
    </section>
  );
}
