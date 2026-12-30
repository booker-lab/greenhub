import type { SaleRound } from '@greenhub/shared';
import { Check, Droplets, Flower2, Sun, Thermometer } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import ResilientImage from '@/components/ResilientImage';
import { formatRoundTime, isRoundDelivered, roundAuctionLabel } from '@/lib/round-schedule-label';
import { flowerTopicTitle } from '../_lib/flower-topic';
import type { CareGuideSection, FlowerSection, SizeSection } from '../_lib/product-detail-sections';
import { CARE_GUIDE_SECTION_ID } from '../_lib/section-ids';
import { DETAIL_PHOTO_SIZES } from './RoundProductPhotos';
import SizeDrawing from './SizeDrawing';

// 회차 상품 상세의 설명 구역(product-registration-restructure-plan.md §6). 모두 값만 받아 그리고 조회하지 않는다.
// 값이 비면 그 구역만, 사진이 없거나 불러오지 못하면 그 사진만 뺀다.

const LINE = { borderTop: '1px solid var(--color-border)' } as const;
const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;

const CARE_ICONS: Record<string, typeof Sun> = {
  watering: Droplets,
  light: Sun,
  temperature: Thermometer,
  repotting: Flower2,
};

export function DetailSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  // 본문은 조회가 끝난 뒤 그려져, 브라우저가 주소의 #자리를 찾을 때는 아직 없다. 그려진 다음 그 자리로 옮긴다.
  useEffect(() => {
    if (window.location.hash === `#${id}`) document.getElementById(id)?.scrollIntoView();
  }, [id]);
  return (
    <section aria-labelledby={id} className="pt-[34px]">
      <h2
        id={id}
        className="m-0 mb-3 scroll-mt-4 text-[21px] leading-[1.4]"
        style={{
          color: 'var(--color-text)',
          fontFamily: 'var(--font-title)',
          fontWeight: 'var(--fw-bold)',
          letterSpacing: '-0.03em',
        }}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

// 비율과 여백을 사진 자체에 둔다. 불러오지 못하면 사진이 통째로 빠져 빈 자리가 남지 않는다.
function SectionPhoto({ src, alt }: { src: string | undefined; alt: string }) {
  if (!src) return null;
  return (
    <ResilientImage
      key={src}
      src={src}
      alt={alt}
      width={580}
      height={387}
      sizes={DETAIL_PHOTO_SIZES}
      className="mb-3.5 block aspect-[3/2] h-auto w-full rounded-(--photo-radius) object-cover object-[50%_40%]"
      style={{ background: 'var(--color-apricot)' }}
    />
  );
}

/** 이름·가격 아래의 크기 한 줄. 값이 있는 칸만 나눠 놓고, 하나뿐이면 상자 없이 글로 쓴다("꽃대 2대"). */
export function SizeFacts({ facts }: { facts: SizeSection['facts'] }) {
  if (facts.length === 0) return null;
  if (facts.length === 1) {
    return (
      <p className="m-0 mt-1 tabular-nums" style={SECONDARY}>
        {facts[0].label}{' '}
        <span style={{ color: 'var(--color-text)', ...BOLD }}>{facts[0].value}</span>
      </p>
    );
  }
  return (
    <dl className="m-0 mt-3.5 flex rounded-lg bg-card py-3 pc:mt-3 pc:py-2">
      {facts.map(({ label, value }, index) => (
        <div
          key={label}
          className="flex min-w-0 flex-1 flex-col-reverse px-1 text-center"
          style={index > 0 ? { borderLeft: '1px solid var(--color-border)' } : undefined}
        >
          <dt className="text-sm" style={SECONDARY}>
            {label}
          </dt>
          <dd className="m-0 text-[17px] leading-[1.45] tabular-nums" style={BOLD}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function PickCriteria({
  criteria,
  photo,
  name,
  auctionAt,
}: {
  criteria: string[];
  photo: string | undefined;
  name: string;
  /** 회차의 경매 시각. 회차가 없으면 비워 둔다. */
  auctionAt?: string;
}) {
  if (criteria.length === 0) return null;
  return (
    <DetailSection id="pick-criteria-title" title="이렇게 골라 보내드려요">
      <SectionPhoto src={photo} alt={`${name} 꽃을 가까이에서 본 모습`} />
      <ul className="m-0 list-none p-0">
        {criteria.map((criterion, index) => (
          <li
            key={`${criterion}-${index}`}
            className={`flex gap-3 text-[17px] leading-[1.5] ${index > 0 ? 'py-[13px]' : 'pt-1 pb-[13px]'}`}
            style={index > 0 ? LINE : undefined}
          >
            <Check
              size={24}
              strokeWidth={1.9}
              aria-hidden
              className="shrink-0"
              style={{ color: 'var(--color-primary)' }}
            />
            <span className="min-w-0">{criterion}</span>
          </li>
        ))}
      </ul>
      <p className="m-0 pt-3 text-sm" style={{ ...LINE, ...SECONDARY }}>
        {photo && '사진은 예시예요. '}주문을 마감한 뒤 {roundAuctionLabel(auctionAt)}에서 이 기준에 맞는
        화분을 골라요.
      </p>
    </DetailSection>
  );
}

export function SizeDetail({
  drawing,
  photo,
  name,
}: {
  drawing: SizeSection['drawing'];
  photo: string | undefined;
  name: string;
}) {
  if (!drawing && !photo) return null;
  return (
    <DetailSection id="size-title" title="받아 보시는 크기">
      <SectionPhoto src={photo} alt={`${name} 크기를 다른 물건과 비교한 모습`} />
      {drawing ? (
        <div className="rounded-(--photo-radius) bg-card px-4 pt-[18px] pb-3.5">
          <SizeDrawing {...drawing} />
          <p className="m-0 mt-2 text-sm" style={SECONDARY}>
            500ml 물병 옆에 두면 이만해요. 살아 있는 꽃이라 조금씩 달라요.
          </p>
        </div>
      ) : (
        <p className="m-0 text-sm" style={SECONDARY}>
          살아 있는 꽃이라 크기는 조금씩 달라요.
        </p>
      )}
    </DetailSection>
  );
}

export function ArrivalSteps({
  schedule,
  photo,
  name,
}: {
  /** 회차가 없으면 null이고 날짜 없이 순서만 쓴다. */
  schedule: SaleRound['schedule'] | null;
  photo: string | undefined;
  name: string;
}) {
  const auctionAt = schedule && formatRoundTime(schedule.auctionAt);
  const arrival = schedule && formatRoundTime(schedule.deliveryEndAt);
  const steps = [
    {
      title: auctionAt ? `${auctionAt}, 경매` : roundAuctionLabel(null),
      text: '주문받은 수만큼 직접 골라요',
    },
    { title: '같은 날, 포장', text: '포장해서 배송을 준비해요' },
    {
      title: schedule
        ? `${arrival ? `${arrival}${isRoundDelivered(schedule.deliveryEndAt, Date.now()) ? '' : '까지'}` : '화요일 오전'}, 문 앞`
        : '문 앞 도착',
      text: '도착하면 문 앞 사진을 볼 수 있어요',
    },
  ];
  return (
    <DetailSection id="arrival-title" title="이렇게 도착해요">
      <SectionPhoto src={photo} alt={`${name} 포장한 모습`} />
      <ol className="m-0 list-none p-0">
        {steps.map(({ title, text }, index) => (
          <li
            key={title}
            className="relative grid grid-cols-[30px_minmax(0,1fr)] gap-x-3 pb-[18px] last:pb-0"
          >
            {index < steps.length - 1 && (
              <span
                aria-hidden
                className="absolute top-[30px] bottom-0 left-[14px] w-0.5"
                style={{ background: 'var(--color-border)' }}
              />
            )}
            <span
              aria-hidden
              className="flex size-[30px] items-center justify-center rounded-full bg-primary text-sm text-primary-foreground"
              style={BOLD}
            >
              {index + 1}
            </span>
            <div>
              <p className="m-0" style={BOLD}>
                {title}
              </p>
              <p className="m-0 text-sm" style={SECONDARY}>
                {text}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </DetailSection>
  );
}

export function FlowerIntro({
  flower,
  photo,
  name,
}: {
  flower: FlowerSection;
  photo: string | undefined;
  name: string;
}) {
  const { intro, occasions, rows } = flower;
  if (!intro && occasions.length === 0 && rows.length === 0) return null;
  return (
    <DetailSection id="flower-title" title={flowerTopicTitle(name)}>
      <SectionPhoto src={photo} alt={`${name} 집에 둔 모습`} />
      <div className="flex flex-col gap-4">
        {intro && <p className="m-0 leading-[1.7] whitespace-pre-line">{intro}</p>}
        {occasions.length > 0 && (
          <ul aria-label="이럴 때 좋아요" className="m-0 flex list-none flex-wrap gap-2 p-0">
            {occasions.map((occasion) => (
              <li
                key={occasion}
                className="rounded-sm px-3 py-[5px] text-sm"
                style={{ background: 'var(--color-apricot)', ...BOLD }}
              >
                {occasion}
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && (
          <dl className="m-0 rounded-lg bg-card px-4 py-1">
            {rows.map(({ label, value }, index) => (
              <div
                key={label}
                className="flex justify-between gap-3 py-3"
                style={index > 0 ? LINE : undefined}
              >
                <dt className="shrink-0" style={BOLD}>
                  {label}
                </dt>
                <dd className="m-0 text-right" style={SECONDARY}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </DetailSection>
  );
}

export function CareGuide({ guide }: { guide: CareGuideSection | null }) {
  if (!guide) return null;
  return (
    <DetailSection id={CARE_GUIDE_SECTION_ID} title="오래 보는 법">
      <dl className="m-0 rounded-lg bg-card px-4 py-1">
        {guide.rows.map((row, index) => {
          const Icon = CARE_ICONS[row.key];
          return (
            <div
              key={row.key}
              className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-3.5"
              style={index > 0 ? LINE : undefined}
            >
              <dt className="contents" style={BOLD}>
                {Icon ? (
                  <Icon
                    size={24}
                    strokeWidth={1.9}
                    aria-hidden
                    style={{ color: 'var(--color-primary)' }}
                  />
                ) : (
                  <span />
                )}
                <span>{row.label}</span>
              </dt>
              <dd className="col-start-2 m-0" style={SECONDARY}>
                {row.text}
              </dd>
            </div>
          );
        })}
      </dl>
    </DetailSection>
  );
}
