'use client';

import { ChevronDown } from 'lucide-react';
import { Fragment } from 'react';
import { PhotoPending } from '@/components/ProductPhoto';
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
// PC에서는 글과 사진 모두 본문(안쪽 1168px) 안에 머물고 세로 가운데를 맞춘다. 사진은 3:2이고 1200px부터 620px 폭이다.
export const HERO_FRAME =
  'mx-auto w-full max-w-[1280px] pc:grid pc:grid-cols-[minmax(0,1fr)_500px] pc:items-center pc:px-14 pc:pt-3 pc:min-[1200px]:grid-cols-[minmax(0,1fr)_620px]';
export const HERO_MEDIA = 'relative pc:col-start-2 pc:row-start-1';
export const HERO_PHOTO = 'relative overflow-hidden pc:aspect-[3/2] pc:rounded-(--photo-radius)';
// 카드는 사진 왼쪽 아래에 걸친다. 글 단의 제목·마감 띠(360px)까지 닿지 않게 왼쪽으로 나오는 폭을 정했다.
export const HERO_NOTE =
  'relative z-[1] -mt-[50px] mr-5 ml-11 pc:absolute pc:bottom-6 pc:-left-6 pc:m-0 pc:w-[300px] pc:min-[1200px]:-left-10 pc:min-[1200px]:w-[330px]';
export const HERO_TEXT = 'px-5 pt-7 pc:col-start-1 pc:row-start-1 pc:p-0';

/** 큰 사진의 크기와 자르는 자리. 불러오는 자리의 사진이 같은 파일을 받아 그대로 이어지게 함께 쓴다. */
export const HERO_PHOTO_IMAGE = {
  fill: true,
  preload: true,
  fetchPriority: 'high',
  sizes:
    '(min-width: 1200px) 620px, (min-width: 1024px) 500px, (max-width: 430px) 100vw, 430px',
  style: { objectFit: 'cover', objectPosition: '50% 25%' },
} as const;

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
  // 판매 예정·자리 참·마감 뒤 제목은 글자가 많아 PC에서 더 작게 써야 두 줄에 들어간다.
  const longTitle = hero.kind !== 'open' && hero.kind !== 'none';
  const feature = pickHomeFeature(round);
  const pending = (
    <PhotoPending
      caption={feature !== null}
      // PC에서는 왼쪽 아래 손글씨 카드가 "사진 준비 중"을 가리지 않게 그림을 오른쪽으로 민다.
      className={feature?.note ? 'pc:pl-[35%]' : ''}
      drawingClassName="h-[64%] w-auto"
    />
  );

  return (
    <section aria-labelledby={TITLE_ID} className={HERO_FRAME}>
      <div className={HERO_MEDIA}>
        <div className={`${HERO_PHOTO} ${feature ? 'aspect-[390/380]' : 'aspect-[390/240]'}`}>
          {feature?.imageUrl ? (
            <ResilientImage
              key={feature.imageUrl}
              {...HERO_PHOTO_IMAGE}
              src={feature.imageUrl}
              fallback={pending}
              alt={feature.productName}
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
          className={`m-0 text-[34px] leading-[1.26] pc:leading-[1.22] ${longTitle ? 'pc:text-[38px] pc:min-[1200px]:text-[42px]' : 'pc:text-[44px] pc:min-[1200px]:text-[52px]'}`}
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
        <div className="mt-2 pc:mt-4 pc:text-[18px]" style={SECONDARY}>
          {hero.delivery && <p className="m-0">{hero.delivery}</p>}
          <p className="m-0">경기도 이천시 직접 배송</p>
        </div>

        <div className="mt-[18px] flex flex-col gap-2 pc:mt-[26px] pc:max-w-[360px]">
          {/* 자리가 모두 찬 회차는 제목이 상태를 말하므로 띠 대신 설명만 둔다. */}
          {hero.note && (
            <p className="m-0" style={STRONG}>
              {hero.note}
            </p>
          )}
          {round && hero.kind !== 'none' && hero.kind !== 'full' && (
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
            <details className="group relative">
              {/* 지금 단계만 초록이고 나머지는 보조 글자색이다. */}
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <span
                  className="flex min-h-11 flex-row flex-wrap items-center justify-start gap-x-1.5 text-sm"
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
              {/* PC에서는 아래로 뜨는 카드다. 펼쳐도 세로 가운데에 놓인 글과 사진이 움직이지 않는다. */}
              <dl
                className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pb-1 text-sm pc:absolute pc:inset-x-0 pc:top-full pc:z-10 pc:rounded-lg pc:border pc:border-solid pc:border-border pc:bg-card pc:p-4"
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
