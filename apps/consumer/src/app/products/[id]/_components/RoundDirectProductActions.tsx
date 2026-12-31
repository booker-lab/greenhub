'use client';

import type { Product } from '@greenhub/shared';
import { useRouter } from 'next/navigation';
import { signIn, useSession } from 'next-auth/react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import KakaoChannelCta from '@/components/benchmark/KakaoChannelCta';
import OptionSheet, { type OptionSelection } from '@/components/benchmark/OptionSheet';
import { useRestockSubscriptions, useRoundWishlist } from '@/hooks/useBenchmark';
import {
  type CartAddResult,
  cartItemWithOtherOption,
  type RoundCartItem,
  readStoredCart,
  useCart,
} from '@/hooks/useCart';
import { startCheckout } from '@/lib/checkout-start';
import { fetchOptionAvailability } from '@/lib/benchmark-api';
import { KAKAO_CHANNEL_NEXT_ROUND_TITLE } from '@/lib/kakao-channel-copy';
import { optionReplaceConfirmContent } from '@/lib/confirm-dialog-content';
import { leavePastRoundClearedNotice, replaceEndedRoundCart } from '@/lib/ended-round-cart';
import { isFeatureOn } from '@/lib/features';
import { type OptionAvailabilityMap, toAvailabilityMap } from '@/lib/option-availability';
import {
  MAX_ITEM_QUANTITY,
  perCustomerItemLimit,
  perCustomerItemLimitLabel,
} from '@/lib/round-item-limit';
import { roundBuyUnavailableLabel } from '@/lib/round-product-state';
import { cartAddFailureMessage } from '@/lib/round-quick-add';
import type { RoundProductActionContext } from './ProductActions';
import RoundBuyBar, { type RoundBuyPending } from './RoundBuyBar';

interface Props {
  product: Product;
  roundProduct: RoundProductActionContext;
  /** 끝난 회차 상품을 파는 다른 회차의 주소. 있으면 구매 버튼이 그 회차로 보낸다. */
  sellingNowHref?: string | null;
}

// 수량 줄이기·늘리기 버튼. 눌리는 영역은 44px이다.
const QUANTITY_BUTTON =
  'relative m-0 inline-flex size-11 min-h-11 min-w-11 cursor-pointer appearance-none items-center justify-center overflow-hidden rounded-lg border border-solid border-transparent bg-transparent p-0 text-left leading-none text-ui-dark-light-text no-underline select-none [font-family:inherit] [font-size:inherit] [font-weight:inherit] [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid active:translate-y-px enabled:[@media(hover:hover)]:hover:bg-ui-dark-light-hover disabled:cursor-not-allowed disabled:bg-transparent disabled:text-ui-gray-5 disabled:active:translate-y-0';

