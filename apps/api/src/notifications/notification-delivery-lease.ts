// 고객 알림 발송 기록(notificationDeliveries)의 처리 소유 기한.
export const NOTIFICATION_DELIVERY_PROCESSING_LEASE_TTL_MS = 5 * 60 * 1000;

export function notificationTimestampMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof (value as { toMillis?: () => number })?.toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof (value as { toDate?: () => Date })?.toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().getTime();
  }
  if (typeof value === 'string') return new Date(value).getTime();
  return Number.NaN;
}

export function notificationDeliveryLeaseExpiryMillis(
  data: Record<string, unknown> | null | undefined,
): number {
  if (!data) return Number.NaN;
  const explicit = notificationTimestampMillis(data['leaseExpiresAt']);
  if (Number.isFinite(explicit)) return explicit;
  const updatedAt = notificationTimestampMillis(data['updatedAt']);
  if (Number.isFinite(updatedAt)) {
    return updatedAt + NOTIFICATION_DELIVERY_PROCESSING_LEASE_TTL_MS;
  }
  return Number.NaN;
}
