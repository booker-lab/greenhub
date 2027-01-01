/**
 * 사진 업로드 대기열 실행기. 회차 직배송 완료 사진을 보내는 길은 여기 하나뿐이다. 앱이 열려 있는 동안
 * 기다리는 사진을 같은 키·같은 바이트로 보내고 다시 보낸다.
 * DOM·next-auth에 직접 기대지 않고 의존성을 받아(테스트는 가짜 fetch·메모리 저장소) 동작한다.
 *
 * - 보내는 요청은 사진 업로드 POST 하나(sendRoundDirectPhoto)다. 다른 키의 사진이 이미 연결돼 상태 충돌이
 *   확정됐을 때만 finishAttached로 완료를 한 번 마무리한다(서버는 연결된 사진이 없으면 거절한다).
 * - 실행마다 세션을 새로 받아(getSession) 그 사용자의 항목만 보낸다. 다른 사용자 항목은 지운다.
 * - 같은 주문은 한 번에 하나만 보낸다: 탭 사이 잠금(Web Locks, 있으면) + 탭 안 표시 + 저장소의
 *   보내는 중 표시(leaseUntil). 사진 화면의 "지금 올리기"도 같은 함수·같은 잠금을 쓴다.
 * - 401이면 세션을 한 번 다시 받아 같은 사용자의 새 토큰으로 한 번만 다시 보낸다. 그래도 안 되면
 *   같은 사용자의 유효한 세션이 생길 때까지 멈춘다.
 */

import {
  claimPendingPhotoLease,
  comparePhotoToHold,
  decidePendingPhotoOutcome,
  deferPendingPhoto,
  expirePendingPhoto,
  failPendingPhoto,
  isPendingPhotoDue,
  isPendingPhotoLeaseActive,
  isPendingPhotoStaleForOrderStatus,
  needsPendingPhotoOrderRead,
  nextPendingPhotoWakeAt,
  PENDING_PHOTO_BACKOFF_MS,
  PENDING_PHOTO_LEASE_MS,
  type PendingPhotoEntry,
  type PendingPhotoSendResult,
  partitionPendingPhotosByUser,
  pendingPhotoKey,
  pendingPhotoLockName,
  pendingPhotoManualReadyAt,
  recordPendingPhotoSend,
  releasePendingPhotoLease,
} from './pending-photo-policy';
import type { PendingPhotoStore } from './pending-photo-store';
import { type RoundDirectPhotoPost, sendRoundDirectPhoto } from './round-direct-send';

export interface PendingPhotoSession {
  userId: string;
  accessToken: string;
}

/**
 * 지금 서버에서 읽은 주문(기사 주문 조회). holdAt은 가장 최근 보류 표시이고 모르면 undefined다.
 * 사진을 지우거나 보낼지는 화면이 전에 읽어 둔 값이 아니라 이 결과로만 정한다.
 */
export type PendingPhotoOrderRead =
  | { kind: 'ok'; storeId: string; status: string | null; holdAt: string | null | undefined }
  // 주문이 보이지 않는다(404): 보낼 수 없다.
  | { kind: 'absent' }
  // 권한 없음(403).
  | { kind: 'authority' }
  // 로그인 확인 실패(401, 조회가 세션을 한 번 다시 받은 뒤에도).
  | { kind: 'unauthorized' }
  // 네트워크·시간 초과·5xx·형식 오류: 나중에 다시.
  | { kind: 'unknown' };

/** navigator.locks와 같은 모양(필요한 부분만). */
export interface PendingPhotoLockManager {
  request<T>(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: unknown) => Promise<T>,
  ): Promise<T>;
}

export interface PendingPhotoRunnerDeps {
  store: PendingPhotoStore;
  /** 실행마다 새로 받는 세션. 없거나 쓸 수 없으면 null. */
  getSession: () => Promise<PendingPhotoSession | null>;
  post: RoundDirectPhotoPost;
  readOrder: (orderId: string, token: string) => Promise<PendingPhotoOrderRead>;
  /**
   * 상태 충돌이 확정된 주문을 다시 읽어, 사진이 연결된 채 배송 중이면 완료를 한 번 마무리한다.
   * 완료했으면 true. 던지지 않는다.
   */
  finishAttached?: (args: { orderId: string; storeId: string; token: string }) => Promise<boolean>;
  now: () => number;
  random: () => number;
  isOnline: () => boolean;
  locks: PendingPhotoLockManager | null;
  /** 완료(같은 키 재전송 ACK)로 항목을 지운 뒤 한 번 부른다. */
  /** 이 사진으로 배송이 완료된 것을 봤다. 대기열에서 지우기 전에 부른다. */
  onUploaded?: (entry: PendingPhotoEntry) => void;
  onCompleted?: (entry: PendingPhotoEntry) => void;
  /** 멈춘 항목(failed)을 쓴 뒤 부른다. */
  onFailed?: (entry: PendingPhotoEntry) => void;
  /** 저장소 항목이 바뀐 뒤 부른다(화면 갱신). */
  onChanged?: () => void;
}

