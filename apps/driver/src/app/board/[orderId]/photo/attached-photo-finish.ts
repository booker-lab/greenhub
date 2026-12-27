/**
 * 사진은 연결됐는데 DELIVERED 전이만 빠진 주문의 마무리. 대기열 실행기가 상태 충돌이 확정됐을 때만 부른다
 * (예전 사진의 멱등 키를 잃어 새 사진이 "이미 연결됨"으로 거절된 경우).
 *
 * - 주문을 다시 읽어 아직 배송 중일 때만 PATCH status=DELIVERED를 한 번 보낸다. 자동으로 다시 보내지 않는다.
 * - 서버는 이번 배송의 사진이 연결된 DELIVERING 주문에서만 이 전이를 허용한다.
 * - 응답이 불확실하면 완료로 보지 않는다(false). 던지지 않는다.
 */

import { apiPathSegment } from '@greenhub/shared';
import { apiFetch, apiRead } from '@/lib/api';
import { readDriverOrderStatus } from './photo-upload-policy';

export async function finishAttachedPhotoDelivery(args: {
  orderId: string;
  storeId: string;
  token: string;
}): Promise<boolean> {
  const { orderId, storeId, token } = args;
  try {
    const read = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token);
    if (!read.ok || readDriverOrderStatus(await read.json(), orderId) !== 'DELIVERING')
      return false;
    const response = await apiFetch(
      `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/status`,
      token,
      { method: 'PATCH', body: JSON.stringify({ status: 'DELIVERED' }) },
    );
    if (!response.ok) return false;
    const ack = (await response.json()) as { orderId?: unknown; status?: unknown };
    return ack.orderId === orderId && ack.status === 'DELIVERED';
  } catch {
    return false;
  }
}
