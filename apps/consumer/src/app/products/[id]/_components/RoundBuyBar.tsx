'use client';

import Link from 'next/link';
import { ButtonLink } from '@/components/Button';
import { LoadingButton } from '@/components/LoadingButton';
import { trackFixedBarHeight } from '@/lib/fixed-bar-height';

/** 처리 중인 구매 동작. 누른 버튼에 도는 원을 보이고 다른 버튼은 끈다. */
export type RoundBuyPending = 'cart' | 'buy' | null;

interface Props {
  totalAmount: number;
  canBuy: boolean;
  canAddToCart: boolean;
  /** 살 수 없을 때 주 버튼에 쓰는 이유(품절·주문 시작 전·주문 마감). */
  unavailableLabel: string;
  /** 끝난 회차 상품을 지금 파는 회차의 주소. 있으면 담기·구매 대신 그 회차로 가는 버튼 하나만 둔다. */
  sellingNowHref?: string | null;
  pending: RoundBuyPending;
  /** 담기·바로 구매가 실패한 이유. 버튼 바로 위에 보인다. */
  error: string | null;
  onAddToCart: () => void;
  onBuyNow: () => void;
}

// 회차 상품의 구매 버튼(ui-redesign-plan.md §3). 휴대폰은 화면 아래 고정 바이고, PC는 오른쪽 단 안에 그대로 놓인다.
// 장바구니는 118px(글자가 크면 글자만큼)이고 주 버튼이 남은 폭을 쓴다. 폭이 좁거나 글자가 크면 금액과 "바로 구매"를 두 줄로,
// 그래도 모자라면 버튼을 위아래로 놓아 글자가 잘리지 않게 한다.
export default function RoundBuyBar({
  totalAmount,
  canBuy,
  canAddToCart,
  unavailableLabel,
  sellingNowHref = null,
  pending,
  error,
  onAddToCart,
  onBuyNow,
}: Props) {
  return (
    <div
      ref={trackFixedBarHeight}
      data-buy-bar="round"
      className="fixed inset-x-0 bottom-0 z-[100] bg-[var(--color-bar)] pb-[env(safe-area-inset-bottom)] [box-shadow:var(--bar-shadow)] pc:static pc:mt-5 pc:bg-transparent pc:[box-shadow:none]"
    >
      <div className="mx-auto max-w-[430px] px-5 pt-3.5 pb-5 pc:max-w-none pc:p-0">
        {error && (
          <p role="alert" className="m-0 mb-3 text-sm" style={{ color: 'var(--ui-red)' }}>
            {error}
          </p>
        )}
        {sellingNowHref ? (
          <ButtonLink
            render={<Link href={sellingNowHref} />}
            className="min-h-14 w-full text-[17px]"
          >
            이번 회차에서 보기
          </ButtonLink>
        ) : (
          <div className="flex flex-wrap gap-2.5">
            <LoadingButton
              variant="outline"
              className="min-h-14 min-w-[118px] flex-none px-2 text-[17px]"
              loading={pending === 'cart'}
              disabled={!canAddToCart || pending === 'buy'}
              onClick={onAddToCart}
            >
              장바구니
            </LoadingButton>
            <LoadingButton
              className="min-h-14 min-w-min flex-1 px-2 py-1 text-[17px] tabular-nums"
              loading={pending === 'buy'}
              disabled={!canBuy || pending === 'cart'}
              onClick={onBuyNow}
            >
              {canBuy ? (
                <span className="text-center leading-[1.25] whitespace-normal">
                  <span className="whitespace-nowrap">{totalAmount.toLocaleString()}원</span>{' '}
                  <span className="whitespace-nowrap">바로 구매</span>
                </span>
              ) : (
                unavailableLabel
              )}
            </LoadingButton>
          </div>
        )}
      </div>
    </div>
  );
}
