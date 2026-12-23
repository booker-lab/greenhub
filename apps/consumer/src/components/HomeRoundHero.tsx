'use client';

import { ChevronDown } from 'lucide-react';
import { Fragment } from 'react';
import { PhotoPending } from '@/components/ArchPhoto';
import DeadlineStrip from '@/components/DeadlineStrip';
import HandwrittenNote from '@/components/HandwrittenNote';
import ResilientImage from '@/components/ResilientImage';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { isFeatureOn } from '@/lib/features';
import { homeRoundHeroState } from '@/lib/home-round-hero';
import { roundDeadline } from '@/lib/round-deadline';
import { homeNoteSource, pickHomeFeature } from '@/lib/round-items';

const TITLE_ID = 'home-round-hero-title';
const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const STRONG = { color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' } as const;

// 휴대폰은 사진 → 카드 → 제목 순서로 쌓고, PC는 왼쪽 글·오른쪽 사진이다. 불러오는 중 자리(HomeSkeleton)도 같은 틀을 쓴다.
export const HERO_FRAME =
  'mx-auto w-full max-w-[1280px] home-wide:grid home-wide:grid-cols-[480px_minmax(0,1fr)]';
// PC 사진은 화면 오른쪽 끝까지 닿는다. 본문 폭(1280px)보다 넓은 화면에서는 남는 만큼 밖으로 늘린다.
export const HERO_MEDIA =
  'relative home-wide:col-start-2 home-wide:row-start-1 home-wide:self-start home-wide:mr-[min(0px,calc((1280px-100vw)/2))]';
export const HERO_PHOTO =
  'relative overflow-hidden home-wide:aspect-auto home-wide:h-[470px] home-wide:rounded-l-[235px]';
export const HERO_NOTE =
  'relative z-[1] -mt-[50px] mr-5 ml-11 home-wide:absolute home-wide:bottom-[34px] home-wide:-left-10 home-wide:m-0 home-wide:w-[330px]';
export const HERO_TEXT =
  'px-5 pt-7 home-wide:col-start-1 home-wide:row-start-1 home-wide:pt-[52px] home-wide:pr-0 home-wide:pl-14';

interface Props {
  round: PublicSaleRound | null;
  /** 주문이 끝난 회차 다음에 열리는 회차 안내 한 줄(없으면 null). */
  nextRoundNotice: string | null;
  /** 손글씨 카드에 쓸 가게 이름. 이미 받은 매장 정보에 없으면 null. */
  storeName: string | null;
}

// 홈 첫 구역(ui-redesign-plan.md §3): 대표 상품 큰 사진 → 손글씨 카드 → 제목 → 날짜·지역 → 마감 띠 → 단계별 날짜.
// 상태별 문구는 lib/home-round-hero, 대표 상품과 한마디는 lib/round-items, 마감 띠 문구는 lib/round-deadline이 정한다.
export default function HomeRoundHero({ round, nextRoundNotice, storeName }: Props) {
  const now = Date.now();
  const hero = homeRoundHeroState(round, now);
  // 판매 예정·마감 뒤 제목은 글자가 많아 PC에서 52px이면 네 줄이 된다.
  const longTitle = hero.kind === 'scheduled' || hero.kind === 'closed';
  const feature = pickHomeFeature(round);
  const pending = <PhotoPending caption={feature !== null} drawingClassName="h-[64%] w-auto" />;

  return (
    <section aria-labelledby={TITLE_ID} className={HERO_FRAME}>
      <div className={HERO_MEDIA}>
        <div className={`${HERO_PHOTO} ${feature ? 'aspect-[390/380]' : 'aspect-[390/240]'}`}>
          {feature?.imageUrl ? (
            <ResilientImage
              key={feature.imageUrl}
              fill
              preload
              src={feature.imageUrl}
              fallback={pending}
              alt={feature.productName}
              sizes="(min-width: 1024px) calc(100vw - 480px), (max-width: 430px) 100vw, 430px"
              style={{ objectFit: 'cover', objectPosition: '50% 25%' }}
            />
          ) : (
            pending
          )}
        </div>
        {feature?.note && (
          <HandwrittenNote
            note={feature.note}
            source={homeNoteSource(feature.productName, storeName)}
            className={HERO_NOTE}
          />
        )}
      </div>

      <div className={HERO_TEXT}>
        <h2
          id={TITLE_ID}
          className={`m-0 text-[34px] leading-[1.26] home-wide:leading-[1.22] ${longTitle ? 'home-wide:text-[42px]' : 'home-wide:text-[52px]'}`}
          style={{
            color: 'var(--color-text)',
            fontFamily: 'var(--font-title)',
            fontWeight: 'var(--fw-bold)',
            letterSpacing: '-0.03em',
          }}
        >
          <span className="block">{hero.title[0]}</span>{' '}
          <span className="block">{hero.title[1]}</span>
        </h2>
        <div className="mt-2 home-wide:mt-4 home-wide:text-[18px]" style={SECONDARY}>
          {hero.delivery && <p className="m-0">{hero.delivery}</p>}
          <p className="m-0">경기도 이천시 직접 배송</p>
        </div>

        <div className="mt-[18px] flex flex-col gap-2 home-wide:mt-[26px] home-wide:max-w-[360px]">
          {round && hero.kind !== 'none' && (
            <DeadlineStrip
              deadline={roundDeadline(round, now, { fullDate: isFeatureOn('countdown-date') })}
            />
          )}
          {nextRoundNotice && (
            <p className="m-0" style={STRONG}>
              {nextRoundNotice}
            </p>
          )}
          {isFeatureOn('demand-signals') && round?.demand && round.demand.buyerCount > 0 && (
            <p className="m-0" style={STRONG}>
              이번 회차 {round.demand.buyerCount}곳에서 주문했어요
            </p>
          )}
          {hero.steps.length > 0 && (
            <details className="group">
              {/* 지금 단계만 초록이고 나머지는 보조 글자색이다. */}
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <span
                  className="flex min-h-11 flex-row items-center justify-start gap-1.5 text-sm"
                  style={SECONDARY}
                >
                  {hero.steps.map((step, index) => (
                    <Fragment key={step.key}>
                      {index > 0 && <span>—</span>}
                      <span
                        aria-current={step.current ? 'step' : undefined}
                        style={
                          step.current
                            ? { color: 'var(--color-primary)', fontWeight: 'var(--fw-bold)' }
                            : undefined
                        }
                      >
                        {step.label}
                      </span>
                    </Fragment>
                  ))}
                  <span className="sr-only"> 날짜 보기</span>
                  <ChevronDown
                    size={18}
                    aria-hidden
                    className="ml-auto shrink-0 group-open:rotate-180"
                  />
                </span>
              </summary>
              <dl
                className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pb-1 text-sm"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {hero.steps.map((step) => (
                  <Fragment key={step.key}>
                    <dt
                      style={
                        step.current
                          ? { color: 'var(--color-primary)', fontWeight: 'var(--fw-bold)' }
                          : SECONDARY
                      }
                    >
                      {step.label}
                    </dt>
                    <dd className="m-0" style={{ color: 'var(--color-text)' }}>
                      {step.time}
                    </dd>
                  </Fragment>
                ))}
              </dl>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
