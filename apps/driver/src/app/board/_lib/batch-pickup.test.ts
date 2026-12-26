import { describe, expect, it } from 'vitest';
import {
  type BatchPickupCandidate,
  type BatchPickupResponse,
  batchPickupBlockLabel,
  batchPickupBlockReason,
  buildBatchPickupConfirmContent,
  buildBatchPickupFailures,
  buildBatchPickupSummaryText,
  classifyBatchPickupResponse,
  defaultBatchPickupSelection,
  groupBatchPickupByDay,
  isBatchPickupSelectable,
  runBatchPickup,
  summarizeBatchPickup,
} from './batch-pickup';

const notRequired = {
  required: false,
  holdAt: null,
  chargeId: null,
  status: 'NOT_REQUIRED',
  canPay: false,
  paid: false,
  requiresRecovery: false,
} as const;

function candidate(overrides: Partial<BatchPickupCandidate> = {}): BatchPickupCandidate {
  return {
    id: 'order-1',
    status: 'PREPARING',
    assignedToMe: true,
    storeId: 'store-1',
    deliveryMethod: 'direct',
    deliveryDate: '2026-11-10T01:00:00.000Z',
    redeliveryPayment: notRequired,
    ...overrides,
  };
}

function response(status: number, body?: unknown, options: { malformed?: boolean } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (options.malformed) throw new SyntaxError('bad json');
      return body;
    },
  } satisfies BatchPickupResponse;
}

const ack = (orderId: string) => response(200, { orderId, status: 'DELIVERING' });

describe('한 번에 수거 선택 가능 판정', () => {
  it('내 수거·회차 직배송·배송 시작 허용·storeId 있음이면 고를 수 있다', () => {
    expect(isBatchPickupSelectable(candidate())).toBe(true);
  });

  it('목록이 상세와 같은 회차 값(schemaVersion·roundId)을 실으면 상세 규칙으로 본다', () => {
    expect(
      isBatchPickupSelectable(
        candidate({ deliveryDate: undefined, schemaVersion: 2, roundId: 'r' }),
      ),
    ).toBe(true);
    expect(isBatchPickupSelectable(candidate({ schemaVersion: 1, roundId: 'r' }))).toBe(false);
    expect(isBatchPickupSelectable(candidate({ schemaVersion: 2, roundId: null }))).toBe(false);
  });

  it('첫 배송처럼 모두 미배정인 회차 직배송 15곳을 모두 고를 수 있다', () => {
    const orders = Array.from({ length: 15 }, (_, index) =>
      candidate({ id: `order-${index + 1}`, assignedToMe: false }),
    );
    expect(orders.filter((order) => isBatchPickupSelectable(order))).toHaveLength(15);
  });

  it('미배정(false)은 고를 수 있고 배정 여부를 모르는 이전 응답은 고를 수 없다', () => {
    expect(batchPickupBlockReason(candidate({ assignedToMe: false }))).toBeNull();
    expect(batchPickupBlockReason(candidate({ assignedToMe: undefined }))).toBe(
      'UNKNOWN_ASSIGNMENT',
    );
    expect(
      batchPickupBlockReason(candidate({ assignedToMe: null as unknown as undefined })),
    ).toBe('UNKNOWN_ASSIGNMENT');
  });

  it('재배송비 결제 대기·운영 확인 필요는 고를 수 없다', () => {
    expect(
      batchPickupBlockReason(
        candidate({
          redeliveryPayment: {
            required: true,
            holdAt: '2026-11-10T00:00:00.000Z',
            chargeId: 'c',
            status: 'PENDING',
            canPay: true,
            paid: false,
            requiresRecovery: false,
          },
        }),
      ),
    ).toBe('PAYMENT');
    expect(
      batchPickupBlockReason(
        candidate({
          redeliveryPayment: {
            required: true,
            holdAt: null,
            chargeId: 'c',
            status: 'PAID',
            canPay: false,
            paid: true,
            requiresRecovery: true,
          },
        }),
      ),
    ).toBe('PAYMENT');
    expect(batchPickupBlockReason(candidate({ redeliveryPayment: undefined }))).toBe('PAYMENT');
  });

  it('storeId가 목록에 없는 주문(이전 API)과 형식이 어긋난 storeId는 고를 수 없다', () => {
    expect(batchPickupBlockReason(candidate({ storeId: undefined }))).toBe('NO_STORE');
    expect(batchPickupBlockReason(candidate({ storeId: '' }))).toBe('NO_STORE');
    expect(batchPickupBlockReason(candidate({ storeId: '../admin' }))).toBe('NO_STORE');
  });

  it('회차 직배송이 아니면(거점·택배·회차 표시 없음) 고를 수 없다', () => {
    expect(batchPickupBlockReason(candidate({ deliveryMethod: 'hub' }))).toBe('NOT_ROUND_DIRECT');
    expect(batchPickupBlockReason(candidate({ deliveryDate: undefined }))).toBe('NOT_ROUND_DIRECT');
    expect(batchPickupBlockReason(candidate({ deliveryDate: null }))).toBe('NOT_ROUND_DIRECT');
  });

  it('이 주문의 배송 사진이 이 기기 대기열에 있으면(올리는 중·멈춤 확인 전) 고를 수 없고 까닭을 보인다', () => {
    const context = { pendingPhotoOrderIds: new Set(['order-1']) };
    expect(batchPickupBlockReason(candidate(), context)).toBe('PENDING_PHOTO');
    expect(isBatchPickupSelectable(candidate(), context)).toBe(false);
    expect(batchPickupBlockLabel('PENDING_PHOTO')).toBe('처리 중인 사진이 있어 고를 수 없어요');
    // 다른 주문의 항목은 영향을 주지 않는다.
    expect(isBatchPickupSelectable(candidate({ id: 'order-2' }), context)).toBe(true);
    // 미배정 주문도 같다.
    expect(batchPickupBlockReason(candidate({ assignedToMe: false }), context)).toBe(
      'PENDING_PHOTO',
    );
  });

  it('수거 대기가 아니면 고를 수 없다', () => {
    expect(batchPickupBlockReason(candidate({ status: 'DELIVERING' }))).toBe('NOT_PREPARING');
  });
});

