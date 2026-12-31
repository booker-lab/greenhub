'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Fragment, useRef, useState } from 'react';
import type { OrderBenchmarkExtras } from '@/app/mypage/orders/[id]/_detail';
import { CARE_GUIDE_SECTION_ID } from '@/app/products/[id]/_lib/section-ids';
import { LoadingButton } from '@/components/LoadingButton';
import { LoadFailure } from '@/components/LoadState';
import { SECTION_TITLE, TITLE_STYLE } from '@/components/PageFrame';
import { useCart } from '@/hooks/useCart';
import { saleRoundsErrorMessage, useSaleRounds } from '@/hooks/useSaleRounds';
import { addClearingEndedRound, leavePastRoundClearedNotice } from '@/lib/ended-round-cart';
import { isFeatureOn } from '@/lib/features';
import { REORDER_CHECKING_LABEL, reorderUnavailableLabel } from '@/lib/reorder-notice';
import { cartAddFailureMessage, roundItemCartInput, roundProductHref } from '@/lib/round-quick-add';
import { fetchNeedsOptionChoice } from '@/lib/round-quick-add-options';
import OrderReviews from './OrderReviews';

// MY 주문 상세의 벤치마킹 비교 기능: 옵션·선물 표시, 후기 쓰기, 다시 주문하기, 관리 안내.

const REVIEWABLE = new Set(['DELIVERED', 'PICKED_UP', 'REVIEWED']);

/** 옵션 확인이 아주 빨리 끝나도 이만큼은 다시 받지 않는다(hooks/useQuickAdd와 같은 값). */
const MIN_LOCK_MS = 600;

