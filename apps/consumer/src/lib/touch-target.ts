// 소비자 화면의 눌리는 영역 최소 크기(design-standard.md §4 "터치 영역 최소 44", 2026-11-13 사용자 결정).
// 공용 부품(@greenhub/ui Button 36·30·42px, Input 36px)의 기본 크기는 그대로 두고, 소비자 화면에서만 className으로 44px를 준다.
// Tailwind 11 단계(2.75rem)는 44px로 var(--touch-target)과 같은 값이다(touch-target.test.mjs가 두 값을 맞춰 본다).

/** 44px. --touch-target과 같은 값. 처리 중 버튼의 도는 원 크기(높이 ÷ 1.8) 계산에 쓴다. */
export const TOUCH_TARGET_PX = 44;

/** 직접 그린 글자 버튼의 최소 높이 44px. 글자가 두 줄이 되면 늘어난다. */
export const TOUCH_HEIGHT = 'min-h-11';

/** 아이콘만 있는 버튼 44×44px. */
export const TOUCH_ICON = 'size-11';

type TouchButtonSize =
  | 'default'
  | 'xs'
  | 'sm'
  | 'md'
  | 'lg'
  | 'compact-xs'
  | 'compact-sm'
  | 'icon'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon-lg';

// 글자 있는 버튼은 높이를 고정하지 않고 최소 높이만 준다. 글자가 길거나 커서 한 줄에 들어가지 않으면 낱말 단위로 줄을
// 나누고 버튼이 아래로 늘어난다. 공용 버튼의 글자 칸은 한 줄로 자르므로 함께 푼다.
// 두 줄의 간격은 글자 크기의 1.25배에 가깝게 하되, 버튼의 원래 줄 높이(1lh)에서 2px 단위로만 바꾼다. 가운데 맞춤이
// 1px도 움직이지 않아 한 줄 버튼은 모양이 그대로다. 이 계산을 모르는 브라우저에서는 원래 줄 높이를 쓴다.
const TEXT_WRAP =
  'h-auto max-w-full py-2 text-center break-keep whitespace-normal [&_[data-slot=button-label]]:leading-[calc(1lh-round(1lh-1.25em,2px))] [&_[data-slot=button-label]]:whitespace-normal';

// 공용 Button 크기마다 덧씌우는 최소 높이·최소 폭·글자 크기. 44px보다 작은 크기는 44px로 키우고, 13px 글자(xs·sm·compact-xs)는
// 15px(text-sm)로 올린다. 굵기는 건드리지 않고, text-sm이 줄 높이를 바꾸지 않게 공용 버튼의 leading-none을 다시 준다. lg는 공용 부품의 높이 50px를 그대로 최소 높이로 쓴다.
const TEXT_BUTTON_SIZE: Record<Exclude<TouchButtonSize, `icon${string}`>, string> = {
  default: 'min-h-11 min-w-11',
  xs: 'min-h-11 min-w-11 text-sm leading-none',
  sm: 'min-h-11 min-w-11 text-sm leading-none',
  md: 'min-h-11 min-w-11',
  lg: 'min-h-12.5',
  'compact-xs': 'min-h-11 min-w-11 text-sm leading-none',
  'compact-sm': 'min-h-11 min-w-11',
};

const isIconSize = (size: string) => size === 'icon' || size.startsWith('icon-');

/**
 * 공용 Button·ButtonLink·LoadingButton의 size에 맞는 클래스. 화면이 높이를 바꿀 때는 고정 높이(h-*)가 아니라 최소 높이
 * (min-h-*)를 준다. 고정 높이를 주면 큰 글자가 다시 잘린다(touch-target.test.mjs가 막는다).
 */
export function touchButtonClassName(size: string | null | undefined): string {
  const name = size ?? 'default';
  if (isIconSize(name)) return TOUCH_ICON;
  return `${TEXT_WRAP} ${TEXT_BUTTON_SIZE[name as keyof typeof TEXT_BUTTON_SIZE] ?? ''}`.trim();
}

/** 44px로 키운 버튼이면 그 높이(px), 원래 더 큰 크기(lg)면 undefined. */
export function touchButtonHeight(size: string | null | undefined): number | undefined {
  return size === 'lg' ? undefined : TOUCH_TARGET_PX;
}

// 체크박스(@greenhub/ui Checkbox)는 보이는 네모(20px)를 키우지 않고, 라벨까지 포함한 눌리는 줄을 44px로 만든다.
// 라벨 위아래에 12px 누름 영역을 더하고(20 + 12 + 12 = 44), 네모는 첫 줄에 맞춰 12px 내린 뒤, 줄 전체를 위아래로 12px 당겨
// 화면 배치는 그대로 둔다. 네모 둘레 12px(네모 기준 44×44px)도 눌린다.
export const TOUCH_CHECKBOX =
  "-my-3 [&_label]:py-3 [&>div:first-child]:mt-3 [&_input]:before:absolute [&_input]:before:-inset-3 [&_input]:before:content-['']";