describe('한 번에 수거 응답 판정(상세 규칙과 같다)', () => {
  const outcomeOf = async (...args: Parameters<typeof classifyBatchPickupResponse>) =>
    (await classifyBatchPickupResponse(...args)).outcome;

  it('서버가 거절한 까닭은 읽을 수 있는 문장만 싣고 상태 코드가 섞인 문장은 싣지 않는다', async () => {
    const rejected = (message: unknown) =>
      classifyBatchPickupResponse(
        response(409, { code: 'DRIVER_ORDER_STATE_CONFLICT', message }),
        'a',
      );
    expect(await rejected('이미 다른 기사에게 배정된 주문입니다.')).toEqual({
      outcome: 'ALREADY_CHANGED',
      reason: '이미 다른 기사에게 배정된 주문입니다.',
    });
    expect((await rejected('DELIVERING → DELIVERING 전환은 허용되지 않습니다.')).reason).toBe(
      undefined,
    );
    expect((await rejected(undefined)).reason).toBeUndefined();
  });

  it('ACK orderId·status가 맞으면 시작', async () => {
    expect(await outcomeOf(ack('a'), 'a')).toBe('STARTED');
  });

  it('ACK 불일치·본문 해석 실패 2xx는 확인 필요', async () => {
    expect(await outcomeOf(ack('other'), 'a')).toBe('NEEDS_CHECK');
    expect(
      await outcomeOf(response(200, { orderId: 'a', status: 'PREPARING' }), 'a'),
    ).toBe('NEEDS_CHECK');
    expect(await outcomeOf(response(200, null, { malformed: true }), 'a')).toBe(
      'NEEDS_CHECK',
    );
  });

  it('401·AUTHORITY_DENIED·코드 없는 403은 인증 상실', async () => {
    expect(await outcomeOf(response(401), 'a')).toBe('AUTH_LOST');
    expect(
      await outcomeOf(
        response(403, { code: 'DRIVER_ORDER_AUTHORITY_DENIED' }),
        'a',
      ),
    ).toBe('AUTH_LOST');
    expect(await outcomeOf(response(403, {}), 'a')).toBe('AUTH_LOST');
  });

  it('STATE_CONFLICT·NOT_FOUND는 이미 바뀜', async () => {
    expect(
      await outcomeOf(
        response(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' }),
        'a',
      ),
    ).toBe('ALREADY_CHANGED');
    expect(
      await outcomeOf(
        response(403, { code: 'DRIVER_ORDER_STATE_CONFLICT' }),
        'a',
      ),
    ).toBe('ALREADY_CHANGED');
    expect(
      await outcomeOf(response(404, { code: 'DRIVER_ORDER_NOT_FOUND' }), 'a'),
    ).toBe('ALREADY_CHANGED');
  });

  it('5xx·코드 없는 404·그 밖 4xx는 확인 필요', async () => {
    expect(await outcomeOf(response(500, {}), 'a')).toBe('NEEDS_CHECK');
    expect(await outcomeOf(response(404, null, { malformed: true }), 'a')).toBe(
      'NEEDS_CHECK',
    );
    expect(await outcomeOf(response(422, {}), 'a')).toBe('NEEDS_CHECK');
  });
});

describe('한 번에 수거 실행', () => {
  const orders = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('앞 응답을 받은 뒤 다음을 보낸다(동시에 보내지 않는다)', async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const run = await runBatchPickup({
      orders,
      isCurrent: () => true,
      send: async (order) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        events.push(`send:${order.id}`);
        await new Promise((resolve) => setTimeout(resolve, 1));
        events.push(`done:${order.id}`);
        inFlight -= 1;
        return ack(order.id);
      },
    });
    expect(maxInFlight).toBe(1);
    expect(events).toEqual(['send:a', 'done:a', 'send:b', 'done:b', 'send:c', 'done:c']);
    expect(run.stoppedBy).toBeNull();
    expect(summarizeBatchPickup(run.results)).toEqual({
      started: 3,
      alreadyChanged: 0,
      needsCheck: 0,
      notSent: 0,
    });
  });

  it('중간에 401이면 멈추고 나머지는 보내지 않는다', async () => {
    const sent: string[] = [];
    const run = await runBatchPickup({
      orders,
      isCurrent: () => true,
      send: async (order) => {
        sent.push(order.id);
        return order.id === 'b' ? response(401) : ack(order.id);
      },
    });
    expect(sent).toEqual(['a', 'b']);
    expect(run.stoppedBy).toBe('AUTH_LOST');
    expect(run.results.map((result) => result.outcome)).toEqual([
      'STARTED',
      'AUTH_LOST',
      'NOT_SENT',
    ]);
  });

  it('AUTHORITY_DENIED 403도 멈추고 나머지는 보내지 않는다', async () => {
    const sent: string[] = [];
    const run = await runBatchPickup({
      orders,
      isCurrent: () => true,
      send: async (order) => {
        sent.push(order.id);
        return response(403, { code: 'DRIVER_ORDER_AUTHORITY_DENIED' });
      },
    });
    expect(sent).toEqual(['a']);
    expect(run.stoppedBy).toBe('AUTH_LOST');
  });

  it('불확실(시간 초과·네트워크·5xx·ACK 불일치)은 다시 보내지 않고 확인 필요로 두고 다음으로 간다', async () => {
    const sent: string[] = [];
    const run = await runBatchPickup({
      orders: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      isCurrent: () => true,
      send: async (order) => {
        sent.push(order.id);
        if (order.id === 'a') throw new Error('timeout');
        if (order.id === 'b') return response(503, {});
        if (order.id === 'c') return ack('someone-else');
        return ack(order.id);
      },
    });
    expect(sent).toEqual(['a', 'b', 'c', 'd']);
    expect(run.results.map((result) => result.outcome)).toEqual([
      'NEEDS_CHECK',
      'NEEDS_CHECK',
      'NEEDS_CHECK',
      'STARTED',
    ]);
    expect(summarizeBatchPickup(run.results).needsCheck).toBe(3);
  });

  it('이미 바뀐 주문을 따로 센다', async () => {
    const run = await runBatchPickup({
      orders,
      isCurrent: () => true,
      send: async (order) =>
        order.id === 'a'
          ? ack('a')
          : order.id === 'b'
            ? response(409, { code: 'DRIVER_ORDER_STATE_CONFLICT' })
            : response(404, { code: 'DRIVER_ORDER_NOT_FOUND' }),
    });
    const summary = summarizeBatchPickup(run.results);
    expect(summary).toEqual({ started: 1, alreadyChanged: 2, needsCheck: 0, notSent: 0 });
    expect(buildBatchPickupSummaryText(summary).line).toBe('배송 시작 1곳 · 이미 바뀜 2곳');
  });

  it('화면을 떠나거나 세션 scope가 바뀌면 남은 요청을 보내지 않는다', async () => {
    let current = true;
    const sent: string[] = [];
    const run = await runBatchPickup({
      orders,
      isCurrent: () => current,
      send: async (order) => {
        sent.push(order.id);
        return ack(order.id);
      },
      onProgress: (done) => {
        if (done === 1) current = false;
      },
    });
    expect(sent).toEqual(['a']);
    expect(run.stoppedBy).toBe('INTERRUPTED');
    expect(run.results.map((result) => result.outcome)).toEqual([
      'STARTED',
      'NOT_SENT',
      'NOT_SENT',
    ]);
  });

  it('응답을 기다리는 사이 scope가 바뀌면 그 주문은 확인 필요로 두고 멈춘다', async () => {
    let current = true;
    const sent: string[] = [];
    const run = await runBatchPickup({
      orders,
      isCurrent: () => current,
      send: async (order) => {
        sent.push(order.id);
        current = false;
        return ack(order.id);
      },
    });
    expect(sent).toEqual(['a']);
    expect(run.stoppedBy).toBe('INTERRUPTED');
    expect(run.results.map((result) => result.outcome)).toEqual([
      'NEEDS_CHECK',
      'NOT_SENT',
      'NOT_SENT',
    ]);
  });
});

