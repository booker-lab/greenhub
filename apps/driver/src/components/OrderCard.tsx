import type { Order } from '@greenhub/shared';
import { cn } from '@greenhub/ui/lib/utils';
import Link from 'next/link';
import { useOpenOrderClick } from '@/app/board/_lib/in-place-navigation';
import { getRedeliveryPaymentPresentation } from '@/app/board/_lib/redelivery-payment';
import {
  addressHeadline,
  headlineFontSize,
  isPreAssignmentOrder,
  preAssignmentNote,
  splitDeliveryAddress,
} from '@/lib/address-parts';
import { formatDeliveryDayLabel } from '@/lib/delivery-day';
import {
  type DriverOrderItem,
  orderItemLines,
  orderItemsLabel,
  orderItemsSummary,
} from '@/lib/order-quantity';
import { type PickupPlace, readPickupPlace } from '@/lib/pickup-place';
import { chip, chipTone, text } from './look';
import { PendingPhotoBadge, usePendingPhotoBadge } from './pending-photo-notice';

// 배송 중 탭의 첫 배송지는 동·호수를 크게 쓴 초록 카드 "다음 배송지"(variant="next", 한 화면에 하나), 나머지는
// 흰 카드 행(variant="row", 면은 목록이 그린다)이다(ui-redesign-plan.md §5.3·§5.5).

export type DriverListOrder = Order & {
  items?: DriverOrderItem[];
  deliveryAddress?: { address?: string } | null;
  /** 요청한 기사 본인에게 배정된 주문인지. 이전 API 응답에는 없다. */
  assignedToMe?: boolean;
  /** 회차 주문의 회차 배송 시작 시각(ISO). 회차가 없는 주문에는 없다. */
  deliveryDate?: string | null;
  /** 수거 대기 주문의 수거 가게 이름·주소. 다른 상태와 이전 API 응답에는 없다. */
  pickupStoreName?: string;
  pickupAddress?: string;
};

/** 한 번에 수거 고르기 칸. 있으면 행은 주문 상세로 가는 링크 대신 고르기 칸이 된다. */
export type OrderRowSelection = {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  /** 고를 수 없는 까닭 등 행 아래 짧은 안내. */
  note?: string | null;
};

