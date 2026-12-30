/**
 * Dialog `onOpenChange`에 넣는 닫기 처리. 처리 중(busy)에는 바깥 누르기·Esc·X로도 닫히지 않아,
 * 결과를 보기 전에 창이 사라지지 않는다.
 */
export function closeWhenIdle(busy: boolean, onClose: () => void) {
  return (open: boolean) => {
    if (!open && !busy) onClose();
  };
}
