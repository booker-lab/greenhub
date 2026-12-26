import type { SaleRound, SaleRoundItem } from '@greenhub/shared';
import type { ReactNode } from 'react';
import HandwrittenNote from '@/components/HandwrittenNote';
import { REDELIVERY_FEE_NOTICE } from '@/lib/purchase-notices';
import { roundOrderCloseStep } from '@/lib/round-close-step';
import type { RoundProductState } from '@/lib/round-product-state';
import {
  formatRoundDay,
  formatRoundDeliveryPromise,
  formatRoundTime,
  formatRoundWeekdayPart,
  isRoundDelivered,
  ROUND_FULL_DETAIL,
  ROUND_FULL_LABEL,
  ROUND_FULL_TITLE,
  roundAuctionLabel,
  roundDeliveryStepTime,
  roundPhase,
} from '@/lib/round-schedule-label';
import type { SizeSection } from '../_lib/product-detail-sections';
import { SizeFacts } from './RoundDetailSections';

interface RoundPurchasePanelProps {
  round: SaleRound;
  item: SaleRoundItem;
  state: RoundProductState;
  isPurchasable: boolean;
  sizeFacts: SizeSection['facts'];
  note: string | null;
  storeName: string | null;
}

/** 도착일 글자. 예: "12월 29일(화) 아침 도착", 도착 시각이 지났으면 "배송일 12월 22일(화)". */
function arrivalLabel(deliveryEndAt: string, nowMillis: number): string {
  const day = formatRoundDay(deliveryEndAt);
  if (!day) return '화요일 오전 9시까지 문 앞 도착';
  if (isRoundDelivered(deliveryEndAt, nowMillis)) return `배송일 ${day}`;
  const part = formatRoundWeekdayPart(deliveryEndAt)?.split(' ')[1];
  return `${day}${part ? ` ${part}` : ''} 도착`;
}

/**
 * 상품 상세의 요약(ui-redesign-plan.md §3): 상품명 → 가격과 도착일 한 줄 → 크기 한 줄 → 손글씨 한마디.
 * 값만 받아 그린다. 판매자 미리보기는 도착일 없이 쓰고, 아직 가격이 없으면 가격 줄을 뺀다.
 */
export function RoundSummary({
  name,
  price,
  priceMuted = false,
  arrival,
  sizeFacts,
  note,
  storeName,
}: {
  name: string;
  price: number | null;
  /** 끝난 회차·품절처럼 살 수 없는 가격을 옅게 쓴다. */
  priceMuted?: boolean;
  arrival?: ReactNode;
  /** 키·꽃대·꽃 송이. 비면 줄째 뺀다. */
  sizeFacts: SizeSection['facts'];
  /** 이번 회차 한마디. 없으면 손글씨 카드를 뺀다. */
  note: string | null;
  /** 손글씨 카드에 쓸 가게 이름. 아직 모르면 null. */
  storeName: string | null;
}) {
  return (
    <>
      <h1
        id="round-purchase-title"
        className="m-0 text-[34px] leading-[1.26]"
        style={{
          color: 'var(--color-text)',
          fontFamily: 'var(--font-title)',
          fontWeight: 'var(--fw-bold)',
          letterSpacing: '-0.03em',
          textWrap: 'balance',
        }}
      >
        {name}
      </h1>
      {(price !== null || arrival) && (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          {price !== null && (
            <p
              className="m-0 text-[26px] leading-[1.5] tabular-nums"
              style={{
                color: priceMuted ? 'var(--color-text-secondary)' : 'var(--color-text)',
                fontWeight: 'var(--fw-bold)',
              }}
            >
              {price.toLocaleString('ko-KR')}원
            </p>
          )}
          {arrival && (
            <p className="m-0" style={{ color: 'var(--color-text-secondary)' }}>
              {arrival}
            </p>
          )}
        </div>
      )}
      <SizeFacts facts={sizeFacts} />
      {note && (
        <HandwrittenNote
          note={note}
          source={`${storeName ? `${storeName} · ` : ''}이번 회차 한마디`}
          className="mt-5 pc:mt-4 !rotate-[-1.2deg]"
        />
      )}
    </>
  );
}

// 회차 상품의 요약. 상품명은 회차에 올린 시점의 이름(productNameSnapshot), 가격은 회차 가격(roundPrice)을 쓴다.
// 일정은 RoundScheduleSteps, 필수 고지는 RoundPurchaseNotices.
export default function RoundPurchasePanel({
  round,
  item,
  state,
  isPurchasable,
  sizeFacts,
  note,
  storeName,
}: RoundPurchasePanelProps) {
  const closed = state === 'closed';
  const soldOut = state === 'sold_out';
  const full = state === 'full';
  const notOpenYet = !closed && round.status === 'SCHEDULED';
  // 구매할 수 없을 때만 이유를 도착일 앞에 붙인다(제목 위 상태 태그·회차 이름 라벨은 두지 않는다).
  const statusLabel = isPurchasable
    ? null
    : soldOut
      ? '품절'
      : full
        ? ROUND_FULL_LABEL
        : closed
          ? '판매 마감'
          : notOpenYet
            ? '판매 예정 회차'
            : '구매 불가';

  return (
    <section
      className="pt-5 pc:pt-0"
      aria-labelledby="round-purchase-title"
      data-round-state={state}
      data-round-purchasable={isPurchasable}
    >
      <RoundSummary
        name={item.productNameSnapshot}
        price={item.roundPrice}
        priceMuted={!isPurchasable && !notOpenYet}
        arrival={
          <>
            {statusLabel && (
              <>
                <strong style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}>
                  {statusLabel}
                </strong>
                {'\u00a0· '}
              </>
            )}
            <span className="inline-block max-w-full">
              {arrivalLabel(round.schedule.deliveryEndAt, Date.now())}
            </span>
          </>
        }
        sizeFacts={sizeFacts}
        note={note}
        storeName={storeName}
      />
    </section>
  );
}