export type PendingPhotoRunResult =
  | 'done'
  | 'retry'
  | 'failed'
  | 'none'
  | 'no-session'
  | 'busy'
  | 'not-due'
  | 'offline'
  | 'paused'
  // 다시 읽은 주문이 보류·수거 대기라 대기 중인 사진을 멈췄다(failStalePhoto).
  | 'stale'
  // 다시 읽은 주문이 보류·수거 대기가 아니거나 확인하지 못해 사진을 남겼다(failStalePhoto).
  | 'kept';

export interface PendingPhotoRunner {
  /** 한 주문의 항목을 보낸다. manual이면 재시도 간격을 건너뛴다(불확실한 요청 뒤 30초는 지킨다). */
  runOrder(orderId: string, options?: { manual?: boolean }): Promise<PendingPhotoRunResult>;
  /**
   * 로그인한 사용자의 보낼 차례인 항목을 모두 보낸다. 다른 사용자 항목은 지운다.
   * 다음에 깨어날 시각(없으면 null)을 돌려준다.
   */
  runAll(options?: { manual?: boolean }): Promise<number | null>;
  /**
   * 화면의 주문(상세·목록)이 보류·수거 대기로 보일 때, 그 주문을 서버에서 다시 읽어 정말 그러면 대기 중인
   * 사진을 멈춘다(STALE_HOLD, 사진 바이트 삭제). 화면 값은 사진을 저장하기 전에 읽은 것일 수 있어 근거로
   * 쓰지 않는다. 배송 중이거나 확인하지 못하면 남긴다('kept').
   * 이 탭·다른 탭이 지금 보내는 중이면(탭 안 표시·탭 사이 잠금·보내는 중 표시) 건드리지 않고 'busy'다.
   */
  failStalePhoto(userId: string, orderId: string): Promise<PendingPhotoRunResult>;
}

function usableSession(session: PendingPhotoSession | null): session is PendingPhotoSession {
  return (
    session !== null &&
    typeof session.userId === 'string' &&
    session.userId.length > 0 &&
    typeof session.accessToken === 'string' &&
    session.accessToken.length > 0
  );
}