function formatTime(value?: string | null) {
  if (!value) return '시간 미정';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '시간 미정';
  return date.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

// 한국어 주소가 낱말 중간에서 줄을 바꾸지 않게 한다. 긴 낱말만 아무 데서나 끊는다.
const keepWords = { wordBreak: 'keep-all', overflowWrap: 'anywhere' } as const;
const muted = { fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' } as const;

export default function OrderCard({
  order,
  tab,
  variant = 'row',
  selection,
}: {
  order: DriverListOrder;
  tab: string;
  variant?: 'next' | 'row';
  selection?: OrderRowSelection;
}) {
  const openOrder = useOpenOrderClick();
  const payment = getRedeliveryPaymentPresentation(order.redeliveryPayment);
  // 배송 중 주문의 완료 사진이 이 기기 대기열에 있으면 행에 상태 배지를 붙인다(Y3).
  const pendingPhotoKind = usePendingPhotoBadge(order.id);
  const pendingPhoto =
    order.status === 'DELIVERING' && pendingPhotoKind ? (
      <PendingPhotoBadge kind={pendingPhotoKind} />
    ) : null;
  const itemLines = orderItemLines(order.items);
  const isHub = order.deliveryMethod === 'hub';
  const isHeld = order.status === 'DELIVERY_HELD';
  // 거점은 거점 이름이 주인공이고 주소가 보조다. 직배송은 동·호수(상세 주소)가 주인공이다.
  const parts = isHub
    ? { base: order.hubAddress ?? '-', detail: order.hubName ?? '거점' }
    : (splitDeliveryAddress(order.address, order.deliveryAddress?.address) ?? {
        base: '-',
        detail: null,
      });
  const headline = isHub
    ? { title: parts.detail ?? parts.base, context: parts.base }
    : addressHeadline(parts);
  const itemsText = itemLines
    ? itemLines.join(', ')
    : order.productName
      ? orderItemsLabel(order.productName, order.quantity)
      : null;
  const methodText = isHub ? '거점 픽업' : order.deliveryMethod === 'parcel' ? '택배' : null;
  // 오늘(서울 날짜)이 아닌 회차 주문에만 배송일을 쓴다. 목록은 날짜와 관계없이 보이는 주문을 모두 보여 준다.
  const deliveryDayText = formatDeliveryDayLabel(order.deliveryDate, new Date());
  const paymentLine = payment && (
    <p
      className={text}
      style={{
        ...muted,
        ...keepWords,
        color: payment.color === 'red' ? 'var(--color-danger)' : 'var(--driver-text-muted)',
        fontWeight: payment.color === 'red' ? 'var(--fw-bold)' : 'var(--fw-regular)',
      }}
    >
      {payment.label} · {payment.description}
    </p>
  );

  if (variant === 'next') {
    const nowMuted = { fontSize: 'var(--font-size-sm)', color: 'var(--driver-now-muted)' } as const;
    return (
      <Link
        href={`/board/${order.id}`}
        // 상세는 화면에서 주문을 다시 조회하므로 카드마다 미리 받아 proxy 인증 확인을 늘리지 않는다.
        prefetch={false}
        // 목록 화면은 서버 이동 없이 앱 안에서 연다(신호가 없어도 앱을 떠나지 않는다).
        onClick={(event) => openOrder(event, order.id)}
        data-testid={`driver-order-${order.id}`}
        className="flex flex-col gap-3 rounded-[var(--radius)] bg-(--driver-now) p-[18px] text-(--driver-now-ink) no-underline"
      >
        <div className="flex flex-col gap-1">
          <p className={text} style={{ ...nowMuted, ...keepWords }}>
            다음 배송지{deliveryDayText ? ` · ${deliveryDayText}` : ''}
            {methodText ? ` · ${methodText}` : ''}
            {headline.context ? ` · ${headline.context}` : ''}
          </p>
          <h2
            className="m-0 leading-[1.2] font-extrabold tracking-[-0.03em] tabular-nums"
            style={{ fontSize: headlineFontSize(headline.title), ...keepWords }}
          >
            {headline.title}
          </h2>
        </div>
        {/* 멈춘 사진의 문제 색이 초록 면에 묻히지 않게 흰 카드 면 위에 둔다. */}
        {pendingPhoto && (
          <span className="self-start rounded-[9px] bg-card px-2.5 py-1 text-(--color-text)">
            {pendingPhoto}
          </span>
        )}
        <div className="flex flex-col gap-0.5">
          {/* 건넬 상품: 상품마다 한 줄. */}
          {(itemLines ?? (itemsText ? [itemsText] : [])).map((line, index) => (
            <p
              // biome-ignore lint/suspicious/noArrayIndexKey: 주문 상품 줄은 응답 순서 그대로 고정 — reorder 없음
              key={index}
              className="m-0 text-lg/[1.4] font-bold tabular-nums"
              style={keepWords}
            >
              {line}
            </p>
          ))}
          <p className={text} style={nowMuted}>
            받는 분 {order.buyerName || '–'}
          </p>
          {payment && (
            <p
              className={text}
              style={{
                fontSize: 'var(--font-size-sm)',
                fontWeight: 'var(--fw-bold)',
                ...keepWords,
              }}
            >
              {payment.label} · {payment.description}
            </p>
          )}
        </div>
        {/* 카드 전체가 배송지로 가는 링크이고, 이 면은 누를 자리를 보여 준다. */}
        <span className="flex h-[54px] items-center justify-center rounded-[16px] bg-(--driver-now-action) text-[17px] font-bold text-(--driver-now-action-ink)">
          배송지 열기
        </span>
      </Link>
    );
  }

  // 행: 제목은 동·호수(없으면 도로명·번지), 다음 줄은 배송일·나머지 주소·받는 분, 끝줄은 상품 요약(+ 수거 대기 탭의 수거 시각).
  // 상품과 수거 시각을 한 줄에 이어 붙이면 390px에서 수거 시각이 늘 잘려, 수거 시각은 줄어들지 않는 칸에 따로 둔다.
  const rowItemsText = orderItemsSummary(order.items) ?? itemsText;
  const pickupTimeText = tab === 'preparing' ? `수거 ${formatTime(order.preparedAt)}` : null;
  // 배정 전 주문은 API가 받는 분 이름·상세 주소를 싣지 않고 주소 줄에 동 단위 지역만 준다(2026-12-02 사용자 결정).
  const buyerText = isPreAssignmentOrder(order) ? preAssignmentNote(order) : order.buyerName || '–';
  const placeLine = [methodText, headline.context, buyerText].filter(Boolean).join(' · ');

  const rowBody = (
    <>
      {isHeld && <span className={cn(chip, chipTone.held, 'mb-1 self-start')}>배송 보류</span>}
      {/* 주소는 찾아갈 곳이라 말줄임으로 지우지 않고 낱말 단위로 줄을 바꾼다. */}
      <p className="m-0 text-[17px]/[1.4] font-bold tabular-nums" style={keepWords}>
        {headline.title}
      </p>
      {pendingPhoto}
      <p className={text} style={{ ...muted, ...keepWords }}>
        {deliveryDayText && (
          <span style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}>
            {deliveryDayText} 배송
          </span>
        )}
        {deliveryDayText && ' · '}
        {placeLine}
      </p>
      {(rowItemsText || pickupTimeText) && (
        <p className={cn(text, 'flex min-w-0 gap-1')} style={muted}>
          {rowItemsText && <span className="min-w-0 truncate">{rowItemsText}</span>}
          {pickupTimeText && (
            <span className="shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {rowItemsText ? '· ' : ''}
              {pickupTimeText}
            </span>
          )}
        </p>
      )}
      {paymentLine}
    </>
  );

  // 수거 장소 줄은 수거 대기 행 아래에 붙인다. 지도 링크는 행 링크·고르기 칸 밖에 둔다(링크 안에 링크를 두지 않는다).
  const pickup = tab === 'preparing' ? readPickupPlace(order) : null;
  const rowPadding = pickup ? 'px-[18px] pt-4 pb-1' : 'px-[18px] py-4';
  const row = selection ? (
    // 한 번에 수거 고르기: 행 전체가 고르기 칸의 이름표이고 상세로 가지 않는다.
    <label
      data-testid={`driver-order-${order.id}`}
      className={cn(
        'flex min-h-16 items-center gap-3 rounded-[var(--radius)]',
        rowPadding,
        selection.disabled ? 'cursor-not-allowed' : 'cursor-pointer',
      )}
      style={{ color: 'var(--color-text)' }}
    >
      <input
        type="checkbox"
        className="m-0 size-6 shrink-0"
        style={{ accentColor: 'var(--brand)' }}
        checked={selection.checked}
        disabled={selection.disabled}
        onChange={selection.onToggle}
      />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        {rowBody}
        {selection.note && (
          <p className={text} style={muted}>
            {selection.note}
          </p>
        )}
      </div>
    </label>
  ) : (
    <Link
      href={`/board/${order.id}`}
      prefetch={false}
      onClick={(event) => openOrder(event, order.id)}
      data-testid={`driver-order-${order.id}`}
      className={cn(
        'flex min-h-16 items-center gap-3 rounded-[var(--radius)] text-inherit no-underline',
        rowPadding,
      )}
      style={{ color: 'var(--color-text)' }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">{rowBody}</div>
      <ChevronRight />
    </Link>
  );

  if (!pickup) return row;
  return (
    <div className="flex flex-col pb-2">
      {row}
      <PickupLine orderId={order.id} pickup={pickup} indent={Boolean(selection)} />
    </div>
  );
}

/** 수거 대기 행의 "수거: 가게 이름 · 주소"와 카카오맵 주소 보기 링크(주소가 있을 때만). */
function PickupLine({
  orderId,
  pickup,
  indent,
}: {
  orderId: string;
  pickup: PickupPlace;
  indent: boolean;
}) {
  return (
    <div
      data-testid={`driver-order-pickup-${orderId}`}
      className={cn('flex min-h-11 items-center gap-3 px-[18px]', indent && 'pl-[54px]')}
    >
      {/* 수거 장소도 들를 곳이라 말줄임 없이 줄을 바꾼다. */}
      <p
        className={cn(text, 'min-w-0 flex-1')}
        style={{ ...muted, wordBreak: 'keep-all', overflowWrap: 'anywhere' }}
      >
        {pickup.label}
      </p>
      {pickup.mapHref && (
        <a
          href={pickup.mapHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="카카오맵에서 수거지 보기"
          className="-mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center underline underline-offset-4"
          style={{
            fontSize: 'var(--font-size-sm)',
            fontWeight: 'var(--fw-bold)',
            color: 'var(--color-text)',
          }}
        >
          지도
        </a>
      )}
    </div>
  );
}

function ChevronRight() {
  return (
    <svg
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}
