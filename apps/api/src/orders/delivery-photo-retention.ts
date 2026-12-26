import { DELIVERY_PHOTO_RETENTION_DAYS } from '../retention/retention.service';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 배송을 끝낸 지 도착 사진 보관 기간이 지났는지. 보관 기록이 없는 거점 배송 사진은 지우지 않으므로 세지 않는다. */
export function isDeliveryPhotoRetentionEnded(order: Record<string, any>, nowMs: number): boolean {
  if (!Array.isArray(order['deliveryPhotoIds']) || order['deliveryPhotoIds'].length === 0) {
    return false;
  }
  const deliveredAt = timestampMillis(order['deliveredAt']);
  return (
    Number.isFinite(deliveredAt) && nowMs - deliveredAt >= DELIVERY_PHOTO_RETENTION_DAYS * DAY_MS
  );
}
