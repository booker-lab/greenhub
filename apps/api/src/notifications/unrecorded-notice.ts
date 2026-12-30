import { createHash } from 'node:crypto';
import type { FirestoreService } from '../firestore/firestore.service';

/**
 * 이 멱등 키의 발송 기록이 아예 없을 때만 보내는 알림 작업. 저장한 뒤 답을 잃어 한 번도 맡기지 못한 안내를 같은
 * 요청이 다시 와서 이어 줄 때 쓴다. 기록이 있으면 상태와 상관없이(실패, 보내다 멈춤, 문자로 다시 보냄) 손대지
 * 않는다. 그 뒤는 감시 작업과 "운영 확인"이 맡는다.
 *
 * 처음 한 번만 확인하므로, 이 작업이 보내다 난 일시 오류의 재시도(OrderNoticeDispatcher)는 막지 않는다.
 */
export function sendIfUnrecorded(
  firestore: FirestoreService,
  idempotencyKey: string,
  send: () => Promise<void>,
): () => Promise<void> {
  // NotificationsService가 쓰는 발송 기록 문서와 같다.
  const deliveryId = createHash('sha256').update(idempotencyKey).digest('hex');
  let recorded: boolean | null = null;
  return async () => {
    recorded ??= (await firestore.doc(`notificationDeliveries/${deliveryId}`).get()).exists;
    if (!recorded) await send();
  };
}
