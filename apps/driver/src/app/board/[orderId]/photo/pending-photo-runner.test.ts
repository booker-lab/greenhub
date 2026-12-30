import { describe, expect, it } from 'vitest';
import { ApiTimeoutError } from '../../../../lib/api-timeout';
import {
  createPendingPhotoEntry,
  PENDING_PHOTO_LEASE_MS,
  PENDING_PHOTO_MAX_AGE_MS,
  type PendingPhotoEntry,
  pendingPhotoKey,
} from './pending-photo-policy';
import {
  createPendingPhotoRunner,
  type PendingPhotoLockManager,
  type PendingPhotoRunnerDeps,
  type PendingPhotoSession,
  type PendingPhotoOrderRead,
} from './pending-photo-runner';
import {
  createFallbackPendingPhotoStore,
  createIndexedDbPendingPhotoStore,
  createMemoryPendingPhotoStore,
} from './pending-photo-store';
import { sendRoundDirectPhoto } from './round-direct-send';

const NOW = Date.UTC(2026, 10, 13, 9, 0, 0);
const KEY = '0f8c2a4e-6d1b-4c3a-9e2f-7a5b8c9d0e1f';
const OTHER_KEY = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

function photoBytes(seed = 7, size = 64): ArrayBuffer {
  const view = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) view[index] = (seed + index) % 256;
  return view.buffer;
}

