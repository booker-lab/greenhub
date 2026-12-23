import ResilientImage from '@/components/ResilientImage';

// 위가 둥근 아치 사진(ui-redesign-plan.md §3.3). 모양은 가로÷세로 비율(--arch) 하나로 정해진다. 위쪽 모서리는 폭의
// 절반(반원)이고 아래는 4px이다. 화면 폭에 따라 비율을 바꾸려면 className으로 --arch를 준다(예: 'lg:[--arch:0.945]').
const ARCH = 'var(--arch, 0.786)';
const ARCH_STYLE = {
  aspectRatio: ARCH,
  background: 'var(--color-apricot)',
  borderRadius: `50% 50% 4px 4px / calc(${ARCH} * 50%) calc(${ARCH} * 50%) 4px 4px`,
} as const;

/** 난초 선 그림. 사진이 없는 자리에만 쓴다. 다른 상품의 사진이나 지어낸 사진을 대신 넣지 않는다. */
export function OrchidDrawing({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 160 190"
      fill="none"
      stroke="var(--color-orchid-line)"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M80 186c2-40-6-70-4-100" />
      <path
        d="M80 184c-20-22-42-24-56-18 14 14 34 22 56 18zM82 184c18-18 38-20 54-12-14 12-34 18-54 12z"
        fill="var(--color-orchid-leaf)"
      />
      <g fill="var(--color-bg)">
        <path d="M78 60c-10-14-9-30 0-40 9 10 10 26 0 40zM78 62c-18 14-32 14-40 8 8-8 22-14 40-8zM78 62c18 14 32 14 40 8-8-8-22-14-40-8z" />
        <path d="M76 58c-14 2-34-6-38-20 16-4 32 4 38 20zM80 58c14 2 34-6 38-20-16-4-32 4-38 20z" />
      </g>
      <path d="M78 60c-5 6-5 12 0 16 5-4 5-10 0-16z" fill="var(--color-orchid-line)" />
    </svg>
  );
}

/** 사진 자리를 채우는 살구 면 + 난초 선 그림. 상품 자리에는 "사진 준비 중"을 함께 쓴다. */
export function PhotoPending({
  caption = true,
  className = '',
  drawingClassName = 'w-[46%]',
}: {
  caption?: boolean;
  className?: string;
  drawingClassName?: string;
}) {
  return (
    <span
      className={`absolute inset-0 flex flex-col items-center justify-center gap-1 ${className}`}
      style={{ background: 'var(--color-apricot)' }}
    >
      <OrchidDrawing className={drawingClassName} />
      {caption && (
        <span
          className="text-[13px] leading-[1.4]"
          style={{ color: 'var(--color-text-secondary)', fontWeight: 'var(--fw-bold)' }}
        >
          사진 준비 중
        </span>
      )}
    </span>
  );
}

// 사진이 없는 자리의 여백. tile은 + 버튼 자리(아래 52px)를 비워 글자가 가려지지 않게 하고, 작은 thumb는 글자 없이 그림만 둔다.
const PENDING_LAYOUT = {
  tile: { className: 'pt-3 pb-[52px]', caption: true, drawing: 'w-[46%]' },
  row: { className: 'pt-3 pb-1.5', caption: true, drawing: 'w-[46%]' },
  thumb: { className: 'pt-2', caption: false, drawing: 'w-[70%]' },
} as const;

/** 상품 아치 사진. 사진이 없거나 불러오지 못하면 난초 선 그림을 보인다. */
export default function ArchPhoto({
  src,
  alt,
  sizes,
  dimmed = false,
  className,
  size = 'tile',
}: {
  src: string | null | undefined;
  alt: string;
  sizes: string;
  /** 지난 회차처럼 끝난 상품의 사진을 옅게 보인다. "사진 준비 중" 글자는 읽히게 그대로 둔다. */
  dimmed?: boolean;
  className?: string;
  /** 놓이는 자리: 목록 타일, 장바구니 줄(104px 안팎), 결제 요약의 작은 사진. */
  size?: keyof typeof PENDING_LAYOUT;
}) {
  const layout = PENDING_LAYOUT[size];
  const pending = (
    <PhotoPending
      caption={layout.caption}
      className={layout.className}
      drawingClassName={layout.drawing}
    />
  );
  return (
    <span className={`relative block overflow-hidden ${className ?? ''}`} style={ARCH_STYLE}>
      {src ? (
        <ResilientImage
          key={src}
          fill
          src={src}
          fallback={pending}
          alt={alt}
          sizes={sizes}
          // 꽃이 위쪽에 있는 세로 사진이 많아 위쪽을 기준으로 자른다.
          style={{ objectFit: 'cover', objectPosition: '50% 0', opacity: dimmed ? 0.6 : 1 }}
        />
      ) : (
        pending
      )}
    </span>
  );
}
