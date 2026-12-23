import { Button } from '@greenhub/ui/components/button';
import { cn } from '@greenhub/ui/lib/utils';
import type * as React from 'react';
import { Spinner } from './spinner';

// packages/ui Button에 기사 앱의 크기·색(ui-redesign-plan.md §5.3)을 입힌다. 글자 칸은 대문자 높이로 잘라
// (text-box-trim) 세로 가운데를 맞춘다. 가장 작은 버튼도 누르는 높이가 44px이다.

const SIZE = {
  sm: { root: 'h-11 rounded-[14px] px-[18px] text-sm', withLeft: 'ps-[14px]', loader: 20 },
  md: { root: 'h-[54px] rounded-[16px] px-5 text-base', withLeft: 'ps-4', loader: 24 },
  lg: { root: 'h-[54px] rounded-[16px] px-5 text-base', withLeft: 'ps-4', loader: 24 },
  /** 화면의 주요 행동 하나(도착 사진 찍고 완료 등): 높이 64px·모서리 18px. */
  xl: { root: 'h-16 rounded-[18px] px-6 text-lg font-bold', withLeft: 'ps-5', loader: 28 },
} as const;

const TONE = {
  brand: 'bg-primary text-primary-foreground hover:bg-ui-primary-hover',
  /** 두 번째 행동(다시 시도·확인했어요). 카드·바탕·문제 면 어디에 놓아도 보이는 연초록 면이다. */
  soft: 'bg-(--driver-soft) text-(--driver-soft-ink) hover:bg-(--driver-soft)',
  red: 'bg-ui-red-filled text-white hover:bg-ui-red-filled-hover',
  gray: 'bg-ui-gray-6 text-background hover:bg-ui-gray-7',
  /** 취소처럼 물러나는 행동. */
  default: 'bg-(--driver-action-surface) text-ui-ink hover:bg-(--driver-action-surface)',
  /** 바탕 위에 바로 놓는 흰 카드 버튼(로그아웃). */
  card: 'bg-card text-ui-ink hover:bg-card',
  // 아래 셋은 화면 모드와 관계없이 늘 검은 사진 화면에서만 쓴다.
  camera: 'bg-(--driver-now-action) text-(--driver-now-action-ink) hover:bg-(--driver-now-action)',
  white: 'bg-white text-[#14201a] hover:bg-white',
  // 화면을 바꾸는 다음 커밋까지만 두는 예전 이름.
  'brand-outline': 'bg-(--driver-soft) text-(--driver-soft-ink) hover:bg-(--driver-soft)',
  'white-outline': 'bg-[#2b3630] text-white hover:bg-[#2b3630]',
  'dark-gray': 'bg-[#2b3630] text-white hover:bg-[#2b3630]',
} as const;

export type AppButtonTone = keyof typeof TONE;

type CommonProps = {
  tone?: AppButtonTone;
  size?: keyof typeof SIZE;
  fullWidth?: boolean;
  loading?: boolean;
  leftSection?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
};

type ButtonProps = CommonProps & {
  href?: undefined;
  type?: 'button' | 'submit';
  disabled?: boolean;
  onClick?: () => void;
  'aria-label'?: string;
};

type AnchorProps = CommonProps & {
  href: string;
  target?: string;
  rel?: string;
  'aria-label'?: string;
};

function rootClassName({
  tone = 'brand',
  size = 'sm',
  fullWidth,
  loading,
  leftSection,
  disabled,
  className,
}: CommonProps & { disabled?: boolean }) {
  const s = SIZE[size];
  return cn(
    'relative inline-block w-auto cursor-pointer overflow-hidden border-0 py-0 text-center align-middle font-bold no-underline transition-none select-none disabled:opacity-100',
    s.root,
    // 글자 크기 유틸리티가 줄 높이도 정하므로 크기 뒤에 둔다.
    'leading-none',
    TONE[tone],
    leftSection ? s.withLeft : null,
    fullWidth ? 'block w-full' : null,
    // 꺼진 버튼은 까닭(재배송비 결제 대기 등)을 글자로 알리므로 읽히는 대비로 둔다.
    disabled && !loading
      ? 'cursor-not-allowed bg-ui-gray-2 text-ui-gray-5 hover:bg-ui-gray-2'
      : null,
    // packages/ui Button은 disabled일 때 회색 면을 칠하므로, 로딩 중에는 같은 색을 disabled에도 다시 준다.
    loading
      ? TONE[tone]
          .split(' ')
          .filter((c) => !c.startsWith('hover:'))
          .map((c) => `disabled:${c}`)
          .join(' ')
      : null,
    loading
      ? "cursor-not-allowed before:pointer-events-none before:absolute before:-inset-px before:rounded-[inherit] before:bg-white/15 before:blur-[12px] before:content-['']"
      : null,
    className,
  );
}

function Inner({ size = 'sm', loading, leftSection, children }: CommonProps) {
  return (
    <>
      {loading && (
        <span
          aria-hidden="true"
          className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-[calc(-50%+1px)]"
        >
          <Spinner size={SIZE[size].loader} className="text-current" />
        </span>
      )}
      <span
        className={cn(
          'flex h-full items-center justify-center overflow-visible',
          loading && 'translate-y-full opacity-0',
        )}
      >
        {leftSection && <span className="me-2.5 flex items-center">{leftSection}</span>}
        <span
          className={cn(
            'flex h-full items-center overflow-hidden whitespace-nowrap [text-box-edge:cap_alphabetic] [text-box-trim:trim-both]',
            loading && 'opacity-20',
          )}
        >
          {children}
        </span>
      </span>
    </>
  );
}

/** 기사 앱 버튼. href가 있으면 링크로 그린다. */
export function AppButton(props: ButtonProps | AnchorProps) {
  if (props.href !== undefined) {
    const { href, target, rel, style, 'aria-label': ariaLabel } = props;
    return (
      <a
        href={href}
        target={target}
        rel={rel}
        aria-label={ariaLabel}
        style={style}
        className={rootClassName(props)}
      >
        <Inner {...props} />
      </a>
    );
  }
  const { type = 'button', disabled, loading, onClick, style, 'aria-label': ariaLabel } = props;
  return (
    <Button
      type={type}
      disabled={disabled || loading}
      data-loading={loading || undefined}
      onClick={onClick}
      aria-label={ariaLabel}
      style={style}
      className={rootClassName({ ...props, disabled: disabled || loading })}
    >
      <Inner {...props} />
    </Button>
  );
}