function makeEntry(overrides: Partial<PendingPhotoEntry> = {}): PendingPhotoEntry {
  return {
    v: 1,
    userId: 'driver-1',
    orderId: 'order-1',
    storeId: 'store-1',
    idempotencyKey: KEY,
    bytes: photoBytes(),
    createdAt: NOW - 60_000,
    attempts: 1,
    lastAttemptAt: NOW - 60_000,
    lastFailure: 'NETWORK',
    state: 'waiting',
    nextAttemptAt: NOW - 1,
    leaseUntil: 0,
    expectedHoldAt: null,
    ...overrides,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ack = (orderId = 'order-1') =>
  json(200, { orderId, photoId: 'a'.repeat(32), status: 'DELIVERED' });

type SentRequest = {
  path: string;
  token: string;
  method: string;
  idempotencyKey: string | null;
  /** 보내지 않았으면 null. */
  expectedHoldAt: string | null;
  photo: Uint8Array;
  photoType: string;
};

function makeHarness(
  options: {
    entries?: PendingPhotoEntry[];
    responses?: Array<Response | Error | (() => Promise<Response>)>;
    sessions?: Array<PendingPhotoSession | null>;
    orderRead?: PendingPhotoOrderRead;
    finishAttached?: PendingPhotoRunnerDeps['finishAttached'];
    locks?: PendingPhotoLockManager | null;
    online?: boolean;
    now?: number;
  } = {},
) {
  const store = createMemoryPendingPhotoStore();
  for (const entry of options.entries ?? []) {
    store.raw.set(pendingPhotoKey(entry.userId, entry.orderId), entry);
  }
  const responses = [...(options.responses ?? [])];
  const sessions = [...(options.sessions ?? [{ userId: 'driver-1', accessToken: 'token-1' }])];
  const lastSession = sessions[sessions.length - 1] ?? null;
  const sent: SentRequest[] = [];
  const pending: Array<Promise<void>> = [];
  const completed: PendingPhotoEntry[] = [];
  /** 올라간 것을 알린 때 대기열에 그 사진이 아직 있었는가. */
  const uploaded: boolean[] = [];
  const failed: PendingPhotoEntry[] = [];
  const orderReads: string[] = [];
  let now = options.now ?? NOW;
  let sessionCalls = 0;

  const post: PendingPhotoRunnerDeps['post'] = async (path, token, init) => {
    const form = init.body;
    const photo = form.get('photo');
    const record: SentRequest = {
      path,
      token,
      method: init.method,
      idempotencyKey: form.get('idempotencyKey') as string | null,
      expectedHoldAt: form.get('expectedHoldAt') as string | null,
      photo: new Uint8Array(0),
      photoType: photo instanceof Blob ? photo.type : '',
    };
    sent.push(record);
    if (photo instanceof Blob) {
      const read = photo.arrayBuffer().then((buffer) => {
        record.photo = new Uint8Array(buffer);
      });
      pending.push(read);
      await read;
    }
    const next = responses.shift();
    if (next === undefined) throw new Error('예상보다 많은 요청');
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next();
    return next;
  };

  const deps: PendingPhotoRunnerDeps = {
    store,
    getSession: async () => {
      sessionCalls += 1;
      return sessions.length > 0 ? (sessions.shift() ?? null) : lastSession;
    },
    post,
    readOrder: async (orderId) => {
      orderReads.push(orderId);
      return (
        options.orderRead ?? { kind: 'ok', storeId: 'store-1', status: 'DELIVERING', holdAt: null }
      );
    },
    finishAttached: options.finishAttached,
    now: () => now,
    random: () => 0,
    isOnline: () => options.online ?? true,
    locks: options.locks ?? null,
    onUploaded: (entry) =>
      uploaded.push(store.raw.has(pendingPhotoKey(entry.userId, entry.orderId))),
    onCompleted: (entry) => completed.push(entry),
    onFailed: (entry) => failed.push(entry),
  };
  const runner = createPendingPhotoRunner(deps);
  return {
    runner,
    deps,
    store,
    sent,
    completed,
    uploaded,
    failed,
    orderReads,
    get sessionCalls() {
      return sessionCalls;
    },
    advance(ms: number) {
      now += ms;
    },
    get now() {
      return now;
    },
    settled: () => Promise.all(pending),
  };
}

const ORIGINAL = new Uint8Array(photoBytes());

describe('사진 업로드 대기열 실행기', () => {
  it('같은 키·같은 바이트로 사진 업로드 POST만 보내고 ACK면 항목을 지운다', async () => {
    const harness = makeHarness({ entries: [makeEntry()], responses: [ack()] });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');

    expect(harness.sent).toHaveLength(1);
    const [request] = harness.sent;
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/stores/store-1/orders/order-1/delivery-photos');
    expect(request.token).toBe('token-1');
    expect(request.idempotencyKey).toBe(KEY);
    expect(request.photoType).toBe('image/jpeg');
    expect(request.photo).toEqual(ORIGINAL);
    expect(harness.store.raw.size).toBe(0);
    expect(harness.completed.map((entry) => entry.orderId)).toEqual(['order-1']);
    expect(harness.uploaded).toEqual([true]);
  });

  it('불확실이 이어져도 키·바이트를 다시 만들지 않고, 간격이 지나야 다시 보낸다', async () => {
    const harness = makeHarness({
      entries: [makeEntry()],
      responses: [new ApiTimeoutError(90_000), json(503, {}), ack()],
    });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('retry');
    const afterTimeout = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(afterTimeout.lastFailure).toBe('NETWORK');
    expect(afterTimeout.attempts).toBe(2);
    expect(afterTimeout.state).toBe('waiting');
    // 시간 초과 뒤 첫 재시도는 30초보다 이르지 않다.
    expect(afterTimeout.nextAttemptAt - harness.now).toBeGreaterThanOrEqual(30_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('not-due');
    expect(harness.sent).toHaveLength(1);

    harness.advance(afterTimeout.nextAttemptAt - harness.now);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('retry');
    const afterServer = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(afterServer.lastFailure).toBe('SERVER');
    expect(afterServer.nextAttemptAt - harness.now).toBe(120_000);

    harness.advance(120_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    await harness.settled();
    expect(harness.sent).toHaveLength(3);
    for (const request of harness.sent) {
      expect(request.idempotencyKey).toBe(KEY);
      expect(request.photo).toEqual(ORIGINAL);
      expect(request.method).toBe('POST');
      expect(request.path.endsWith('/delivery-photos')).toBe(true);
    }
    expect(harness.completed).toHaveLength(1);
  });

  it('로그인한 사용자 항목만 보내고 다른 사용자 항목은 지운다', async () => {
    const harness = makeHarness({
      entries: [
        makeEntry({ userId: 'driver-1', orderId: 'order-1' }),
        makeEntry({ userId: 'driver-2', orderId: 'order-2' }),
      ],
      responses: [ack('order-1')],
    });

    await harness.runner.runAll();

    expect(harness.sent.map((request) => request.path)).toEqual([
      '/stores/store-1/orders/order-1/delivery-photos',
    ]);
    expect(harness.store.raw.size).toBe(0);
    // 다른 사용자 주문은 그 사용자 키로도 보내지 않는다.
    await expect(harness.runner.runOrder('order-2')).resolves.toBe('none');
  });

  it('세션이 없으면(만료) 아무것도 보내거나 지우지 않는다', async () => {
    const harness = makeHarness({
      entries: [makeEntry(), makeEntry({ userId: 'driver-2', orderId: 'order-2' })],
      sessions: [null],
    });

    // 약한 신호로 세션 확인만 실패했을 수 있어 기다리는 사진이 있으면 30초 뒤 다시 본다.
    await expect(harness.runner.runAll()).resolves.toBe(NOW + 30_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('no-session');
    expect(harness.sent).toHaveLength(0);
    expect(harness.store.raw.size).toBe(2);
  });

  it('401이면 세션을 한 번 다시 받아 같은 사용자의 새 토큰으로 한 번만 다시 보낸다', async () => {
    const harness = makeHarness({
      entries: [makeEntry()],
      sessions: [
        { userId: 'driver-1', accessToken: 'token-old' },
        { userId: 'driver-1', accessToken: 'token-new' },
      ],
      responses: [json(401, {}), ack()],
    });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(harness.sent.map((request) => request.token)).toEqual(['token-old', 'token-new']);
    expect(harness.sent.map((request) => request.idempotencyKey)).toEqual([KEY, KEY]);
    expect(harness.sessionCalls).toBe(2);
  });

  it('다시 받아도 401이면 멈추고(SESSION) 그 이상 보내지 않는다', async () => {
    const harness = makeHarness({
      entries: [makeEntry()],
      sessions: [
        { userId: 'driver-1', accessToken: 'token-old' },
        { userId: 'driver-1', accessToken: 'token-new' },
      ],
      responses: [json(401, {}), json(401, {})],
    });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('paused');
    expect(harness.sent).toHaveLength(2);
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.lastFailure).toBe('SESSION');
    expect(entry.state).toBe('waiting');
    expect(entry.attempts).toBe(3);
    expect(entry.bytes).not.toBeNull();
  });

  it('다시 받은 세션이 같은 토큰이거나 다른 사용자면 다시 보내지 않고 멈춘다', async () => {
    for (const refreshed of [
      { userId: 'driver-1', accessToken: 'token-1' },
      { userId: 'driver-2', accessToken: 'token-2' },
      null,
    ]) {
      const harness = makeHarness({
        entries: [makeEntry()],
        sessions: [{ userId: 'driver-1', accessToken: 'token-1' }, refreshed],
        responses: [json(401, {})],
      });
      await expect(harness.runner.runOrder('order-1')).resolves.toBe('paused');
      expect(harness.sent).toHaveLength(1);
    }
  });

  it('탭 사이 잠금을 다른 쪽이 쥐고 있으면 보내지 않는다', async () => {
    const requested: string[] = [];
    const locks: PendingPhotoLockManager = {
      request: async (name, _options, callback) => {
        requested.push(name);
        return callback(null);
      },
    };
    const harness = makeHarness({ entries: [makeEntry()], locks });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('busy');
    expect(requested).toEqual(['pending-photo:order-1']);
    expect(harness.sent).toHaveLength(0);
  });

  it('잠금을 쥐면 닫힌 탭이 남긴 보내는 중 표시를 이어받는다', async () => {
    const locks: PendingPhotoLockManager = {
      request: async (_name, _options, callback) => callback({ name: 'held' }),
    };
    const harness = makeHarness({
      entries: [makeEntry({ state: 'sending', leaseUntil: NOW + 60_000 })],
      locks,
      responses: [ack()],
    });

    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('done');
    expect(harness.sent).toHaveLength(1);
  });

  it('잠금이 없는 브라우저: 같은 탭의 겹친 실행과 다른 탭의 보내는 중 표시를 막는다', async () => {
    let release!: (response: Response) => void;
    const harness = makeHarness({
      entries: [makeEntry()],
      responses: [() => new Promise<Response>((resolve) => (release = resolve))],
    });

    const first = harness.runner.runOrder('order-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('busy');
    const during = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(during.state).toBe('sending');
    expect(during.leaseUntil).toBe(NOW + PENDING_PHOTO_LEASE_MS);

    // 다른 탭(다른 실행기)은 살아 있는 표시를 보고 보내지 않는다.
    const otherTab = createPendingPhotoRunner({
      store: harness.store,
      getSession: async () => ({ userId: 'driver-1', accessToken: 'token-1' }),
      post: async () => {
        throw new Error('보내면 안 된다');
      },
      readOrder: async () => ({ kind: 'unknown' }),
      now: () => NOW,
      random: () => 0,
      isOnline: () => true,
      locks: null,
    });
    await expect(otherTab.runOrder('order-1', { manual: true })).resolves.toBe('busy');

    release(ack());
    await expect(first).resolves.toBe('done');
    expect(harness.sent).toHaveLength(1);
  });

  it('불확실한 요청 뒤 409는 30초 뒤 한 번 확인 재전송하고, ACK면 완료로 수렴한다', async () => {
    const conflict = json(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' });
    const harness = makeHarness({ entries: [makeEntry()], responses: [conflict, ack()] });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('retry');
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.lastFailure).toBe('CONFLICT_UNCONFIRMED');
    expect(entry.nextAttemptAt - harness.now).toBeGreaterThanOrEqual(30_000);
    // 확인 재전송은 "지금 올리기"로도 당기지 않는다.
    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('not-due');
    expect(harness.sent).toHaveLength(1);

    harness.advance(entry.nextAttemptAt - harness.now);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(harness.sent).toHaveLength(2);
  });

  it('확인 재전송도 409면 멈추고 바이트를 지운다', async () => {
    const conflict = () => json(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' });
    const harness = makeHarness({ entries: [makeEntry()], responses: [conflict(), conflict()] });

    await harness.runner.runOrder('order-1');
    harness.advance(60_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('failed');
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.state).toBe('failed');
    expect(entry.lastFailure).toBe('STATE_CONFLICT');
    expect(entry.bytes).toBeNull();
    expect(harness.failed).toHaveLength(1);
    // 멈춘 항목은 다시 보내지 않는다.
    harness.advance(600_000);
    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('failed');
    expect(harness.sent).toHaveLength(2);
  });

  it('403 권한·404·413은 멈추고 바이트를 지운다', async () => {
    for (const [response, failure] of [
      [json(403, { code: 'DRIVER_ORDER_AUTHORITY_DENIED' }), 'AUTHORITY'],
      [json(404, { code: 'DRIVER_ORDER_NOT_FOUND' }), 'NOT_FOUND'],
      [json(413, {}), 'TOO_LARGE'],
      [json(400, {}), 'REJECTED'],
    ] as const) {
      const harness = makeHarness({ entries: [makeEntry()], responses: [response] });
      await expect(harness.runner.runOrder('order-1')).resolves.toBe('failed');
      const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
      expect(entry.lastFailure).toBe(failure);
      expect(entry.bytes).toBeNull();
    }
  });

  it('12시간이 지난 항목은 보내지 않고 멈춘다', async () => {
    const harness = makeHarness({
      entries: [makeEntry({ createdAt: NOW - PENDING_PHOTO_MAX_AGE_MS })],
    });

    await harness.runner.runAll();
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.state).toBe('failed');
    expect(entry.lastFailure).toBe('EXPIRED');
    expect(entry.bytes).toBeNull();
    expect(harness.sent).toHaveLength(0);
  });

  it('판매자 ID를 모르던 항목은 실행 때 확인하고, 주문이 안 보이면 멈추고, 확인 실패면 다시 기다린다', async () => {
    const preSend = makeEntry({
      storeId: null,
      attempts: 0,
      lastAttemptAt: 0,
      lastFailure: 'OFFLINE',
    });

    const ok = makeHarness({
      entries: [preSend],
      orderRead: { kind: 'ok', storeId: 'store-9', status: 'DELIVERING', holdAt: null },
      responses: [ack()],
    });
    await expect(ok.runner.runOrder('order-1')).resolves.toBe('done');
    expect(ok.sent[0].path).toBe('/stores/store-9/orders/order-1/delivery-photos');

    const absent = makeHarness({ entries: [preSend], orderRead: { kind: 'absent' } });
    await expect(absent.runner.runOrder('order-1')).resolves.toBe('failed');
    expect((absent.store.raw.get('driver-1:order-1') as PendingPhotoEntry).lastFailure).toBe(
      'NOT_FOUND',
    );
    expect(absent.sent).toHaveLength(0);

    const unknown = makeHarness({ entries: [preSend], orderRead: { kind: 'unknown' } });
    await expect(unknown.runner.runOrder('order-1')).resolves.toBe('retry');
    const waiting = unknown.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(waiting.lastFailure).toBe('ORDER_UNKNOWN');
    expect(waiting.state).toBe('waiting');
    expect(waiting.attempts).toBe(0);
    expect(unknown.sent).toHaveLength(0);
  });

  it('연결이 없으면 보내지 않는다', async () => {
    const harness = makeHarness({ entries: [makeEntry()], online: false });
    await expect(harness.runner.runAll()).resolves.toBeNull();
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('offline');
    expect(harness.sent).toHaveLength(0);
    expect((harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry).state).toBe('waiting');
  });

  it('보내는 동안 로그아웃으로 지워진 항목은 실패 결과로 되살리지 않는다', async () => {
    let release!: (response: Response) => void;
    const harness = makeHarness({
      entries: [makeEntry()],
      responses: [() => new Promise<Response>((resolve) => (release = resolve))],
    });

    const run = harness.runner.runOrder('order-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.store.clear();
    release(json(503, {}));
    await run;
    expect(harness.store.raw.size).toBe(0);
  });

  it('"지금 올리기"는 간격을 건너뛰지만 불확실한 요청 뒤 30초는 지킨다', async () => {
    const harness = makeHarness({
      entries: [makeEntry({ lastAttemptAt: NOW - 10_000, nextAttemptAt: NOW + 200_000 })],
      responses: [ack()],
    });

    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('not-due');
    expect(harness.sent).toHaveLength(0);
    // 가장 이른 시각으로 당겨 둔다.
    expect((harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry).nextAttemptAt).toBe(
      NOW + 20_000,
    );
    harness.advance(20_000);
    await expect(harness.runner.runOrder('order-1', { manual: true })).resolves.toBe('done');
  });

  it('대기열이 비어 있으면 세션도 묻지 않는다(앱 열기·화면 복귀마다 세션 조회를 늘리지 않는다)', async () => {
    const harness = makeHarness();
    await expect(harness.runner.runAll()).resolves.toBeNull();
    expect(harness.sessionCalls).toBe(0);
    expect(harness.sent).toHaveLength(0);
  });

  it('runAll은 다음에 깨어날 시각을 돌려준다', async () => {
    const harness = makeHarness({
      entries: [makeEntry({ nextAttemptAt: NOW + 45_000 })],
    });
    await expect(harness.runner.runAll()).resolves.toBe(NOW + 45_000);
    expect(harness.sent).toHaveLength(0);
  });
});

describe('촬영 뒤 새 보류(Y3 at-most-once)', () => {
  it('항목에 남은 보류 표시를 그대로 싣고(없음은 none), 모르던 항목은 서버에서 확인해 싣는다', async () => {
    const harness = makeHarness({
      entries: [
        makeEntry({ orderId: 'order-1', expectedHoldAt: '2026-11-13T08:00:00.000Z' }),
        makeEntry({ orderId: 'order-2', expectedHoldAt: null }),
        makeEntry({ orderId: 'order-3', expectedHoldAt: undefined }),
      ],
      responses: [ack('order-1'), ack('order-2'), ack('order-3')],
    });

    await harness.runner.runAll();

    expect(harness.sent.map((request) => request.expectedHoldAt)).toEqual([
      '2026-11-13T08:00:00.000Z',
      'none',
      'none',
    ]);
    expect(harness.orderReads).toEqual(['order-3']);
  });

  it('409 DELIVERY_PHOTO_STALE_HOLD면 다시 보내지 않고 바이트를 지운 채 멈춘다', async () => {
    const harness = makeHarness({
      entries: [makeEntry({ expectedHoldAt: null })],
      responses: [
        json(409, {
          statusCode: 409,
          message: '보류',
          error: 'Conflict',
          code: 'DELIVERY_PHOTO_STALE_HOLD',
        }),
      ],
    });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('failed');
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.state).toBe('failed');
    expect(entry.lastFailure).toBe('STALE_HOLD');
    expect(entry.bytes).toBeNull();
    expect(harness.failed.map((failed) => failed.lastFailure)).toEqual(['STALE_HOLD']);

    harness.advance(10 * 60_000);
    await harness.runner.runAll({ manual: true });
    expect(harness.sent).toHaveLength(1);
  });

  const HELD: PendingPhotoOrderRead = {
    kind: 'ok',
    storeId: 'store-1',
    status: 'DELIVERY_HELD',
    holdAt: new Date(NOW).toISOString(),
  };

  it('화면이 보류로 보이면 주문을 다시 읽어, 정말 보류일 때만 STALE_HOLD로 멈추고 바이트를 지운다', async () => {
    const harness = makeHarness({
      entries: [makeEntry({ nextAttemptAt: NOW + 60_000 })],
      orderRead: HELD,
    });

    await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('stale');
    expect(harness.orderReads).toEqual(['order-1']);

    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.state).toBe('failed');
    expect(entry.lastFailure).toBe('STALE_HOLD');
    expect(entry.bytes).toBeNull();
    // 다른 사용자 키·없는 항목·이미 멈춘 항목은 건드리지 않고 묻지도 않는다.
    await expect(harness.runner.failStalePhoto('driver-2', 'order-1')).resolves.toBe('none');
    await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('none');
    expect(harness.orderReads).toHaveLength(1);
    harness.advance(60_000);
    await harness.runner.runAll();
    expect(harness.sent).toHaveLength(0);
  });

  it('사진을 저장하기 전에 읽어 둔 화면(수거 대기·보류)은 근거가 아니다: 지금 배송 중이거나 확인하지 못하면 남긴다', async () => {
    const reads: PendingPhotoOrderRead[] = [
      { kind: 'ok', storeId: 'store-1', status: 'DELIVERING', holdAt: null },
      { kind: 'ok', storeId: 'store-1', status: null, holdAt: undefined },
      { kind: 'absent' },
      { kind: 'authority' },
      { kind: 'unauthorized' },
      { kind: 'unknown' },
    ];
    for (const orderRead of reads) {
      const harness = makeHarness({ entries: [makeEntry()], orderRead });
      await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('kept');
      expect(harness.store.raw.get('driver-1:order-1')).toEqual(makeEntry());
    }
    for (const harness of [
      makeHarness({ entries: [makeEntry()], orderRead: HELD, online: false }),
      makeHarness({ entries: [makeEntry()], orderRead: HELD, sessions: [null] }),
    ]) {
      await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('kept');
      expect(harness.orderReads).toHaveLength(0);
    }
  });

  it('다시 읽는 사이 다른 사진으로 바뀌었으면 새 사진은 남긴다', async () => {
    const newer = makeEntry({ idempotencyKey: OTHER_KEY });
    const harness = makeHarness({ entries: [makeEntry()] });
    harness.deps.readOrder = async () => {
      harness.store.raw.set('driver-1:order-1', newer);
      return HELD;
    };
    await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('none');
    expect(harness.store.raw.get('driver-1:order-1')).toBe(newer);
  });

  it('이 탭이 보내는 중이면 멈추지 않고, 보낸 결과(ACK)로 끝낸다', async () => {
    let release!: (response: Response) => void;
    const harness = makeHarness({
      entries: [makeEntry()],
      responses: [() => new Promise<Response>((resolve) => (release = resolve))],
    });

    const run = harness.runner.runOrder('order-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.sent).toHaveLength(1);
    await expect(harness.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('busy');
    expect((harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry).state).toBe('sending');
    release(ack());
    await expect(run).resolves.toBe('done');
    expect(harness.store.raw.size).toBe(0);
  });

  it('다른 탭이 보내는 중(잠금 없음: 살아 있는 보내는 중 표시, 잠금 있음: 잠금을 쥠)이면 멈추지 않는다', async () => {
    const leased = makeEntry({ state: 'sending', leaseUntil: NOW + PENDING_PHOTO_LEASE_MS });
    const noLocks = makeHarness({ entries: [leased], orderRead: HELD });
    await expect(noLocks.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('busy');
    expect((noLocks.store.raw.get('driver-1:order-1') as PendingPhotoEntry).state).toBe('sending');

    const heldElsewhere: PendingPhotoLockManager = {
      request: async (_name, _options, callback) => callback(null),
    };
    const locked = makeHarness({
      entries: [makeEntry()],
      locks: heldElsewhere,
      orderRead: HELD,
    });
    await expect(locked.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('busy');
    expect((locked.store.raw.get('driver-1:order-1') as PendingPhotoEntry).state).toBe('waiting');

    // 잠금을 쥐면 닫힌 탭이 남긴 보내는 중 표시는 흔적이므로 멈춘다.
    const free: PendingPhotoLockManager = {
      request: async (_name, _options, callback) => callback({}),
    };
    const closedTab = makeHarness({ entries: [leased], locks: free, orderRead: HELD });
    await expect(closedTab.runner.failStalePhoto('driver-1', 'order-1')).resolves.toBe('stale');
  });
});

describe('보내기 직전 시도 기록(탭이 보내는 도중 닫혀도 남는다)', () => {
  it('보내는 중 표시를 쥔 뒤 보내기 전에 보낸 횟수·마지막 보낸 시각을 저장소에 먼저 쓴다', async () => {
    let release!: (response: Response) => void;
    const harness = makeHarness({
      entries: [makeEntry({ attempts: 1, lastAttemptAt: NOW - 60_000 })],
      responses: [() => new Promise<Response>((resolve) => (release = resolve))],
    });

    const run = harness.runner.runOrder('order-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 응답을 기다리는 동안(탭이 여기서 닫힐 수 있다) 저장소에 이미 이번 전송이 남아 있다.
    const inFlight = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(inFlight.state).toBe('sending');
    expect(inFlight.attempts).toBe(2);
    expect(inFlight.lastAttemptAt).toBe(NOW);

    release(json(503, {}));
    await expect(run).resolves.toBe('retry');
    // 결과 반영 때 두 번 세지 않는다.
    expect((harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry).attempts).toBe(2);
  });

  it('보내는 도중 닫힌 탭의 항목은 다음 실행이 30초 간격과 앞선 전송(409 확인 재전송)을 안다', async () => {
    // 처음 보내기 전 실패로 넣은 항목(서버가 본 적 없음)을 보내는 도중 탭이 닫혔다.
    const harness = makeHarness({
      entries: [makeEntry({ attempts: 0, lastAttemptAt: 0, lastFailure: 'OFFLINE' })],
      responses: [
        () => new Promise<Response>(() => {}),
        json(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' }),
      ],
    });
    void harness.runner.runOrder('order-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const left = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(left.attempts).toBe(1);

    // 닫힌 탭: 다른 실행기(새 탭)가 같은 저장소를 본다.
    const nextTab = createPendingPhotoRunner({
      ...harness.deps,
      locks: { request: async (_name, _options, callback) => callback({}) },
    });
    harness.advance(10_000);
    await expect(nextTab.runOrder('order-1', { manual: true })).resolves.toBe('not-due');
    harness.advance(20_000);
    await expect(nextTab.runOrder('order-1', { manual: true })).resolves.toBe('retry');
    const after = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    // 앞서 보낸 요청이 있었으므로 409는 바로 멈추지 않고 확인 재전송을 기다린다.
    expect(after.lastFailure).toBe('CONFLICT_UNCONFIRMED');
    expect(after.state).toBe('waiting');
  });
});

describe('저장부터 하고 실행기 하나가 보낸다', () => {
  const fresh = (overrides: { expectedHoldAt?: string | null; storeId?: string | null } = {}) => {
    const entry = createPendingPhotoEntry({
      userId: 'driver-1',
      orderId: 'order-1',
      storeId: 'store-1',
      idempotencyKey: KEY,
      bytes: photoBytes(),
      now: NOW,
      capturedAt: NOW,
      expectedHoldAt: null,
      ...overrides,
    });
    if (!entry) throw new Error('항목을 만들지 못함');
    return entry;
  };

  it('방금 저장한 사진은 바로 보내고, 겹친 실행이 와도 완료 요청은 한 번이다', async () => {
    const harness = makeHarness({ entries: [fresh()], responses: [ack()] });

    await Promise.all([
      harness.runner.runAll(),
      harness.runner.runOrder('order-1', { manual: true }),
      harness.runner.runAll(),
    ]);

    expect(harness.sent).toHaveLength(1);
    expect(harness.completed).toHaveLength(1);
    expect(harness.store.raw.size).toBe(0);
  });

  it('처음 보낼 때 로그인이 만료됐어도 사진은 남고, 새 세션이 생기면 같은 사진으로 끝낸다', async () => {
    const harness = makeHarness({
      entries: [fresh()],
      sessions: [
        { userId: 'driver-1', accessToken: 'expired' },
        { userId: 'driver-1', accessToken: 'expired' },
        { userId: 'driver-1', accessToken: 'renewed' },
      ],
      responses: [json(401, {}), ack()],
    });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('paused');
    const waiting = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(waiting.lastFailure).toBe('SESSION');
    expect(waiting.bytes).not.toBeNull();

    harness.advance(60_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(harness.sent.map((request) => request.idempotencyKey)).toEqual([KEY, KEY]);
    expect(harness.completed).toHaveLength(1);
  });

  it('촬영 때 보류 표시를 몰랐으면 보내기 전에 확인해 함께 싣는다', async () => {
    const holdAt = new Date(NOW - 3_600_000).toISOString();
    const harness = makeHarness({
      entries: [fresh({ expectedHoldAt: undefined })],
      orderRead: { kind: 'ok', storeId: 'store-1', status: 'DELIVERING', holdAt },
      responses: [ack()],
    });
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(harness.orderReads).toEqual(['order-1']);
    expect(harness.sent[0].expectedHoldAt).toBe(holdAt);
  });

  it('사진을 저장한 뒤 보류된 주문이면 보내지 않고 멈춘다', async () => {
    const harness = makeHarness({
      entries: [fresh({ expectedHoldAt: undefined })],
      orderRead: {
        kind: 'ok',
        storeId: 'store-1',
        status: 'DELIVERING',
        holdAt: new Date(NOW + 60_000).toISOString(),
      },
    });
    harness.advance(120_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('failed');
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry.lastFailure).toBe('STALE_HOLD');
    expect(entry.bytes).toBeNull();
    expect(harness.sent).toHaveLength(0);
    expect(harness.failed).toHaveLength(1);
  });

  it('보류 전에 찍어 두고 보류 뒤에 저장한 사진은 보내지 않고 다시 찍게 한다(이미 보낸 적이 있어도)', async () => {
    for (const attempts of [0, 2]) {
      const harness = makeHarness({
        entries: [
          makeEntry({
            expectedHoldAt: undefined,
            attempts,
            createdAt: NOW - 1_000,
            capturedAt: NOW - 3_600_000,
          }),
        ],
        orderRead: {
          kind: 'ok',
          storeId: 'store-1',
          status: 'DELIVERING',
          holdAt: new Date(NOW - 1_800_000).toISOString(),
        },
      });
      await expect(harness.runner.runOrder('order-1')).resolves.toBe('failed');
      expect(harness.sent).toHaveLength(0);
      expect(harness.failed.map((entry) => entry.lastFailure)).toEqual(['STALE_HOLD']);
    }
  });

  it('보류 이력을 확인하지 못하면 보내지도 지우지도 않고 다시 기다린다', async () => {
    const harness = makeHarness({
      entries: [fresh({ expectedHoldAt: undefined })],
      orderRead: { kind: 'ok', storeId: 'store-1', status: 'DELIVERING', holdAt: undefined },
    });
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('retry');
    const entry = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(entry).toMatchObject({ state: 'waiting', lastFailure: 'ORDER_UNKNOWN', attempts: 0 });
    expect(entry.bytes).not.toBeNull();
    expect(harness.sent).toHaveLength(0);
  });

  it('확인한 보류 표시를 저장소에 적지 못하면 보내지 않고 다음 차례로 미룬다', async () => {
    const holdAt = new Date(NOW - 7_200_000).toISOString();
    const harness = makeHarness({
      entries: [makeEntry({ expectedHoldAt: undefined, capturedAt: NOW - 60_000 })],
      orderRead: { kind: 'ok', storeId: 'store-1', status: 'DELIVERING', holdAt },
      responses: [ack()],
    });
    const { update } = harness.store;
    let broken = true;
    harness.store.update = (key, photo, mutate) =>
      update(key, photo, (current) => {
        const next = mutate(current);
        return broken && next?.expectedHoldAt !== undefined ? null : next;
      });

    await expect(harness.runner.runOrder('order-1')).resolves.toBe('retry');
    expect(harness.sent).toHaveLength(0);
    const waiting = harness.store.raw.get('driver-1:order-1') as PendingPhotoEntry;
    expect(waiting).toMatchObject({ state: 'waiting', lastFailure: 'ORDER_UNKNOWN' });
    expect(waiting.bytes).not.toBeNull();

    broken = false;
    harness.advance(60_000);
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(harness.sent.map((request) => request.expectedHoldAt)).toEqual([holdAt]);
  });

  it('찍은 때를 모르는 이전 사진은 보류 이력이 없을 때만 보내고, 있으면 다시 찍게 한다', async () => {
    const legacy = makeEntry({ expectedHoldAt: undefined, attempts: 1 });
    const read = (holdAt: string | null): PendingPhotoOrderRead => ({
      kind: 'ok',
      storeId: 'store-1',
      status: 'DELIVERING',
      holdAt,
    });
    const held = makeHarness({
      entries: [legacy],
      orderRead: read(new Date(NOW - 7_200_000).toISOString()),
    });
    await expect(held.runner.runOrder('order-1')).resolves.toBe('failed');
    expect(held.sent).toHaveLength(0);
    expect(held.failed.map((entry) => entry.lastFailure)).toEqual(['STALE_HOLD']);

    const never = makeHarness({ entries: [legacy], orderRead: read(null), responses: [ack()] });
    await expect(never.runner.runOrder('order-1')).resolves.toBe('done');
    expect(never.sent.map((request) => request.expectedHoldAt)).toEqual(['none']);
  });

  it('보낸 적이 있는데 주문이 안 보이면 "보류 없음"을 실어 결과를 확인한다(완료면 ACK, 보류가 있었으면 서버가 거절)', async () => {
    for (const [response, result] of [
      [ack(), 'done'],
      [json(409, { code: 'DELIVERY_PHOTO_STALE_HOLD' }), 'failed'],
    ] as const) {
      const harness = makeHarness({
        entries: [makeEntry({ expectedHoldAt: undefined, attempts: 1 })],
        orderRead: { kind: 'absent' },
        responses: [response],
      });
      await expect(harness.runner.runOrder('order-1')).resolves.toBe(result);
      expect(harness.sent).toMatchObject([{ idempotencyKey: KEY, expectedHoldAt: 'none' }]);
    }
  });

  it('다른 키의 사진이 이미 연결된 채 완료만 빠졌으면 한 번 마무리하고 완료로 끝낸다', async () => {
    const calls: unknown[] = [];
    const conflict = () => json(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' });
    const harness = makeHarness({
      entries: [fresh()],
      responses: [conflict()],
      finishAttached: async (args) => {
        calls.push(args);
        return true;
      },
    });
    await expect(harness.runner.runOrder('order-1')).resolves.toBe('done');
    expect(calls).toEqual([{ orderId: 'order-1', storeId: 'store-1', token: 'token-1' }]);
    expect(harness.completed).toHaveLength(1);

    // 마무리하지 못했으면(배송 중이 아님·거절·불확실) 멈춘다.
    const stuck = makeHarness({
      entries: [fresh()],
      responses: [conflict()],
      finishAttached: async () => false,
    });
    await expect(stuck.runner.runOrder('order-1')).resolves.toBe('failed');
    expect(stuck.completed).toHaveLength(0);
    expect(stuck.uploaded).toHaveLength(0);
  });

  it('마무리는 상태 충돌이 확정됐을 때만 하고 다른 실패에는 하지 않는다', async () => {
    for (const response of [json(503, {}), json(403, {}), json(404, {}), json(401, {})]) {
      let calls = 0;
      const harness = makeHarness({
        entries: [fresh()],
        responses: [response],
        finishAttached: async () => {
          calls += 1;
          return true;
        },
      });
      await harness.runner.runOrder('order-1');
      expect(calls).toBe(0);
    }
  });
});

describe('세션 없이도 하는 12시간 만료 정리', () => {
  it('로그아웃 상태로 앱을 열어도 12시간 지난 항목은 바이트를 지운 채 멈추고, 그 밖의 항목은 그대로 둔다', async () => {
    const harness = makeHarness({
      entries: [
        makeEntry({ orderId: 'old', createdAt: NOW - PENDING_PHOTO_MAX_AGE_MS }),
        makeEntry({
          userId: 'driver-2',
          orderId: 'old-2',
          createdAt: NOW - PENDING_PHOTO_MAX_AGE_MS,
        }),
        makeEntry({ orderId: 'fresh' }),
      ],
      sessions: [null],
    });

    await expect(harness.runner.runAll()).resolves.toBe(NOW + 30_000);

    for (const key of ['driver-1:old', 'driver-2:old-2']) {
      const entry = harness.store.raw.get(key) as PendingPhotoEntry;
      expect(entry.state).toBe('failed');
      expect(entry.lastFailure).toBe('EXPIRED');
      expect(entry.bytes).toBeNull();
    }
    const fresh = harness.store.raw.get('driver-1:fresh') as PendingPhotoEntry;
    expect(fresh.state).toBe('waiting');
    expect(fresh.bytes).not.toBeNull();
    expect(harness.sent).toHaveLength(0);
  });
});

describe('메모리 저장소', () => {
  it('깨진 항목은 읽을 때 버리고 지운다', async () => {
    const store = createMemoryPendingPhotoStore([
      ['driver-1:order-1', makeEntry()],
      ['driver-1:order-2', { v: 1, userId: 'driver-1' }],
      ['driver-1:order-3', makeEntry({ orderId: 'order-9' })],
    ]);
    const { entries } = await store.list();
    expect(entries.map((entry) => entry.orderId)).toEqual(['order-1']);
    expect([...store.raw.keys()]).toEqual(['driver-1:order-1']);
  });

  it('update는 있을 때만 바꾸고 형식이 맞지 않는 결과는 쓰지 않는다', async () => {
    const store = createMemoryPendingPhotoStore();
    await expect(store.update('driver-1:order-1', KEY, (current) => current)).resolves.toBeNull();
    expect(store.raw.size).toBe(0);
    await expect(store.add(makeEntry())).resolves.toBe('added');
    await expect(
      store.update('driver-1:order-1', KEY, (current) => ({ ...current, bytes: null })),
    ).resolves.toBeNull();
    expect((store.raw.get('driver-1:order-1') as PendingPhotoEntry).bytes).not.toBeNull();
    await expect(store.add({ ...makeEntry(), idempotencyKey: 'x' })).resolves.toBe('failed');
  });
});

/** 대기열이 쓰는 만큼만 흉내 낸 IndexedDB. 쓰기 거래는 앞 거래가 끝난 뒤에 시작한다(브라우저와 같다). */
function fakeIndexedDb(): { factory: IDBFactory; values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  let tail: Promise<void> = Promise.resolve();
  const transaction = () => {
    const tx: Record<string, unknown> = {};
    const before = tail;
    let finish!: () => void;
    tail = new Promise((resolve) => (finish = resolve));
    let open = 0;
    const settle = () =>
      setTimeout(() => {
        if (open > 0) return;
        (tx.oncomplete as (() => void) | undefined)?.();
        finish();
      }, 0);
    const request = (run: () => unknown) => {
      const req: Record<string, unknown> = {};
      open += 1;
      void before.then(() => {
        req.result = run();
        (req.onsuccess as (() => void) | undefined)?.();
        open -= 1;
        settle();
      });
      return req;
    };
    tx.objectStore = () => ({
      get: (key: string) => request(() => values.get(key)),
      getAll: () => request(() => [...values.values()]),
      getAllKeys: () => request(() => [...values.keys()]),
      put: (value: unknown, key: string) => request(() => values.set(key, value)),
      delete: (key: string) => request(() => values.delete(key)),
      clear: () => request(() => values.clear()),
    });
    return tx;
  };
  const factory = {
    open: () => {
      const req: Record<string, unknown> = { result: { transaction, close: () => undefined } };
      setTimeout(() => (req.onsuccess as () => void)(), 0);
      return req;
    },
  };
  return { factory: factory as unknown as IDBFactory, values };
}

describe('같은 주문에 다른 사진이 있을 때', () => {
  const second = () =>
    makeEntry({ idempotencyKey: OTHER_KEY, bytes: photoBytes(99), createdAt: NOW });
  const stores = {
    메모리: () => {
      const store = createMemoryPendingPhotoStore();
      return [store, store];
    },
    // 탭 두 개가 같은 IndexedDB를 연다.
    '휴대폰 저장소': () => {
      const { factory } = fakeIndexedDb();
      return [createIndexedDbPendingPhotoStore(factory), createIndexedDbPendingPhotoStore(factory)];
    },
    '메모리 대체 저장소': () => {
      const store = createFallbackPendingPhotoStore(null);
      return [store, store];
    },
  };

  for (const [name, open] of Object.entries(stores)) {
    it(`${name}: 비었을 때만 넣고, 바꾸기·지우기는 그 사진의 키가 같을 때만 한다`, async () => {
      const [one, two] = open();
      const added = await Promise.all([one.add(makeEntry()), two.add(second())]);
      expect(added).toEqual(['added', 'exists']);
      const key = 'driver-1:order-1';
      expect((await two.get(key))?.idempotencyKey).toBe(KEY);

      await expect(
        two.update(key, OTHER_KEY, (current) => ({ ...current, attempts: 9 })),
      ).resolves.toBeNull();
      await expect(two.delete(key, OTHER_KEY)).resolves.toBe(false);
      expect((await one.get(key))?.attempts).toBe(1);
      await expect(one.delete(key, KEY)).resolves.toBe(true);
      await expect(two.add(second())).resolves.toBe('added');
    });
  }

  it('먼저 보낸 요청의 늦은 결과(완료·거절·불확실)는 그 뒤 저장한 다른 사진을 지우거나 바꾸지 않는다', async () => {
    for (const late of [ack(), json(404, {}), json(503, {}), json(401, {})]) {
      let release!: (response: Response) => void;
      const harness = makeHarness({
        entries: [makeEntry()],
        responses: [() => new Promise<Response>((resolve) => (release = resolve))],
      });
      const run = harness.runner.runOrder('order-1');
      await new Promise((resolve) => setTimeout(resolve, 0));
      await harness.store.clear();
      await expect(harness.store.add(second())).resolves.toBe('added');
      const saved = harness.store.raw.get('driver-1:order-1');
      release(late);
      await run;
      expect(harness.store.raw.get('driver-1:order-1')).toEqual(saved);
      expect(harness.failed).toHaveLength(0);
    }
  });

  it('깨진 값이 있던 자리에는 새 사진을 넣는다', async () => {
    const { factory, values } = fakeIndexedDb();
    values.set('driver-1:order-1', { v: 1 });
    const store = createIndexedDbPendingPhotoStore(factory);
    await expect(store.add(makeEntry())).resolves.toBe('added');
    expect((await store.list()).entries).toHaveLength(1);
  });
});

describe('휴대폰 저장소를 쓸 수 없을 때', () => {
  it('읽지 못한 것과 빈 것을 가른다. 읽지 못해도 앱 메모리의 사진은 돌려준다', async () => {
    const { factory } = fakeIndexedDb();
    const phone = createIndexedDbPendingPhotoStore(factory);
    await expect(phone.list()).resolves.toEqual({ entries: [], unread: false });

    const blocked = createIndexedDbPendingPhotoStore({
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory);
    await expect(blocked.list()).resolves.toEqual({ entries: [], unread: true });
    const store = createFallbackPendingPhotoStore(blocked);
    await expect(store.add(makeEntry())).resolves.toBe('added');
    const listing = await store.list();
    expect(listing.unread).toBe(true);
    expect(listing.entries).toHaveLength(1);
  });

  it('대기열을 읽지 못하면 비었다고 보지 않고 잠시 뒤 다시 읽는다', async () => {
    const harness = makeHarness({ entries: [makeEntry()], responses: [ack()] });
    const { list } = harness.store;
    harness.store.list = async () => ({ entries: [], unread: true });
    await expect(harness.runner.runAll()).resolves.toBe(NOW + 30_000);
    expect(harness.sent).toHaveLength(0);
    harness.store.list = list;
    await expect(harness.runner.runAll()).resolves.toBeNull();
    expect(harness.sent).toHaveLength(1);
  });

  it('저장하지 못한 사진은 메모리에 두고 알리며, 같은 규칙으로 바꾸고 지운다', async () => {
    const phone = createMemoryPendingPhotoStore();
    const store = createFallbackPendingPhotoStore({ ...phone, add: async () => 'failed' });
    await expect(store.add(makeEntry())).resolves.toBe('added');
    expect(store.isMemoryOnly('driver-1:order-1')).toBe(true);
    expect(phone.raw.size).toBe(0);
    await expect(
      store.update('driver-1:order-1', KEY, (current) => ({ ...current, attempts: 5 })),
    ).resolves.toMatchObject({ attempts: 5 });
    expect((await store.list()).entries.map((entry) => entry.attempts)).toEqual([5]);
    await store.delete('driver-1:order-1', KEY);
    await expect(store.get('driver-1:order-1')).resolves.toBeNull();
  });

  it('휴대폰에 저장되면 메모리에 남기지 않는다', async () => {
    const phone = createMemoryPendingPhotoStore();
    const store = createFallbackPendingPhotoStore(phone);
    await expect(store.add(makeEntry())).resolves.toBe('added');
    expect(store.isMemoryOnly('driver-1:order-1')).toBe(false);
    expect(phone.raw.size).toBe(1);
  });

  it('저장소가 아예 없어도 같은 방법으로 담고 지운다', async () => {
    const store = createFallbackPendingPhotoStore(null);
    await expect(store.add(makeEntry())).resolves.toBe('added');
    expect((await store.list()).entries).toHaveLength(1);
    await store.clear();
    await expect(store.list()).resolves.toEqual({ entries: [], unread: false });
  });
});

describe('회차 직배송 사진 보내기', () => {
  const photo = new Blob([photoBytes()], { type: 'image/jpeg' });
  const send = (response: Response | Error) =>
    sendRoundDirectPhoto({
      post: async () => {
        if (response instanceof Error) throw response;
        return response;
      },
      token: 'token-1',
      storeId: 'store-1',
      orderId: 'order-1',
      idempotencyKey: KEY,
      photo,
    });

  it('같은 주문·photoId·DELIVERED ACK만 성공이다', async () => {
    await expect(send(ack())).resolves.toEqual({ kind: 'ack' });
    await expect(send(ack('order-other'))).resolves.toEqual({
      kind: 'failure',
      failure: 'ACK_UNCONFIRMED',
      status: 200,
    });
    await expect(send(new Response('not-json', { status: 200 }))).resolves.toMatchObject({
      failure: 'ACK_UNCONFIRMED',
    });
  });

  it('실패를 불확실·확정 거절로 나누고 HTTP 상태를 함께 돌려준다', async () => {
    await expect(send(new TypeError('Failed to fetch'))).resolves.toEqual({
      kind: 'failure',
      failure: 'NETWORK',
      status: null,
    });
    await expect(send(new ApiTimeoutError(90_000))).resolves.toMatchObject({ failure: 'NETWORK' });
    await expect(send(json(502, {}))).resolves.toMatchObject({ failure: 'SERVER', status: 502 });
    await expect(send(json(429, {}))).resolves.toMatchObject({ failure: 'SERVER' });
    await expect(send(json(401, {}))).resolves.toMatchObject({ failure: 'AUTHORITY', status: 401 });
    await expect(send(json(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' }))).resolves.toMatchObject({
      failure: 'STATE_CONFLICT',
      status: 409,
    });
  });

  it('경로에 넣을 수 없는 판매자 ID면 보내지 않는다', async () => {
    let called = false;
    await expect(
      sendRoundDirectPhoto({
        post: async () => {
          called = true;
          return ack();
        },
        token: 'token-1',
        storeId: '../store',
        orderId: 'order-1',
        idempotencyKey: KEY,
        photo,
      }),
    ).resolves.toEqual({ kind: 'failure', failure: 'REJECTED', status: null });
    expect(called).toBe(false);
  });
});

describe('회차 직배송 사진 보내기: 촬영 뒤 새 보류', () => {
  it('409 DELIVERY_PHOTO_STALE_HOLD는 STALE_HOLD 확정 거절이고, 보류 표시를 준 대로 싣는다', async () => {
    const forms: FormData[] = [];
    const result = await sendRoundDirectPhoto({
      post: async (_path, _token, init) => {
        forms.push(init.body);
        return json(409, { statusCode: 409, code: 'DELIVERY_PHOTO_STALE_HOLD' });
      },
      token: 'token-1',
      storeId: 'store-1',
      orderId: 'order-1',
      idempotencyKey: KEY,
      photo: new Blob([photoBytes()], { type: 'image/jpeg' }),
      expectedHoldAt: '2026-11-13T08:00:00.000Z',
    });

    expect(result).toEqual({ kind: 'failure', failure: 'STALE_HOLD', status: 409 });
    expect(forms[0].get('expectedHoldAt')).toBe('2026-11-13T08:00:00.000Z');
  });
});
