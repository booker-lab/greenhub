/** 아래 고정 구매 바의 지금 높이를 알리는 문서 루트 CSS 변수. globals.css의 scroll-padding-bottom이 읽는다. */
export const FIXED_BAR_HEIGHT_VAR = '--fixed-bar-height';

/**
 * 고정 구매 바의 ref. 바가 화면에 있는 동안 실제 높이를 문서 루트에 알린다. 글자를 크게 쓰거나 안내가 뜨면 바가 높아지는데,
 * 여백이 그만큼 따라가야 키보드로 옮긴 초점이 바 뒤에 숨지 않는다.
 */
export function trackFixedBarHeight(bar: HTMLElement | null) {
  if (!bar) return;
  const rootStyle = document.documentElement.style;
  const observer = new ResizeObserver(() => {
    rootStyle.setProperty(FIXED_BAR_HEIGHT_VAR, `${Math.ceil(bar.offsetHeight)}px`);
  });
  observer.observe(bar, { box: 'border-box' });
  return () => {
    observer.disconnect();
    rootStyle.removeProperty(FIXED_BAR_HEIGHT_VAR);
  };
}
