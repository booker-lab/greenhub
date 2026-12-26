/**
 * 목록에서 받아 둔 정보로 주문 상세를 먼저 그리기 위한 값 (DOM·네트워크 없음, vitest로 검증).
 *
 * 신호가 없는 문 앞에서 주문을 눌러도 동·호수·상품을 보고 사진을 찍을 수 있게 한다. 목록에는 전화번호·요청사항·
 * 보류 표시가 없으므로 상세는 이 값을 "최신이 아닌 정보"로 다루고(상태 변경 불가), 조회가 끝나면 바꾼다.
 * 휴대폰에 저장하지 않고 목록 화면의 메모리에 있는 값만 쓴다.
 *
 * 내가 배송 중인 회차 직배송 주문만 만든다. 다른 주문은 신호 없이 할 일이 없어 상세가 조회 실패를 안내한다.
 */
export interface ListPreviewSource {
  status?: unknown;
  deliveryMethod?: unknown;
  assignedToMe?: unknown;
  /** 회차 주문에만 있다(목록 API). */
  deliveryDate?: unknown;
  storeId?: unknown;
}

export function toListPreviewOrder<T extends ListPreviewSource>(
  row: T | null | undefined,
): (T & { listPreview: true }) | null {
  if (
    row?.status !== 'DELIVERING' ||
    row.deliveryMethod !== 'direct' ||
    row.assignedToMe !== true ||
    typeof row.deliveryDate !== 'string' ||
    typeof row.storeId !== 'string'
  ) {
    return null;
  }
  return { ...row, listPreview: true };
}