// 2027-01-26(화) 08:00 KST
const NOW = new Date('2027-01-25T23:00:00.000Z');
const TODAY = '2027-01-25T15:00:00.000Z';
const TOMORROW = '2027-01-26T15:00:00.000Z';

describe('한 번에 수거 기본 고르기·날짜 묶음', () => {
  it('오늘(서울 날짜) 배송인 주문만 미배정·내 주문 모두 미리 고른다', () => {
    const orders = [
      candidate({ id: 'unassigned', assignedToMe: false, deliveryDate: TODAY }),
      candidate({ id: 'mine', deliveryDate: TODAY }),
      candidate({ id: 'tomorrow', assignedToMe: false, deliveryDate: TOMORROW }),
      candidate({ id: 'yesterday', deliveryDate: '2027-01-25T14:59:59.000Z' }),
      candidate({
        id: 'no-date',
        deliveryDate: undefined,
        schemaVersion: 2,
        roundId: 'r',
      }),
    ];
    expect(orders.every((order) => isBatchPickupSelectable(order))).toBe(true);
    expect([...defaultBatchPickupSelection(orders, NOW)]).toEqual(['unassigned', 'mine']);
  });

  it('오늘 배송이어도 고를 수 없는 주문(모름·결제 전·사진 대기)은 미리 고르지 않는다', () => {
    const orders = [
      candidate({ id: 'unknown', assignedToMe: undefined, deliveryDate: TODAY }),
      candidate({ id: 'unpaid', redeliveryPayment: undefined, deliveryDate: TODAY }),
      candidate({ id: 'photo', assignedToMe: false, deliveryDate: TODAY }),
      candidate({ id: 'ok', assignedToMe: false, deliveryDate: TODAY }),
    ];
    expect([
      ...defaultBatchPickupSelection(orders, NOW, { pendingPhotoOrderIds: new Set(['photo']) }),
    ]).toEqual(['ok']);
  });

  it('날짜가 섞이면 오늘 → 날짜순 → 모름으로 나누고 묶음 안은 내 주문이 먼저다', () => {
    const groups = groupBatchPickupByDay(
      [
        candidate({ id: 'none', deliveryDate: null }),
        candidate({ id: 'later', deliveryDate: '2027-02-01T15:00:00.000Z' }),
        candidate({ id: 'tomorrow', deliveryDate: TOMORROW }),
        candidate({ id: 'today-new', assignedToMe: false, deliveryDate: TODAY }),
        candidate({ id: 'today-mine', deliveryDate: TODAY }),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.title, group.orders.map((order) => order.id)])).toEqual([
      ['오늘 배송', ['today-mine', 'today-new']],
      ['1월 27일(수) 배송', ['tomorrow']],
      ['2월 2일(화) 배송', ['later']],
      ['배송일을 모르는 주문', ['none']],
    ]);
  });
});

