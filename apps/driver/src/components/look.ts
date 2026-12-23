// 기사 앱 공통 모양(ui-redesign-plan.md §5.2·§5.3). 색은 globals.css 토큰에서 온다.
// 카드 모서리 22px·안쪽 18px, 카드 사이 12px, 화면 좌우 14px. 테두리와 그림자 대신 바탕과 면의 색 차이로 나눈다.

/** 본문 기본: 16px·줄 높이 1.55·여백 0. 글자 크기는 화면마다 inline style로 덮는다. */
export const text = 'm-0 p-0 text-base/[1.55] font-normal';

/** 화면 제목(26px·800). */
export const screenTitle =
  'm-0 text-(length:--font-size-title) leading-[1.35] font-extrabold tracking-[-0.02em] text-(--color-text)';

/** 화면을 바꾸는 다음 커밋까지만 두는 예전 이름. */
export const titleH4 = screenTitle;

/** 흰 카드 면. 안쪽 여백은 쓰는 곳에서 준다(행 전체가 링크인 카드가 있다). */
export const card = 'rounded-[var(--radius)] bg-card';

/** 묶음 제목(17px·700). */
export const sectionTitle = 'm-0 text-[17px]/[1.4] font-bold text-(--color-text)';

/** 상태 칩(13px·모서리 9px). 색은 chipTone으로 준다. 늘 글자를 넣는다(색만으로 상태를 알리지 않는다). */
export const chip =
  'inline-flex min-h-6 items-center rounded-[9px] px-2 py-0.5 text-[13px]/[1.4] font-bold whitespace-nowrap';

export const chipTone = {
  preparing: 'bg-(--driver-chip-preparing) text-(--driver-chip-preparing-ink)',
  delivering: 'bg-(--driver-chip-delivering) text-(--driver-chip-delivering-ink)',
  done: 'bg-(--driver-chip-done) text-(--driver-chip-done-ink)',
  held: 'bg-(--driver-chip-held) text-(--driver-chip-held-ink)',
} as const;

/** 화면 아래 고정 바(하단 메뉴 바로 위). 안에 주요 버튼 하나를 둔다. */
export const actionBar =
  'sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 bg-card px-3.5 py-3 [box-shadow:var(--driver-bar-shadow)]';

/** 화면 머리의 뒤로가기 버튼(44px). */
export const backButton =
  '-ml-2.5 flex size-11 cursor-pointer appearance-none items-center justify-center border-0 bg-transparent p-0 no-underline';

// 확인 창(모서리 22px). 창 위치·z는 하단 메뉴(z 100)를 덮도록 각 창이 직접 준다.
/** 창 면. 그림자 대신 뒤 화면을 어둡게 덮어 구분한다. */
export const dialogPopup =
  'm-auto flex h-fit max-h-[90dvh] w-[min(440px,calc(100vw-28px))] flex-col overflow-y-auto rounded-[22px] bg-background text-ui-ink outline-none';
export const dialogHeader = 'rounded-t-[22px] pr-14 pl-[18px]';
export const dialogBody = 'px-[18px] pb-[18px]';
/** 창 제목(20px·800). */
export const dialogTitle =
  'm-0 p-0 text-xl/[1.35] font-extrabold text-ui-ink [overflow-wrap:anywhere] [word-break:keep-all]';
/** 닫기 버튼: 누르는 자리 44px(그림은 20px). closeButtonClassName 뒤에 둔다. */
export const dialogClose = 'top-2 right-2 size-11 appearance-none border-0 p-2';
/** 취소·확인 두 버튼을 같은 폭으로 둔다. */
export const dialogActions = 'mt-1 flex gap-2.5 *:min-w-0 *:flex-1 *:px-3';