export default function OrderDetailExtras({
  orderId,
  storeId,
  status,
  isRoundOrder,
  items,
  extras,
}: {
  orderId: string;
  storeId: string;
  status: string;
  isRoundOrder: boolean;
  items: Array<{ id: string; productName: string }>;
  extras: OrderBenchmarkExtras;
}) {
  const router = useRouter();
  const { data: session } = useSession();
  const token = session?.user?.accessToken ?? null;
  const { addItem } = useCart();
  const reviewsOn = isFeatureOn('reviews') && REVIEWABLE.has(status);
  const reorderOn = isFeatureOn('reorder') && isRoundOrder;
  const saleRounds = useSaleRounds(reorderOn ? storeId : null);
  const { currentRound } = saleRounds;
  const [reorderMessage, setReorderMessage] = useState<string | null>(null);
  // 다 담지 못했을 때 손님이 이어서 갈 곳: 옵션을 고를 상품 화면과, 일부라도 담겼으면 장바구니.
  const [reorderLinks, setReorderLinks] = useState<Array<[href: string, label: string]>>([]);
  // 누름은 다시 그리기보다 빨리 이어질 수 있어 잠금은 ref로 판단하고, 화면에는 상태로 보인다(hooks/useQuickAdd와 같다).
  const reorderLocked = useRef(false);
  const [reordering, setReordering] = useState(false);

  const nameOf = (id: string) => items.find((item) => item.id === id)?.productName ?? '상품';
  // 이미 산 옵션·택 문구·선물·포장 라벨은 주문의 기록이라 기능 스위치를 꺼도 보인다.
  const optionLines = extras.items.filter((item) => item.optionLabel || item.tagTexts);
  const showGift = extras.gift !== null;
  // 포장 라벨: 선물이면 보내는 분 이름과 같으므로 선물 칸에서 함께 알린다.
  const packageLabel = showGift ? null : extras.packageLabel;
  const reorderable =
    reorderOn && currentRound?.status === 'OPEN'
      ? extras.items
          .map((item) => ({
            item,
            roundItem: currentRound.items.find(
              (candidate) =>
                candidate.productId === item.productId && candidate.status === 'ACTIVE',
            ),
          }))
          .filter((entry) => entry.roundItem)
      : [];

  if (
    optionLines.length === 0 &&
    !showGift &&
    !packageLabel &&
    !reviewsOn &&
    !reorderOn &&
    !(isFeatureOn('care-guide') && REVIEWABLE.has(status))
  ) {
    return null;
  }

  /**
   * 담을 수 있는 상품을 담는다. 모두 담았으면 장바구니로, 옵션을 고를 상품 하나뿐이면 그 상품 화면으로 옮기고 true,
   * 아니면 이유와 갈 곳을 알리고 false.
   */
  async function addReorderItems(): Promise<boolean> {
    // 옵션(화분 등)을 골라야 하는 상품은 옵션 없이 담지 않는다. 상품 화면에서 골라 담게 한다.
    const needsOptions = await Promise.all(
      reorderable.map((entry) => fetchNeedsOptionChoice(entry.roundItem!.productId)),
    );
    let added = 0;
    const skipped: typeof reorderable = [];
    let failure: string | null = null;
    for (const [index, entry] of reorderable.entries()) {
      if (needsOptions[index]) {
        skipped.push(entry);
        continue;
      }
      const input = roundItemCartInput(entry.roundItem!, entry.item.quantity);
      const { result, cleared } = await addClearingEndedRound(addItem, input);
      if (cleared) leavePastRoundClearedNotice();
      if (!result.ok) {
        // 저장소에 쓰지 못하면 나머지도 담기지 않는다. 부른 쪽이 다시 누르라고 알린다.
        if (result.reason === 'storage_failed') throw new Error(result.reason);
        failure = cartAddFailureMessage(result.reason);
        continue;
      }
      added += 1;
    }
    if (added > 0 && skipped.length === 0) {
      router.push('/cart');
      return true;
    }
    if (reorderable.length === 1 && skipped.length === 1) {
      router.push(roundProductHref(skipped[0].roundItem!));
      return true;
    }
    setReorderMessage(
      skipped.length > 0
        ? `${added > 0 ? `${added}개 상품을 담았어요. ` : ''}화분 등 옵션을 골라야 하는 상품 ${skipped.length}개는 상품 화면에서 옵션을 골라 담아 주세요.`
        : (failure ?? '담을 상품이 없어요.'),
    );
    const links = new Map(
      skipped.map(({ item, roundItem }) => [
        roundProductHref(roundItem!),
        `${nameOf(item.id)} 옵션 고르기`,
      ]),
    );
    // 다른 회차 상품이 있어 담지 못했으면 장바구니에서 비워야 한다.
    if (added > 0 || (failure && skipped.length === 0)) links.set('/cart', '장바구니로 가기');
    setReorderLinks([...links]);
    return false;
  }

  async function reorder() {
    if (reorderLocked.current) return;
    reorderLocked.current = true;
    setReordering(true);
    setReorderMessage(null);
    setReorderLinks([]);
    const minimum = new Promise((resolve) => setTimeout(resolve, MIN_LOCK_MS));
    let leaving = false;
    try {
      leaving = await addReorderItems();
    } catch {
      setReorderMessage('장바구니에 담지 못했어요. 다시 눌러 주세요.');
    }
    // 장바구니로 옮겨 가는 동안에는 이 화면이 닫힐 때까지 잠가 둔다.
    if (leaving) return;
    await minimum;
    reorderLocked.current = false;
    setReordering(false);
  }

  return (
    <div className="mb-5 flex flex-col gap-4">
      {(optionLines.length > 0 || showGift || packageLabel) && (
        <div
          className="p-4"
          style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
        >
          <div className="flex flex-col gap-1">
            {optionLines.map((item) => (
              <Fragment key={item.id}>
                <p className="m-0 text-sm">
                  {[nameOf(item.id), item.optionLabel].filter(Boolean).join(' · ')}
                </p>
                {item.tagTexts?.map(({ main, sub }, index, pots) => (
                  <p
                    // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 곧 몇 번째 화분인지다. 주문한 글은 바뀌지 않는다.
                    key={index}
                    className="m-0 text-sm [overflow-wrap:anywhere]"
                  >
                    {pots.length > 1 ? `${index + 1}번째 화분 택 문구` : '택 문구'} · {main}
                    {sub && ` (작은 줄: ${sub})`}
                  </p>
                ))}
              </Fragment>
            ))}
            {packageLabel && <p className="m-0 text-sm">포장 라벨 · {packageLabel}</p>}
            {showGift && extras.gift && (
              <div
                className={`flex flex-col gap-0.5 ${optionLines.length > 0 ? 'mt-1.5' : 'mt-0'}`}
              >
                <p className="m-0 text-sm font-bold">선물</p>
                <p className="m-0 text-sm">받는 분 · {extras.gift.recipientName}</p>
                {extras.gift.recipientPhone && (
                  <p className="m-0 text-sm">받는 분 연락처 · {extras.gift.recipientPhone}</p>
                )}
                <p className="m-0 text-sm">
                  보내는 분 · {extras.gift.senderName}
                  {extras.packageLabel ? ' (포장 라벨로 붙여요)' : ''}
                </p>
                {extras.gift.cardMessage && (
                  <p className="m-0 text-sm">카드 문구 · "{extras.gift.cardMessage}"</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {reviewsOn && token && (
        <OrderReviews
          orderId={orderId}
          token={token}
          items={extras.items.map((item) => ({
            id: item.id,
            productId: item.productId,
            productName: nameOf(item.id),
          }))}
        />
      )}

      {isFeatureOn('care-guide') && REVIEWABLE.has(status) && (
        <div
          className="p-4"
          style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
        >
          <p className={SECTION_TITLE} style={TITLE_STYLE}>
            받은 꽃 관리 안내
          </p>
          <div className="mt-1 flex flex-col gap-0.5">
            {extras.items.map((item) => (
              <Link
                key={item.id}
                href={`/products/${encodeURIComponent(item.productId)}#${CARE_GUIDE_SECTION_ID}`}
                className="inline-flex min-h-11 items-center"
                style={{ color: 'var(--color-text)', fontSize: 'var(--font-size-sm)' }}
              >
                {nameOf(item.id)} 관리법 보기 →
              </Link>
            ))}
          </div>
        </div>
      )}

      {reorderOn && saleRounds.status === 'error' && (
        <LoadFailure
          message={saleRounds.error ?? saleRoundsErrorMessage(null)}
          onRetry={saleRounds.refetch}
          className="py-4"
        />
      )}
      {reorderOn && saleRounds.status !== 'error' && (
        <div>
          <LoadingButton
            className="w-full leading-[1.25] font-bold"
            variant="secondary"
            size="lg"
            disabled={reorderable.length === 0}
            loading={reordering}
            onClick={reorder}
          >
            {reorderable.length > 0
              ? `이번 회차로 다시 주문하기 (${reorderable.length}개\u00a0상품)`
              : saleRounds.status === 'loading'
                ? REORDER_CHECKING_LABEL
                : reorderUnavailableLabel(
                    saleRounds.rounds,
                    [...new Set(extras.items.map((item) => item.productId))],
                    Date.now(),
                  )}
          </LoadingButton>
          {reorderMessage && (
            <p role="alert" className="m-0 mt-1.5 text-sm" style={{ color: 'var(--color-danger)' }}>
              {reorderMessage}
            </p>
          )}
          {reorderLinks.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5">
              {reorderLinks.map(([href, label]) => (
                <Link
                  key={href}
                  href={href}
                  className="inline-flex min-h-11 items-center"
                  style={{ color: 'var(--color-text)', fontSize: 'var(--font-size-sm)' }}
                >
                  {label} →
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