export default function RoundDirectProductActions({
  product,
  roundProduct,
  sellingNowHref = null,
}: Props) {
  const router = useRouter();
  const { data: session } = useSession();
  const { addItem } = useCart();
  const [chosen, setQuantity] = useState(1);
  // 한 분이 살 수 있는 개수를 넘겨 고르지 못하게 한다. 회차를 다시 읽어 상한이 줄면 고른 수량도 줄인다.
  const personLimit = perCustomerItemLimit(roundProduct.item);
  const maxQuantity = Math.min(personLimit ?? MAX_ITEM_QUANTITY, MAX_ITEM_QUANTITY);
  const quantity = Math.min(chosen, maxQuantity);
  const [cartError, setCartError] = useState<string | null>(null);
  // 담기·바로 구매는 화면이 바뀔 때까지 한 번만 받는다. 누름은 다시 그리기보다 빨리 이어질 수 있어 잠금은 ref로 판단하고,
  // 버튼에는 같은 값을 상태로 보인다.
  const locked = useRef(false);
  const [pending, setPending] = useState<RoundBuyPending>(null);
  function lock(action: Exclude<RoundBuyPending, null>): boolean {
    if (locked.current) return false;
    locked.current = true;
    setPending(action);
    return true;
  }
  function unlock() {
    locked.current = false;
    setPending(null);
  }
  // 로그인 화면에 갔다가 뒤로 와 이 화면이 그대로 복원되면 다시 누를 수 있게 한다.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      locked.current = false;
      setPending(null);
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);
  // 담아 둔 상품의 옵션이 바뀌는 담기. 확인받은 뒤에만 담는다.
  const [replacing, setReplacing] = useState<{ current: RoundCartItem; next: RoundCartItem } | null>(
    null,
  );
  // 옵션 시트(option-sheet): 옵션이 있는 상품은 담기·바로 구매 전에 시트에서 옵션을 고른다.
  const optionGroups = isFeatureOn('option-sheet') ? (product.options ?? []) : [];
  const [sheetIntent, setSheetIntent] = useState<'cart' | 'buy' | null>(null);
  // 직접 출력한 화분처럼 재고에 연결된 선택지의 남은 수량. 시트를 열 때마다 새로 불러온다.
  const [optionAvailability, setOptionAvailability] = useState<OptionAvailabilityMap | null>(null);
  const hasStockLinkedOption = optionGroups.some((group) =>
    group.choices.some((choice) => !!choice.stockId),
  );
  const sheetOpened = sheetIntent !== null;
  useEffect(() => {
    if (!sheetOpened || !hasStockLinkedOption) return;
    let cancelled = false;
    setOptionAvailability(null);
    fetchOptionAvailability(product.id)
      .then((body) => {
        if (!cancelled) setOptionAvailability(toAvailabilityMap(body));
      })
      .catch(() => {
        // 못 불러오면 제한 없이 그린다. 모자란 재고는 주문할 때 서버가 막고 안내한다.
      });
    return () => {
      cancelled = true;
    };
  }, [hasStockLinkedOption, product.id, sheetOpened]);
  // 이번 회차 찜(wishlist): 지금 회차 상품에만 단다. 지난 회차·품절 상품은 다음 회차 알림 신청으로 받는다.
  const wishRoundId = roundProduct.state === 'current' ? roundProduct.item.roundId : null;
  const showWish = isFeatureOn('wishlist') && wishRoundId !== null;
  const wishlist = useRoundWishlist(wishRoundId, isFeatureOn('wishlist'));
  const restock = useRestockSubscriptions(isFeatureOn('restock-alert'));
  const [restockError, setRestockError] = useState<string | null>(null);
  const totalAmount = roundProduct.item.roundPrice * quantity;
  const notOpenYet = roundProduct.state === 'current' && roundProduct.round?.status === 'SCHEDULED';
  // 다음 회차 알림 신청은 이번 회차에 살 길이 없는 상품(마감·품절)에만 둔다. 시작 전이거나 자리가 나면 살 수 있는 상품, 다른 회차에서 파는 상품에는 두지 않는다.
  const showRestock =
    isFeatureOn('restock-alert') &&
    !notOpenYet &&
    !sellingNowHref &&
    (roundProduct.state === 'closed' || roundProduct.state === 'sold_out');

  // 자리가 찬 상품은 찜도 알림 신청도 없으므로, 다음 소식을 볼 곳만 둔다.
  const showFullNews = isFeatureOn('open-alert') && roundProduct.state === 'full';

  async function handleRestock() {
    const subscribed = restock.ids.has(product.id);
    setRestockError(null);
    if ((await restock.toggle(product.id)) !== 'error') return;
    setRestockError(
      subscribed
        ? '알림 신청을 취소하지 못했어요. 다시 눌러 주세요.'
        : '알림을 신청하지 못했어요. 다시 눌러 주세요.',
    );
  }

  function roundCartItem(
    selection: OptionSelection | undefined,
    chosenQuantity: number,
  ): RoundCartItem {
    return {
      productId: product.id,
      name: product.name,
      image: product.images?.[0] ?? '',
      quantity: chosenQuantity,
      saleType: 'normal',
      deliveryMethod: 'direct',
      storeId: product.storeId,
      roundId: roundProduct.item.roundId,
      roundItemId: roundProduct.item.id,
      roundPrice: roundProduct.item.roundPrice,
      price: roundProduct.item.roundPrice + (selection?.priceDelta ?? 0),
      ...(selection && {
        optionChoiceIds: selection.choiceIds,
        optionLabel: selection.label,
        optionPriceDelta: selection.priceDelta,
        ...(selection.asksTagText && { asksTagText: true }),
      }),
    };
  }

  function handleAddToCart(selection?: OptionSelection, chosenQuantity = quantity) {
    if (!roundProduct.isPurchasable) return;
    if (optionGroups.length > 0 && !selection) {
      setSheetIntent('cart');
      return;
    }

    if (locked.current) return;
    const next = roundCartItem(selection, chosenQuantity);
    startAdd(next);
  }

  /** 담는 길의 처음. 담아 둔 옵션이 바뀌면 먼저 확인받는다. 다른 탭에서 담은 것도 보게 저장된 장바구니로 판단한다. */
  function startAdd(next: RoundCartItem, endedRoundChecked = false) {
    const current = cartItemWithOtherOption(readStoredCart(), next);
    if (current) setReplacing({ current, next });
    else addToCart(next, endedRoundChecked);
  }

  /** 옵션 변경 확인창의 "바꿔 담기". 창을 연 사이 담아 둔 것이 바뀌었으면 담지 않고 처음부터 다시 본다(창이 새 내용으로 바뀐다). */
  function confirmReplace() {
    if (!replacing || locked.current) return;
    const { current: shown, next } = replacing;
    const stored = cartItemWithOtherOption(readStoredCart(), next);
    if (stored && JSON.stringify(stored) === JSON.stringify(shown)) {
      addToCart(next);
      return;
    }
    setReplacing(null);
    startAdd(next);
  }

  function addToCart(item: RoundCartItem, endedRoundChecked = false) {
    if (!lock('cart')) return;
    const result = addItem(item);
    if (result.ok || result.reason !== 'different_round' || endedRoundChecked) {
      finishAdd(result);
      return;
    }
    // 담긴 회차가 끝났는지 확인하는 동안 처리 중으로 둔다. 바꾸지 않았으면 그때의 장바구니로 처음부터 다시 담는다.
    void replaceEndedRoundCart(result.items, item).then((replaced) => {
      if (replaced) {
        if (replaced.ok) leavePastRoundClearedNotice();
        finishAdd(replaced);
        return;
      }
      unlock();
      startAdd(item, true);
    });
  }

  function finishAdd(result: CartAddResult) {
    if (!result.ok) {
      unlock();
      setReplacing(null);
      setCartError(cartAddFailureMessage(result.reason));
      return;
    }
    setCartError(null);
    router.push('/cart');
  }

  function handleBuyNow(selection?: OptionSelection, chosenQuantity = quantity) {
    if (!roundProduct.isPurchasable) return;
    if (optionGroups.length > 0 && !selection) {
      setSheetIntent('buy');
      return;
    }

    if (!lock('buy')) return;
    const checkoutItem = roundCartItem(selection, chosenQuantity);
    try {
      startCheckout([checkoutItem]);
    } catch {
      unlock();
      setCartError('결제 정보를 저장하지 못했어요. 브라우저 저장소 설정을 확인해 주세요.');
      return;
    }

    setCartError(null);
    const checkoutUrl = '/checkout?from=cart';
    if (!session) {
      void Promise.resolve(signIn(undefined, { callbackUrl: checkoutUrl })).catch(() => {
        unlock();
        setCartError('로그인 화면을 열지 못했어요. 다시 눌러 주세요.');
      });
      return;
    }
    router.push(checkoutUrl);
  }

  return (
    <div>
      <div
        className="mt-5 flex flex-row flex-nowrap items-center justify-between gap-4 py-3"
        style={{ borderTop: 'var(--border)', borderBottom: 'var(--border)' }}
      >
        <div>
          <p
            className="m-0 p-0 leading-[1.55]"
            style={{
              fontWeight: 'var(--fw-bold)',
              color: 'var(--color-text)',
            }}
          >
            수량
          </p>
          {personLimit !== null && roundProduct.isPurchasable && (
            <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              {perCustomerItemLimitLabel(personLimit)}
            </p>
          )}
        </div>
        <div
          className="flex flex-row flex-nowrap items-center justify-start gap-1 px-1"
          style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
        >
          <button
            type="button"
            className={QUANTITY_BUTTON}
            aria-label="수량 줄이기"
            disabled={!roundProduct.isPurchasable}
            onClick={() => setQuantity(Math.max(1, quantity - 1))}
          >
            −
          </button>
          <p
            className="m-0 w-8 p-0 text-center leading-[1.55] font-normal"
            aria-live="polite"
            style={{
              fontSize: 'var(--font-size-md)',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 'var(--fw-extrabold)',
            }}
          >
            {quantity}
          </p>
          <button
            type="button"
            className={QUANTITY_BUTTON}
            aria-label="수량 늘리기"
            disabled={!roundProduct.isPurchasable || quantity >= maxQuantity}
            onClick={() => setQuantity(Math.min(maxQuantity, quantity + 1))}
          >
            +
          </button>
        </div>
      </div>

      <RoundBuyBar
        totalAmount={totalAmount}
        canBuy={roundProduct.isPurchasable}
        canAddToCart={roundProduct.isPurchasable}
        unavailableLabel={roundBuyUnavailableLabel(roundProduct.state, roundProduct.round?.status)}
        sellingNowHref={sellingNowHref}
        pending={pending}
        error={cartError}
        onAddToCart={() => handleAddToCart()}
        onBuyNow={() => handleBuyNow()}
      />

      {(showWish || showRestock) && (
        <div className="mt-5 flex flex-row flex-wrap items-stretch justify-start gap-2">
          {showWish && (
            <Button
              variant={wishlist.ids.has(product.id) ? 'default' : 'outline'}
              className="min-w-min flex-1"
              aria-pressed={wishlist.ids.has(product.id)}
              onClick={() => wishlist.toggle(product.id)}
            >
              {wishlist.ids.has(product.id) ? '이번 회차 찜함' : '이번 회차 찜하기'}
            </Button>
          )}
          {showRestock && (
            <Button
              variant={restock.ids.has(product.id) ? 'default' : 'outline'}
              className="min-w-min flex-[2]"
              aria-pressed={restock.ids.has(product.id)}
              onClick={() => void handleRestock()}
            >
              {restock.ids.has(product.id)
                ? '다음 회차 알림 신청함'
                : '다음 회차에 다시 보고 싶어요'}
            </Button>
          )}
        </div>
      )}
      {showWish && (
        <p
          className="m-0 mt-1.5 p-0 text-sm font-normal"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          찜은 이 휴대폰에만 남고, 이번 회차가 끝나면 비워져요.
        </p>
      )}
      {showRestock && restockError && (
        <p role="alert" className="m-0 mt-1.5 p-0 text-sm" style={{ color: 'var(--color-danger)' }}>
          {restockError}
        </p>
      )}
      {showRestock && (
        <p
          className="m-0 mt-1.5 p-0 text-sm font-normal"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          신청 수는 판매자가 다음 회차 상품을 고를 때 참고해요. 알림 문자는 아직 보내지 않아요.
        </p>
      )}
      {notOpenYet && isFeatureOn('open-alert') && (
        // 아직 열리지 않은 회차는 홈과 같은 안내로 주문이 열리는 소식을 볼 곳을 둔다.
        <div className="mt-3">
          <KakaoChannelCta />
        </div>
      )}
      {!notOpenYet && (showWish || showRestock || showFullNews) && (
        // 다음 회차 소식은 카카오톡 채널에서 본다(찜·알림 신청은 회차가 바뀌면 이어지지 않는다). 자리가 찬 상품에도 둔다.
        <div className="mt-3">
          <KakaoChannelCta compact title={KAKAO_CHANNEL_NEXT_ROUND_TITLE} />
        </div>
      )}

      <ConfirmDialog
        state={replacing ? (pending === 'cart' ? 'submitting' : 'open') : 'closed'}
        content={replacing && optionReplaceConfirmContent(replacing.current, replacing.next)}
        onConfirm={confirmReplace}
        onClose={() => setReplacing(null)}
      />

      {optionGroups.length > 0 && (
        <OptionSheet
          opened={sheetIntent !== null}
          onClose={() => setSheetIntent(null)}
          groups={optionGroups}
          basePrice={roundProduct.item.roundPrice}
          initialQuantity={quantity}
          personLimit={personLimit}
          intent={sheetIntent ?? 'cart'}
          availability={optionAvailability}
          onConfirm={(selection, chosenQuantity, intent) => {
            setSheetIntent(null);
            if (intent === 'cart') handleAddToCart(selection, chosenQuantity);
            else handleBuyNow(selection, chosenQuantity);
          }}
        />
      )}
    </div>
  );
}
