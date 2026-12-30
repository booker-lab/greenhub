/**
 * 신호가 없을 때의 화면이 서버에서 새로 받기를 권하는 글과 버튼. 누르면 보던 것이 열린다: 배송표를 보고 있었으면 새로 받은
 * 배송표, 받아 둔 것이 없으면 배송 목록.
 */
export function reloadNotice(input: {
  hasSheet: boolean;
  /** 방금 서버의 답을 받았는가. */
  connected: boolean;
  /** 휴대폰에 신호가 없는가. 신호가 있는데 받지 못했으면 서버가 답하지 않은 것이다. */
  offline: boolean;
}): { message: string; button: string } {
  const { hasSheet, connected, offline } = input;
  if (hasSheet) {
    return {
      message: connected
        ? '다시 연결됐어요. 배송표를 새로 받을 수 있어요.'
        : offline
          ? '신호가 잡히면 배송표를 다시 받아 주세요.'
          : '배송표를 새로 받지 못했어요. 잠시 뒤 다시 받아 주세요.',
      button: '다시 받기',
    };
  }
  return {
    message: connected
      ? '배송 목록을 다시 열어 볼 수 있어요.'
      : offline
        ? '신호가 없어 배송 목록을 열지 못했어요. 신호가 잡히면 다시 열어 주세요.'
        : '배송 목록을 열지 못했어요. 잠시 뒤 다시 열어 주세요.',
    button: '배송 목록 열기',
  };
}
