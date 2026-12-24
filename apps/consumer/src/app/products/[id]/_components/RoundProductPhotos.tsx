'use client';

import { useRef, useState } from 'react';
import { PhotoPending } from '@/components/ProductPhoto';
import ResilientImage from '@/components/ResilientImage';

// 회차 상품 상세의 큰 사진. 390×844 첫 화면에 "이렇게 골라 보내드려요"가 보이도록 높이를 잡았다(ui-redesign-plan.md §3).
const FRAME = 'relative overflow-hidden pc:rounded-(--photo-radius)';
const SIZES = '(min-width: 1240px) 580px, (min-width: 1024px) calc(100vw - 560px), 430px';

export default function RoundProductPhotos({ images, name }: { images: string[]; name: string }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const carouselRef = useRef<HTMLDivElement>(null);
  const pending = <PhotoPending drawingClassName="h-[64%] w-auto" />;

  // 사진이 없으면 다른 사진을 대신 쓰지 않고 낮은 자리에 난초 선 그림만 둔다.
  if (images.length === 0) {
    return <div className={`${FRAME} aspect-[390/300] pc:aspect-square`}>{pending}</div>;
  }

  return (
    <div className={`${FRAME} aspect-[390/400] pc:aspect-square`}>
      <div
        ref={carouselRef}
        // 넘기기는 아래 사진 버튼이 맡으므로 스크롤 칸 자체에는 초점을 두지 않는다.
        tabIndex={-1}
        onScroll={(event) => {
          const { scrollLeft, offsetWidth } = event.currentTarget;
          setActiveIndex(Math.round(scrollLeft / offsetWidth));
        }}
        className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]"
        style={{ background: 'var(--color-apricot)' }}
      >
        {images.map((src, index) => (
          <div key={`${src}-${index}`} className="relative h-full w-full shrink-0 snap-start">
            <ResilientImage
              fill
              src={src}
              fallback={pending}
              alt={`${name} ${index + 1}`}
              sizes={SIZES}
              preload={index === 0}
              fetchPriority={index === 0 ? 'high' : undefined}
              loading={index > 0 ? 'lazy' : undefined}
              style={{ objectFit: 'cover', objectPosition: '50% 30%' }}
            />
          </div>
        ))}
      </div>

      {/* 실제 받는 꽃과 다를 수 있음을 알린다(product-registration-restructure-plan.md §2). */}
      <span
        className="absolute bottom-3 left-4 rounded-[4px] bg-background px-2 py-0.5 text-[13px] leading-5 text-foreground"
        style={{ fontWeight: 'var(--fw-bold)' }}
      >
        예시 사진
      </span>

      {images.length > 1 && (
        <div className="absolute right-2 bottom-0 flex max-w-[70%] justify-end">
          {images.map((src, index) => (
            <button
              key={`${src}-${index}`}
              type="button"
              aria-label={`${index + 1}번째 사진 보기`}
              aria-current={activeIndex === index ? 'true' : undefined}
              onClick={() => {
                const carousel = carouselRef.current;
                setActiveIndex(index);
                carousel?.scrollTo({ left: index * carousel.offsetWidth, behavior: 'smooth' });
              }}
              className="flex h-11 w-11 min-w-6 shrink cursor-pointer items-center justify-center border-0 bg-transparent p-0 focus-visible:outline-offset-[-6px]"
            >
              {/* 밝은 꽃 위에서도 보이게 어두운 테두리를 두른다. */}
              <span
                aria-hidden
                className={`block h-2.5 rounded-full border border-solid border-foreground ${activeIndex === index ? 'w-6 bg-white' : 'w-2.5 bg-white/60'}`}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