export function createPendingPhotoRunner(deps: PendingPhotoRunnerDeps): PendingPhotoRunner {
  // 탭 안 표시: 같은 주문을 이 탭에서 겹쳐 보내지 않는다(Web Locks가 없는 브라우저의 첫 방어선).
  const inFlight = new Set<string>();
  let runningAll: Promise<number | null> | null = null;
  let rerunAll = false;

  const changed = () => {
    try {
      deps.onChanged?.();
    } catch {
      // 화면 갱신 실패는 대기열 동작에 영향을 주지 않는다.
    }
  };

  async function attempt(
    session: PendingPhotoSession,
    orderId: string,
    manual: boolean,
    lockHeld: boolean,
  ): Promise<PendingPhotoRunResult> {
    const key = pendingPhotoKey(session.userId, orderId);
    const now = deps.now();
    const found = await deps.store.get(key);
    if (!found || found.userId !== session.userId) return 'none';
    // 이 실행은 지금 읽은 사진 하나만 다룬다. 그 사이 다른 사진으로 바뀌었으면 결과를 쓰지 않는다.
    const photo = found.idempotencyKey;
    const update = (mutate: (current: PendingPhotoEntry) => PendingPhotoEntry | null) =>
      deps.store.update(key, photo, mutate);

    const expired = await update((current) => expirePendingPhoto(current, now));
    if (expired) {
      changed();
      deps.onFailed?.(expired);
      return 'failed';
    }
    if (found.state === 'failed') return 'failed';

    if (isPendingPhotoLeaseActive(found, now) && !lockHeld) return 'busy';
    if (manual) {
      const readyAt = pendingPhotoManualReadyAt(found);
      if (readyAt > now) {
        // 지금은 보내지 않고 가장 이른 시각으로 당겨 둔다(자동 실행이 그때 보낸다).
        const moved = await update((current) =>
          current.state === 'waiting' && current.nextAttemptAt > readyAt
            ? { ...current, nextAttemptAt: readyAt }
            : null,
        );
        if (moved) changed();
        return 'not-due';
      }
    } else if (!isPendingPhotoDue(found, now)) {
      return 'not-due';
    }
    if (!deps.isOnline()) return 'offline';

    let entry = await update((current) =>
      claimPendingPhotoLease(current, deps.now(), { lockHeld }),
    );
    if (!entry || entry.bytes === null) return 'busy';
    changed();

    let settled = false;
    try {
      // 판매자 ID나 촬영 때 보류 표시를 모르는 항목(신호 없이 저장한 사진)은 지금 확인한다.
      let storeId = entry.storeId;
      let { expectedHoldAt } = entry;
      if (needsPendingPhotoOrderRead(entry)) {
        const read = await deps.readOrder(orderId, session.accessToken);
        const stop = async (failure: 'STALE_HOLD' | 'NOT_FOUND' | 'AUTHORITY') => {
          const failed = await update((current) => failPendingPhoto(current, failure));
          settled = true;
          changed();
          if (failed) deps.onFailed?.(failed);
          return 'failed' as const;
        };
        const wait = async (failure: 'SESSION' | 'ORDER_UNKNOWN') => {
          await update((current) => deferPendingPhoto(current, failure, deps.now(), deps.random()));
          settled = true;
          changed();
          return failure === 'SESSION' ? ('paused' as const) : ('retry' as const);
        };
        if (read.kind === 'unauthorized') return await wait('SESSION');
        if (read.kind === 'unknown') return await wait('ORDER_UNKNOWN');
        if (read.kind === 'ok') {
          const { holdAt } = read;
          const holdUnknown = entry.expectedHoldAt === undefined;
          const compared = holdUnknown ? comparePhotoToHold(entry, holdAt) : 'usable';
          // 보류 전에 찍은 사진이다. 다시 배송 중이어도 이 사진으로 완료하지 않고 다시 찍게 한다.
          if (compared === 'before-hold') return await stop('STALE_HOLD');
          if (compared === 'unknown') return await wait('ORDER_UNKNOWN');
          storeId = read.storeId;
          const resolved = storeId;
          if (holdUnknown) expectedHoldAt = holdAt;
          const resolvedEntry = await update((current) => ({
            ...current,
            storeId: resolved,
            ...(holdUnknown ? { expectedHoldAt: holdAt } : {}),
          }));
          // 확인한 값을 적지 못했으면(저장소 쓰기 실패·그 사이 지워짐) 이번에는 보내지 않는다.
          if (!resolvedEntry) return await wait('ORDER_UNKNOWN');
          entry = resolvedEntry;
        } else if (storeId === null || entry.attempts === 0) {
          return await stop(read.kind === 'absent' ? 'NOT_FOUND' : 'AUTHORITY');
        }
        // 보낸 적이 있는 사진은 이미 완료돼 주문이 안 보일 수 있다(기사 조회는 완료 주문을 숨긴다).
        // 같은 키로 다시 보내면 서버가 완료 ACK나 거절로 답한다. 보류 이력을 확인하지 못했으므로 "보류 없음"을 실어,
        // 완료되지 않았는데 보류가 있었던 주문이면 서버가 거절하게 한다.
        expectedHoldAt ??= null;
      }

      const bytes = entry.bytes;
      const idempotencyKey = entry.idempotencyKey;
      if (bytes === null) return 'busy';
      // 저장한 바이트 그대로 보낸다(다시 인코딩하지 않는다).
      const send = (token: string) =>
        sendRoundDirectPhoto({
          post: deps.post,
          token,
          storeId: storeId as string,
          orderId,
          idempotencyKey,
          photo: new Blob([bytes], { type: 'image/jpeg' }),
          // 촬영 때 본(또는 위에서 확인한) 보류 표시.
          expectedHoldAt,
        });

      // 보내기 전에 이번 전송을 저장소에 먼저 기록한다(보내는 도중 탭이 닫혀도 30초 간격·409 확인 판단이 남는다).
      // 판단(decidePendingPhotoOutcome)에는 세기 전 항목을 준다.
      const beforeSend = entry;
      const recorded = await update((current) => recordPendingPhotoSend(current, deps.now()));
      // 그 사이 지워졌거나(로그아웃) 멈췄으면(보류로 멈춤) 보내지 않는다.
      if (!recorded) {
        settled = true;
        changed();
        return 'none';
      }
      let token = session.accessToken;
      let result: PendingPhotoSendResult = await send(token);
      let counted: PendingPhotoEntry = beforeSend;
      if (result.kind === 'failure' && result.status === 401) {
        // 세션을 한 번 다시 받아 같은 사용자의 새 토큰이면 한 번만 다시 보낸다.
        const refreshed = await deps.getSession().catch(() => null);
        if (
          usableSession(refreshed) &&
          refreshed.userId === session.userId &&
          refreshed.accessToken !== session.accessToken
        ) {
          // 첫 401 전송도 보낸 횟수로 센다.
          counted = { ...beforeSend, attempts: beforeSend.attempts + 1, lastAttemptAt: deps.now() };
          const renewed = deps.now() + PENDING_PHOTO_LEASE_MS;
          const resent = await update((current) => {
            const again = recordPendingPhotoSend(current, deps.now());
            return again ? { ...again, leaseUntil: renewed } : null;
          });
          if (resent) {
            token = refreshed.accessToken;
            result = await send(token);
          }
        }
      }

      const outcome = decidePendingPhotoOutcome({
        entry: counted,
        result,
        now: deps.now(),
        random: deps.random(),
      });
      // 다른 키의 사진이 이미 연결된 채 완료만 빠진 주문은 여기서 마무리한다(예전 사진의 키를 잃은 경우).
      const finished =
        outcome.action === 'fail' &&
        outcome.entry.lastFailure === 'STATE_CONFLICT' &&
        (await deps.finishAttached?.({ orderId, storeId: storeId as string, token })) === true;
      settled = true;
      if (outcome.action === 'done' || finished) {
        deps.onUploaded?.(counted);
        await deps.store.delete(key, photo);
        changed();
        deps.onCompleted?.(counted);
        return 'done';
      }
      // 그 사이 로그아웃 등으로 항목이 지워졌으면 되살리지 않는다(update는 있을 때만 쓴다).
      const written = await update(() => outcome.entry);
      changed();
      if (outcome.action === 'fail') {
        if (written) deps.onFailed?.(written);
        return 'failed';
      }
      return outcome.entry.lastFailure === 'SESSION' ? 'paused' : 'retry';
    } finally {
      if (!settled) {
        await update((current) =>
          current.state === 'sending' ? releasePendingPhotoLease(current) : null,
        );
        changed();
      }
    }
  }

  async function runOrderWith(
    session: PendingPhotoSession,
    orderId: string,
    manual: boolean,
  ): Promise<PendingPhotoRunResult> {
    if (inFlight.has(orderId)) return 'busy';
    inFlight.add(orderId);
    try {
      if (deps.locks) {
        return await deps.locks.request(
          pendingPhotoLockName(orderId),
          { ifAvailable: true },
          async (lock) => (lock ? attempt(session, orderId, manual, true) : 'busy'),
        );
      }
      return await attempt(session, orderId, manual, false);
    } catch {
      return 'retry';
    } finally {
      inFlight.delete(orderId);
    }
  }

  async function currentSession(): Promise<PendingPhotoSession | null> {
    const session = await deps.getSession().catch(() => null);
    return usableSession(session) ? session : null;
  }

  /** 만료된 기다림 항목을 사용자와 무관하게 멈추고 사진 바이트를 지운다. 보내는 중인 항목은 둔다. */
  async function expireAllPendingPhotos(entries: readonly PendingPhotoEntry[]): Promise<void> {
    const now = deps.now();
    for (const entry of entries) {
      if (!expirePendingPhoto(entry, now)) continue;
      const failed = await deps.store.update(
        pendingPhotoKey(entry.userId, entry.orderId),
        entry.idempotencyKey,
        (current) => expirePendingPhoto(current, now),
      );
      if (failed) {
        changed();
        deps.onFailed?.(failed);
      }
    }
  }

  async function failStaleWithLock(
    userId: string,
    orderId: string,
    photo: string,
    lockHeld: boolean,
  ): Promise<PendingPhotoRunResult> {
    const key = pendingPhotoKey(userId, orderId);
    let busy = false;
    const failed = await deps.store.update(key, photo, (current) => {
      if (current.state === 'failed') return null;
      // 다른 탭이 보내는 중이면(잠금이 없을 때의 보내는 중 표시) 건드리지 않는다.
      if (isPendingPhotoLeaseActive(current, deps.now()) && !lockHeld) {
        busy = true;
        return null;
      }
      return failPendingPhoto(current, 'STALE_HOLD');
    });
    if (busy) return 'busy';
    if (!failed) return 'none';
    changed();
    deps.onFailed?.(failed);
    return 'stale';
  }

  const retrySoon = () => deps.now() + PENDING_PHOTO_BACKOFF_MS[0];

  async function runAllOnce(manual: boolean): Promise<number | null> {
    // 대기열이 비어 있으면(대부분의 경우) 세션도 묻지 않고 끝낸다.
    const { entries, unread } = await deps.store.list();
    // 읽지 못했으면 비었다고 보지 않고 잠시 뒤 다시 읽는다.
    if (entries.length === 0) return unread ? retrySoon() : null;
    // 12시간 만료와 사진 바이트 삭제는 세션과 무관하게 먼저 한다(로그아웃 상태로 앱을 열어도
    // 손님 문 앞 사진이 기기에 남지 않게). 멈춘 항목은 지금처럼 메타데이터만 남는다.
    await expireAllPendingPhotos(entries);
    const session = await currentSession();
    // 세션이 없으면(만료 포함) 만료 정리 말고는 아무것도 지우거나 보내지 않는다. 항목은 사용자 ID에 묶여 남는다.
    // 약한 신호로 세션 확인만 실패했을 수 있으므로 기다리는 사진이 있으면 잠시 뒤 다시 본다.
    if (!session) {
      const listing = await deps.store.list();
      const waiting = listing.entries.some((entry) => entry.state !== 'failed');
      return waiting || listing.unread ? retrySoon() : null;
    }
    // 연결이 없으면 보내지 않는다. 연결 복구('online')가 다시 깨운다.
    const online = deps.isOnline();
    const { mine, others } = partitionPendingPhotosByUser(entries, session.userId);
    if (others.length > 0) {
      // 다른 사용자가 로그인했다: 이전 사용자의 사진은 보내지 않고 지운다.
      for (const entry of others)
        await deps.store.delete(pendingPhotoKey(entry.userId, entry.orderId), entry.idempotencyKey);
      changed();
    }
    for (const entry of mine) {
      if (entry.state === 'failed') continue;
      // 연결이 없으면 보내지 않는다(만료는 위에서 정리했다).
      if (!online) continue;
      const now = deps.now();
      if (!manual && !isPendingPhotoDue(entry, now) && !expirePendingPhoto(entry, now)) continue;
      await runOrderWith(session, entry.orderId, manual);
    }
    if (!online) return null;
    const remaining = await deps.store.list();
    const next = nextPendingPhotoWakeAt(
      partitionPendingPhotosByUser(remaining.entries, session.userId).mine,
    );
    return remaining.unread ? Math.min(next ?? Number.POSITIVE_INFINITY, retrySoon()) : next;
  }

  return {
    async failStalePhoto(userId, orderId) {
      // 보내는 중인 이 탭의 실행·다른 탭의 잠금과 겹치지 않는다(보내는 중에는 멈추지 않는다).
      if (inFlight.has(orderId)) return 'busy';
      // 사진을 먼저 확인하고 그 뒤에 주문을 읽는다. 그래서 읽은 상태는 늘 이 사진을 저장한 뒤의 것이다.
      const found = await deps.store.get(pendingPhotoKey(userId, orderId));
      if (!found || found.state === 'failed') return 'none';
      if (!deps.isOnline()) return 'kept';
      const session = await currentSession();
      if (session?.userId !== userId) return 'kept';
      const read = await deps
        .readOrder(orderId, session.accessToken)
        .catch((): PendingPhotoOrderRead => ({ kind: 'unknown' }));
      if (read.kind !== 'ok' || !isPendingPhotoStaleForOrderStatus(read.status)) return 'kept';
      const photo = found.idempotencyKey;
      if (inFlight.has(orderId)) return 'busy';
      inFlight.add(orderId);
      try {
        if (deps.locks) {
          return await deps.locks.request(
            pendingPhotoLockName(orderId),
            { ifAvailable: true },
            async (lock) => (lock ? failStaleWithLock(userId, orderId, photo, true) : 'busy'),
          );
        }
        return await failStaleWithLock(userId, orderId, photo, false);
      } catch {
        return 'busy';
      } finally {
        inFlight.delete(orderId);
      }
    },
    async runOrder(orderId, options = {}) {
      const session = await currentSession();
      if (!session) return 'no-session';
      return runOrderWith(session, orderId, options.manual === true);
    },
    runAll(options = {}) {
      // 실행이 겹치면 지금 실행이 끝난 뒤 한 번 더 돈다(그 사이 들어온 항목을 놓치지 않게).
      if (runningAll) {
        rerunAll = true;
        return runningAll;
      }
      const run = (async () => {
        let next: number | null = null;
        do {
          rerunAll = false;
          next = await runAllOnce(options.manual === true).catch(() => null);
        } while (rerunAll);
        return next;
      })();
      runningAll = run.finally(() => {
        runningAll = null;
      });
      return runningAll;
    },
  };
}