describe('한 번에 수거 확인 창·요약 문구', () => {
  it('품목별 개수·주소·되돌릴 수 없는 알림을 보인다', () => {
    const content = buildBatchPickupConfirmContent(
      [
        {
          id: 'a',
          address: '경기도 이천시 테스트로 1 101동 202호',
          deliveryAddress: { address: '경기도 이천시 테스트로 1' },
          items: [
            { productName: '호접란', quantity: 2 },
            { productName: '덴파레', quantity: 1 },
          ],
          assignedToMe: true,
          deliveryDate: TODAY,
        },
        {
          id: 'b',
          address: '서울시 중구 1',
          items: [{ productName: '호접란', quantity: 2 }],
          assignedToMe: true,
          deliveryDate: TODAY,
        },
      ],
      NOW,
    );
    expect(content).toEqual({
      title: '2곳 배송을 시작할까요?',
      items: [
        { name: '호접란', count: 4 },
        { name: '덴파레', count: 1 },
      ],
      itemsLine: '상품 총 5개',
      places: [
        { place: '101동 202호 · 경기도 이천시 테스트로 1', count: 1 },
        { place: '서울시 중구 1', count: 1 },
      ],
      otherDayLine: null,
      assignment: null,
      notice: '손님 2명에게 배송 시작 알림이 바로 가고 되돌릴 수 없어요.',
      confirmLabel: '2곳 배송 시작',
    });
  });

  it('밤(21:00~07:00)에는 시작 알림이 가지 않는다고 알리고, 되돌릴 수 없다는 말은 남긴다', () => {
    const notice = (kst: string) =>
      buildBatchPickupConfirmContent([{ id: 'a', address: 'x' }], new Date(`${kst}+09:00`)).notice;
    const night = '밤에는 손님에게 시작 알림이 가지 않아요. 시작하면 되돌릴 수 없어요.';
    expect(notice('2027-01-26T21:00:00')).toBe(night);
    expect(notice('2027-01-26T06:59:59')).toBe(night);
    expect(notice('2027-01-26T07:00:00')).toBe(
      '손님 1명에게 배송 시작 알림이 바로 가고 되돌릴 수 없어요.',
    );
  });

  it('미배정 주문은 지역만 묶어 보이고 배정 안내를, 다른 날 주문은 날짜와 곳 수를 알린다', () => {
    const order = (id: string, deliveryDate: string) => ({
      id,
      address: '경기도 이천시 창전동',
      items: [{ productName: '호접란', quantity: 1 }],
      assignedToMe: false,
      deliveryDate,
    });
    const content = buildBatchPickupConfirmContent(
      [order('a', TODAY), order('b', TODAY), order('c', TOMORROW)],
      NOW,
    );
    expect(content.places).toEqual([{ place: '경기도 이천시 창전동', count: 3 }]);
    expect(content.assignment).toBe('아직 아무도 맡지 않은 3곳은 시작하면 내 배송으로 배정돼요.');
    expect(content.otherDayLine).toBe('오늘 배송이 아닌 주문이 있어요: 1월 27일(수) 배송 1곳');
  });

  it('한 주문이라도 품목·수량을 모르면 품목별 개수·상품 총 수를 쓰지 않는다', () => {
    const known = { id: 'a', address: 'x', items: [{ productName: '호접란', quantity: 1 }] };
    const noItems = buildBatchPickupConfirmContent([known, { id: 'b', quantity: 2 }], NOW);
    expect(noItems.items).toBeNull();
    expect(noItems.itemsLine).toBe('상품 총 3개');
    const noCount = buildBatchPickupConfirmContent([known, { id: 'b' }], NOW);
    expect(noCount.items).toBeNull();
    expect(noCount.itemsLine).toBeNull();
  });

  it('확인 필요가 있으면 배송 중 탭에서 확인하라고 안내한다', () => {
    const text = buildBatchPickupSummaryText({
      started: 2,
      alreadyChanged: 0,
      needsCheck: 1,
      notSent: 0,
    });
    expect(text.line).toBe('배송 시작 2곳 · 확인 필요 1곳');
    expect(text.notes.join(' ')).toContain('배송 중 탭');
  });

  it('일부가 실패해도 나머지를 보내고, 실패한 주문만 지역·상품·까닭과 함께 보인다', async () => {
    const orders = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      address: '경기도 이천시 창전동',
      items: [{ productName: `화분 ${id}`, quantity: 1 }],
      assignedToMe: false,
    }));
    const run = await runBatchPickup({
      orders,
      isCurrent: () => true,
      send: async (order) => {
        if (order.id === 'b') {
          return response(409, {
            code: 'DRIVER_ORDER_STATE_CONFLICT',
            message: '이미 다른 기사에게 배정된 주문입니다.',
          });
        }
        if (order.id === 'c') {
          return response(403, {
            code: 'DRIVER_ORDER_STATE_CONFLICT',
            message: 'DELIVERING → DELIVERING 전환은 허용되지 않습니다.',
          });
        }
        if (order.id === 'd') throw new Error('timeout');
        return ack(order.id);
      },
    });
    expect(summarizeBatchPickup(run.results)).toEqual({
      started: 1,
      alreadyChanged: 2,
      needsCheck: 1,
      notSent: 0,
    });
    const place = '경기도 이천시 창전동';
    expect(buildBatchPickupFailures(orders, run.results)).toEqual([
      { id: 'b', place, items: '화분 b · 1개', reason: '이미 다른 기사에게 배정된 주문입니다.' },
      {
        id: 'c',
        place,
        items: '화분 c · 1개',
        reason: '다른 기사가 먼저 맡았거나 주문 상태가 먼저 바뀌었어요.',
      },
      { id: 'd', place, items: '화분 d · 1개', reason: '처리됐는지 확인이 필요해요.' },
    ]);
  });
});
