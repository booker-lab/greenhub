'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { PhotoPending } from '@/components/ProductPhoto';
import ResilientImage from '@/components/ResilientImage';
import type { DetailPhoto } from '../_lib/detail-photos';

// 회차 상품 상세의 큰 사진과 작은 사진 줄. 첫 화면에 이름·가격·크기 한 줄(휴대폰)과 구매 버튼(PC)이 함께 들어오게
// 높이를 잡았다(ui-redesign-plan.md §3).
const FRAME = 'relative overflow-hidden pc:aspect-[580/470] pc:rounded-(--photo-radius)';
/** 사진과 설명이 놓이는 왼쪽 단의 폭. */
export const DETAIL_PHOTO_SIZES =
  '(min-width: 1240px) 580px, (min-width: 1024px) calc(100vw - 560px), 430px';

/** 큰 사진 첫 장. 불러오는 자리(RoundDetailSkeleton)가 같은 파일을 받아 그대로 이어지게 함께 쓴다. */
const FIRST_PHOTO = { preload: true, fetchPriority: 'high' } as const;
const PHOTO_CROP = { objectFit: 'cover', objectPosition: '50% 30%' } as const;

/** 실제 받는 꽃과 다를 수 있음을 알린다(product-registration-restructure-plan.md §2). */
function SamplePhotoLabel() {
  return (
    <span
      className="absolute bottom-3 left-4 rounded-sm bg-background px-2 py-0.5 text-[13px] leading-5 text-foreground"
      style={{ fontWeight: 'var(--fw-bold)' }}
    >
      예시 사진
    </span>
  );
}

/** 상품·회차를 불러오는 동안의 큰 사진 자리. 서버가 아는 첫 사진(product-server.ts)이 있으면 첫 HTML부터 보인다. */
export function DetailPhotoPlaceholder({ photo }: { photo: string | null }) {
  return (
    <div
      className={`${FRAME} aspect-[390/380]`}
      style={{ background: 'var(--color-apricot)' }}
    >
      {photo && (
        <>
          <ResilientImage
            fill
            src={photo}
            alt=""
            sizes={DETAIL_PHOTO_SIZES}
            style={PHOTO_CROP}
            {...FIRST_PHOTO}
          />
          <SamplePhotoLabel />
        </>
      )}
    </div>
  );
}

export default function RoundProductPhotos({
  photos,
  name,
}: {
  photos: DetailPhoto[];
  name: string;
}) {
  const [activeSrc, setActiveSrc] = useState(photos[0]?.src);
  const carouselRef = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(
    0,
    photos.findIndex(({ src }) => src === activeSrc),
  );
  // 판매자 미리보기처럼 보는 중에 사진이 늘거나 순서가 바뀌어도 고른 사진에 머문다. 그 사진이 빠졌으면 지금 자리의 사진이다.
  const order = photos.map(({ src }) => src).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: 사진을 고를 때가 아니라 사진 목록이 바뀔 때만 자리를 맞춘다.
  useLayoutEffect(() => {
    const carousel = carouselRef.current;
    if (!carousel) return;
    const shown = Math.round(carousel.scrollLeft / carousel.offsetWidth) || 0;
    if (!photos.some(({ src }) => src === activeSrc)) {
      setActiveSrc(photos[Math.min(shown, photos.length - 1)]?.src);
    } else if (shown !== activeIndex) {
      carousel.scrollTo({ left: activeIndex * carousel.offsetWidth, behavior: 'instant' });
    }
  }, [order]);
  const pending = <PhotoPending drawingClassName="h-[64%] w-auto" />;

  // 사진이 없으면 다른 사진을 대신 쓰지 않고 낮은 자리에 난초 선 그림만 둔다.
  if (photos.length === 0) {
    return <div className={`${FRAME} aspect-[390/300]`}>{pending}</div>;
  }

  return (
    <>
      <div className={`${FRAME} aspect-[390/380]`}>
        <div
          ref={carouselRef}
          // 넘기기는 아래 사진 버튼이 맡으므로 스크롤 칸 자체에는 초점을 두지 않는다.
          tabIndex={-1}
          onScroll={(event) => {
            const { scrollLeft, offsetWidth } = event.currentTarget;
            setActiveSrc(photos[Math.round(scrollLeft / offsetWidth)]?.src);
          }}
          className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]"
          style={{ background: 'var(--color-apricot)' }}
        >
          {photos.map(({ src, label }, index) => (
            <div key={src} className="relative h-full w-full shrink-0 snap-start">
              <ResilientImage
                fill
                src={src}
                fallback={pending}
                alt={`${name} ${label ?? index + 1}`}
                sizes={DETAIL_PHOTO_SIZES}
                style={PHOTO_CROP}
                {...(index === 0 ? FIRST_PHOTO : { loading: 'lazy' })}
              />
            </div>
          ))}
        </div>

        <SamplePhotoLabel />
      </div>

      {photos.length > 1 && (
        <div className="grid grid-cols-5 gap-2 px-5 pt-2.5 pc:max-w-[420px] pc:px-0">
          {photos.map(({ src, label }, index) => {
            const active = activeIndex === index;
            return (
              <button
                key={src}
                type="button"
                aria-label={`${label ?? `${index + 1}번째`} 사진 보기`}
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  const carousel = carouselRef.current;
                  setActiveSrc(src);
                  carousel?.scrollTo({ left: index * carousel.offsetWidth, behavior: 'smooth' });
                }}
                className="block min-h-11 min-w-0 cursor-pointer rounded-(--photo-radius-sm) border-0 bg-transparent p-0 text-center text-[13px] leading-[1.5]"
                style={{
                  color: active ? 'var(--color-text)' : 'var(--color-text-secondary)',
                  fontWeight: active ? 'var(--fw-bold)' : undefined,
                }}
              >
                <span
                  className={`relative block aspect-square overflow-hidden rounded-(--photo-radius-sm) ${active ? 'outline-2 outline-offset-2 outline-primary outline-solid' : ''}`}
                  style={{ background: 'var(--color-apricot)' }}
                >
                  <ResilientImage
                    fill
                    src={src}
                    alt=""
                    sizes="80px"
                    style={{ objectFit: 'cover', objectPosition: '50% 30%' }}
                  />
                </span>
                {label && <span className="mt-1 block">{label}</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
