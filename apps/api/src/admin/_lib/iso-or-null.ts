import { timestampMillis } from '../../sale-rounds/sale-round-state.contract';

/** Firestore Timestamp·Date·날짜 문자열을 ISO 문자열로 맞춘다. 읽을 수 없는 값은 null이다. */
export function isoOrNull(value: unknown): string | null {
  const millis = timestampMillis(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : null;
}