/** 주문부터 배송까지의 일정. 수량·구매 버튼 바로 위에 둔다. 배송 지역은 사기 전에 알아야 하므로 주문을 받는 동안 버튼 위에도 쓴다. */
export function RoundScheduleSteps({ round, state }: { round: SaleRound; state: RoundProductState }) {
  const now = Date.now();
  const phase = roundPhase(round, now);
  const closed = state === 'closed';
  const full = state === 'full';
  const notOpenYet = !closed && round.status === 'SCHEDULED';
  const steps = [
    notOpenYet
      ? { label: '주문 시작', value: formatRoundTime(round.schedule.orderOpenAt) ?? '일정 확인 중' }
      : null,
    // 마감 시각이 지난 회차는 홈과 같이 "~까지" 없이 "주문 마감됨"과 시각만 보인다.
    roundOrderCloseStep(round, now),
    {
      label: roundAuctionLabel(round.schedule.auctionAt),
      value: formatRoundTime(round.schedule.auctionAt) ?? '일정 확인 중',
    },
    {
      label: '문 앞 도착',
      value: roundDeliveryStepTime(round.schedule.deliveryEndAt, phase) ?? '화요일 오전 9시까지',
    },
  ].filter((step): step is { label: string; value: string } => step !== null);

  return (
    <div className="mt-8 pc:mt-4">
      <ol className="m-0 list-none rounded-lg bg-card px-4 py-1 pc:py-0.5" aria-label="주문부터 배송까지">
        {steps.map((step, index) => (
          <li
            key={step.label}
            className="flex flex-wrap justify-between gap-x-3 py-2.5 pc:py-1.5"
            style={index > 0 ? { borderTop: '1px solid var(--color-border)' } : undefined}
          >
            <span style={{ fontWeight: 'var(--fw-bold)' }}>{step.label}</span>
            <span className="tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
              {step.value}
            </span>
          </li>
        ))}
      </ol>
      {full && (
        <div className="mt-3 rounded-lg bg-secondary px-4 py-3" role="status">
          <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
            {ROUND_FULL_TITLE}
          </p>
          <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            {ROUND_FULL_DETAIL}
          </p>
        </div>
      )}
      {!closed && !notOpenYet && !full && (
        <p
          className="m-0 mt-2.5 text-sm pc:mt-1.5"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          경기도 이천시 직접 배송이에요. 결제는 이 회차 가격으로 해요.
        </p>
      )}
    </div>
  );
}

const NOTICE_TITLE = { color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' } as const;
const NOTICE_TEXT = { color: 'var(--color-text-secondary)' } as const;

/**
 * 회차 상품의 필수 고지(배송 지역·기상 연기·재배송비·청약철회). 상품 설명 아래에 둔다.
 * 배송이 끝난 회차에는 배송 약속을 쓰지 않는다. 배송 약속은 그 회차의 문 앞 도착 시각(deliveryEndAt)으로 쓰고, 읽지 못할 때만 "화요일 오전 9시까지"(2026-11-26 사용자 결정).
 */
export function RoundPurchaseNotices({ deliveryEndAt }: { deliveryEndAt?: string | null }) {
  return (
    <section
      aria-label="회차 배송·청약철회 안내"
      className="flex flex-col gap-5 text-sm leading-[1.6] [&_p]:m-0"
    >
      <div>
        <p className="mb-1" style={NOTICE_TITLE}>
          경기 이천 직접배송
        </p>
        <p style={NOTICE_TEXT}>
          {deliveryEndAt && isRoundDelivered(deliveryEndAt, Date.now())
            ? '경기도 이천시 직접배송만 제공합니다.'
            : `경기도 이천시 직접배송만 제공하며, ${formatRoundDeliveryPromise(deliveryEndAt)}합니다.`}
        </p>
      </div>

      <div>
        <p style={NOTICE_TITLE}>기상 상황에 따른 배송 연기</p>
        <p style={NOTICE_TEXT}>
          안전한 배송이 어려운 기상 상황에는 배송이 연기될 수 있습니다. 판매자 책임으로 재배송비
          없이 새 배송 일정을 안내합니다.
        </p>
      </div>

      <div>
        <p style={NOTICE_TITLE}>다시 배송할 때의 재배송비</p>
        <p style={NOTICE_TEXT}>{REDELIVERY_FEE_NOTICE}</p>
      </div>

      <div className="flex flex-col gap-2">
        <p style={NOTICE_TITLE}>청약철회 제한 안내</p>
        <p style={NOTICE_TEXT}>
          호접란은 경매 직후 가장 신선한 상태로 바로 보내 드리는 살아 있는 꽃입니다. 받으신 뒤에는
          시간이 지날수록 신선도와 상품 가치가 현저히 감소해 다시 판매할 수 없으므로, 단순 변심에
          의한 교환·반품(청약철회)은 할 수 없습니다. 주문 마감 전에는 마이페이지에서 주문을 취소할
          수 있고, 주문 마감 후에는 주문하신 수량대로 경매에서 매입해 바로 배송을 준비합니다.
        </p>
        <p style={NOTICE_TEXT}>
          상품 불량·오배송·배송 중 파손처럼 표시·광고 또는 계약 내용과 다르게 이행된 경우는
          제외되며, 받은 날부터 3개월(그 사실을 안 날부터 30일) 이내에 판매자 부담으로 교환·반품할
          수 있습니다. 받으신 날 사진과 함께 알려 주시면 빠르게 처리해 드립니다.
        </p>
      </div>
    </section>
  );
}
