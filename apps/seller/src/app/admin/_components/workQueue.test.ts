import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_WORK_QUEUE_PATH,
  buildWorkQueueSections,
  countAdminWork,
  describeReadAt,
  readAdminWorkQueue,
  shouldReadWorkQueue,
  splitWorkQueueSections,
  WORK_QUEUE_INTERVAL_MS,
  WORK_QUEUE_RETURN_MS,
  type WorkQueueOkSection,
  type WorkQueueSectionKey,
} from './workQueue';
import {
  cancellation,
  held,
  issue,
  morning,
  OTHER,
  OWN,
  ok,
  queueOf,
  round,
} from './workQueue.fixture';

const sourceOf = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const UNAVAILABLE = { status: 'unavailable' } as const;

function section(
  queue: Parameters<typeof buildWorkQueueSections>[0],
  key: WorkQueueSectionKey,
  ownStoreId: string | null = null,
): WorkQueueOkSection {
  const found = buildWorkQueueSections(queue, ownStoreId).find((item) => item.key === key);
  if (found?.state !== 'ok') throw new Error(`${key} 묶음이 없다`);
  return found;
}

/** 모든 줄과 묶음의 링크 주소. */
function hrefs(queue: Parameters<typeof buildWorkQueueSections>[0], ownStoreId: string | null) {
  return buildWorkQueueSections(queue, ownStoreId).flatMap((item) =>
    item.state === 'ok'
      ? [item.action, ...item.rows.flatMap((row) => row.actions)].flatMap((action) =>
          action?.kind === 'link' ? [action.href] : [],
        )
      : [],
  );
}

describe('응답 읽기', () => {
  it('계약대로 온 응답은 그대로 쓴다', () => {
    const queue = morning();
    expect(readAdminWorkQueue(JSON.parse(JSON.stringify(queue)))).toEqual(queue);
  });

  it('모양이 다른 묶음은 0건이 아니라 읽지 못함이고, 나머지는 쓴다', () => {
    const { heldOrders: _held, ...rest } = morning();
    const read = readAdminWorkQueue({
      ...rest,
      payouts: { status: 'ok' },
      pendingDrivers: { status: 'ok', count: '1' },
    });
    expect(read.heldOrders).toEqual(UNAVAILABLE);
    expect(read.payouts).toEqual(UNAVAILABLE);
    expect(read.pendingDrivers).toEqual(UNAVAILABLE);
    expect(read.stalledCancellations.status).toBe('ok');
  });

  it('응답이 아니면 조회 실패로 던진다', () => {
    for (const bad of [null, {}, [], 'x']) expect(() => readAdminWorkQueue(bad)).toThrow();
  });
});

describe('묶음 순서와 건수', () => {
  it('돈이 걸린 것부터 보인다', () => {
    const queue = queueOf({
      openIssues: ok([issue(), issue({ id: 'i2', severity: 'warning' })]),
    });
    expect(buildWorkQueueSections(queue, null).map((item) => item.key)).toEqual([
      'stalledCancellations',
      'stalledRounds',
      'criticalIssues',
      'payouts',
      'heldOrders',
      'pendingDrivers',
      'otherIssues',
    ]);
  });

  it('이체할 돈은 지급 대기에서 지급 보류를 뺀 값이고, 뺀 금액을 따로 밝힌다', () => {
    const payouts = section(morning(), 'payouts');
    expect(payouts).toMatchObject({ count: 3, countLabel: '3건', value: '150,000원' });
    expect(payouts.notes).toEqual([
      '지급 보류 1건 50,000원은 뺐습니다. 결제사 취소·분쟁 확인이나 취소·환불이 끝날 때까지 이체하지 않습니다.',
    ]);
    expect(payouts.action).toMatchObject({ href: '/admin/settlements?status=confirmed' });
    expect(payouts.guide).toContain('기록은 돈을 보내지 않습니다');
  });

  it('이체할 돈이 없어도 지급 보류가 있으면 숨기지 않는다', () => {
    const queue = queueOf({
      payouts: {
        status: 'ok',
        payable: { count: 1, netAmount: 50_000 },
        held: { count: 1, netAmount: 50_000 },
        capped: false,
      },
    });
    const { shown } = splitWorkQueueSections(buildWorkQueueSections(queue, null));
    expect(shown.map((item) => item.key)).toEqual(['payouts']);
  });

  it('다 담지 못했거나 상한에 닿았으면 사실대로 쓴다', () => {
    const items = Array.from({ length: 20 }, (_, i) => held({ orderId: `h${i}` }));
    expect(
      section(queueOf({ heldOrders: ok(items, { count: 31, more: true }) }), 'heldOrders'),
    ).toMatchObject({
      countLabel: '31건',
      notes: [],
      listNote: '오래된 순으로 20건까지만 보입니다.',
    });
    expect(
      section(
        queueOf({ heldOrders: ok(items, { count: 500, more: true, capped: true }) }),
        'heldOrders',
      ).countLabel,
    ).toBe('500건 이상');
    const capped = section(
      queueOf({
        payouts: {
          status: 'ok',
          payable: { count: 20_000, netAmount: 1 },
          held: { count: 0, netAmount: 0 },
          capped: true,
        },
      }),
      'payouts',
    );
    expect(capped.countLabel).toBe('20000건 이상');
    expect(capped.notes).toEqual(['정산이 많아 일부만 더한 값입니다.']);
  });

  it('운영 기록은 긴급과 나머지를 나누고, 받은 줄이 모두 긴급이면 긴급 건수를 단정하지 않는다', () => {
    const mixed = queueOf({
      openIssues: ok([issue(), issue({ id: 'w', severity: 'warning' })], { count: 30, more: true }),
    });
    expect(section(mixed, 'criticalIssues')).toMatchObject({ count: 1, countLabel: '1건' });
    expect(section(mixed, 'criticalIssues').listNote).toBeUndefined();
    expect(section(mixed, 'otherIssues')).toMatchObject({ count: 29, countLabel: '29건' });

    const critical = Array.from({ length: 20 }, (_, i) => issue({ id: `c${i}` }));
    const full = queueOf({ openIssues: ok(critical, { count: 30, more: true }) });
    expect(section(full, 'criticalIssues')).toMatchObject({ countLabel: '20건 이상' });
    expect(buildWorkQueueSections(full, null).some((item) => item.key === 'otherIssues')).toBe(
      false,
    );
  });

  it('읽지 못한 묶음은 할 일 없음으로 넘기지 않는다', () => {
    const queue = queueOf({ heldOrders: UNAVAILABLE, openIssues: UNAVAILABLE });
    const { shown, empty } = splitWorkQueueSections(buildWorkQueueSections(queue, null));
    expect(shown).toEqual([
      { key: 'criticalIssues', title: '운영 기록', state: 'unavailable' },
      { key: 'heldOrders', title: '배송 보류', state: 'unavailable' },
    ]);
    expect(empty.map((item) => item.key)).not.toContain('heldOrders');
  });
});

describe('메뉴 옆 수', () => {
  it('첫 화면 묶음의 건수와 같다', () => {
    const queue = morning();
    const counts = countAdminWork(queue);
    expect(counts).toEqual({
      all: { count: 6, more: false },
      orders: { count: 3, more: false },
      settlements: { count: 3, more: false },
      drivers: { count: 0, more: false },
      stalled: { count: 1, more: false },
      held: { count: 2, more: false },
    });
    const total = buildWorkQueueSections(queue, null).reduce(
      (sum, item) => sum + (item.state === 'ok' ? item.count : 0),
      0,
    );
    expect(total).toBe(counts.all?.count);
  });

  it('일부를 읽지 못하면 더 있을 수 있다고 하고, 모두 모르면 비운다', () => {
    const partial = countAdminWork({ ...morning(), heldOrders: UNAVAILABLE });
    expect(partial.orders).toEqual({ count: 1, more: true });
    expect(partial.held).toBeNull();
    const unknown = countAdminWork({
      ...morning(),
      heldOrders: UNAVAILABLE,
      stalledCancellations: UNAVAILABLE,
      payouts: UNAVAILABLE,
    });
    expect(unknown.orders).toBeNull();
    expect(unknown.settlements).toBeNull();
  });
});

describe('갈 곳', () => {
  const everything = (storeId: string) =>
    queueOf({
      stalledCancellations: ok([
        cancellation({ storeId }),
        cancellation({ storeId, kind: 'legacy_cancel', orderStatus: 'DELIVERY_HELD' }),
        cancellation({ storeId, kind: 'redelivery_charge_refund', orderStatus: 'CANCELLED' }),
        cancellation({ storeId, orderNumber: null, orderStatus: null }),
      ]),
      stalledRounds: ok([round({ storeId }), round({ storeId, failedOrderId: null })]),
      openIssues: ok([
        issue({ storeId }),
        issue({ storeId, type: 'PROVIDER_REVERSAL_DETECTED' }),
        issue({ storeId, type: 'CUSTOMER_NOTICE_FAILED', severity: 'warning', orderId: null }),
      ]),
      heldOrders: ok([held({ storeId })]),
      pendingDrivers: { status: 'ok', count: 1, capped: false },
    });

  it('가게가 없는 순수 관리자에게는 어드민 안의 주소만 준다', () => {
    const links = hrefs(everything(OTHER), null);
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((href) => !href.startsWith('/admin'))).toEqual([]);
  });

  it('겸직 계정도 다른 가게의 일은 판매자 화면으로 잇지 않는다', () => {
    expect(hrefs(everything(OTHER), OWN).filter((href) => !href.startsWith('/admin'))).toEqual([]);
  });

  it('겸직 계정의 자기 가게 일은 처리하는 판매자 화면으로 잇는다', () => {
    const links = new Set(hrefs(everything(OWN), OWN).filter((href) => !href.startsWith('/admin')));
    expect([...links].sort()).toEqual([
      '/orders/order-c',
      '/orders/order-h',
      '/orders/order-i',
      '/sale-rounds/round-1',
    ]);
  });

  it('다시 환불할 수 있는 멈춘 취소는 주문번호를 넘겨 바로 찾는다', () => {
    const [row] = section(morning(), 'stalledCancellations').rows;
    expect(row.actions).toEqual([
      { kind: 'search', query: '20261223-000012', label: '환불할 주문 열기' },
    ]);
    expect(row.note).toBeUndefined();
    expect(row.chips[0].label).toBe('환불 실패');
  });

  it('어드민에 다시 누를 버튼이 없으면 무엇을 해야 하는지 적는다', () => {
    const rowOf = (extra: Parameters<typeof cancellation>[0], own: string | null = null) =>
      section(
        queueOf({ stalledCancellations: ok([cancellation(extra)]) }),
        'stalledCancellations',
        own,
      ).rows[0];
    expect(rowOf({ orderStatus: 'CANCELLED' }).note).toContain('기술 담당자');
    expect(rowOf({ kind: 'legacy_cancel', orderStatus: 'RECRUITING' }).note).toContain(
      '기술 담당자',
    );
    expect(rowOf({ kind: 'legacy_cancel', orderStatus: 'DELIVERY_HELD' }).note).toContain('판매자');
    expect(rowOf({ kind: 'redelivery_charge_refund' }).note).toContain('재배송비만');
    expect(rowOf({ kind: 'post_delivery_refund', orderStatus: 'DELIVERED' }).note).toBeUndefined();
  });

  it('주문번호가 없거나 옛 모양이면 그 가게의 주문 목록으로 잇는다', () => {
    const actionsOf = (extra: Parameters<typeof held>[0]) =>
      section(queueOf({ heldOrders: ok([held(extra)]) }), 'heldOrders').rows[0].actions;
    const list = {
      kind: 'link',
      href: `/admin/orders?store=${OTHER}&status=DELIVERY_HELD`,
      label: '가게 주문 보기',
    };
    expect(actionsOf({ orderNumber: null })).toEqual([list]);
    expect(actionsOf({ orderNumber: 'GH-OLD-1' })).toEqual([list]);
    expect(actionsOf({ orderNumber: null, storeId: '' })).toEqual([]);
  });

  it('회차 취소는 원인 주문을 보이고, 다시 진행할 수 없는 계정에는 그 사실을 적는다', () => {
    const queue = queueOf({ stalledRounds: ok([round()]) });
    const [row] = section(queue, 'stalledRounds').rows;
    expect(row.sub).toContain('원인 주문 20261222-000003');
    expect(row.actions).toEqual([
      { kind: 'search', query: '20261222-000003', label: '원인 주문 열기' },
    ]);
    expect(row.note).toContain('이 가게가 연결된 관리자 계정');
    const own = section(
      queueOf({ stalledRounds: ok([round({ storeId: OWN })]) }),
      'stalledRounds',
      OWN,
    );
    expect(own.rows[0].actions.map((action) => action.label)).toEqual([
      '원인 주문 열기',
      '회차 열기',
    ]);
    expect(own.rows[0].note).toBeUndefined();
  });

  it('운영 기록의 주문번호는 같은 응답의 다른 묶음에서 찾고, 조치가 판매자 화면에만 있으면 적는다', () => {
    const queue = queueOf({
      stalledCancellations: ok([cancellation()]),
      openIssues: ok([
        issue({ orderId: 'order-c', type: 'ORDER_CANCELLATION_STALLED' }),
        issue({ id: 'i2', type: 'SETTLEMENT_RECOVERY_REQUIRED' }),
        issue({ id: 'i3', type: 'CUSTOMER_NOTICE_FAILED', severity: 'warning' }),
      ]),
    });
    const [stalled, recovery] = section(queue, 'criticalIssues').rows;
    expect(stalled.actions).toEqual([
      { kind: 'search', query: '20261223-000012', label: '주문 보기' },
    ]);
    expect(stalled.note).toBeUndefined();
    expect(recovery.actions).toMatchObject([{ href: `/admin/settlements?store=${OTHER}` }]);
    expect(section(queue, 'otherIssues').rows[0].note).toContain('문자 재발송 버튼은 판매자');
  });
});

describe('이 앱이 모르는 종류의 기록', () => {
  it('이름과 할 일을 비우지 않고, 닫기는 주지 않는다', () => {
    const type = 'NEW_SERVER_TYPE' as ReturnType<typeof issue>['type'];
    const [row] = section(queueOf({ openIssues: ok([issue({ type })]) }), 'criticalIssues').rows;
    expect(row.title).toBe('확인이 필요한 기록');
    expect(row.note).toContain('기술 담당자에게 알리세요');
    expect(row.resolve).toBeUndefined();
  });
});

describe('다시 읽는 때', () => {
  it('탭이 보일 때만, 돌아오면 1분·켜 두면 5분 뒤에 읽는다', () => {
    const at = (visible: boolean, sinceLastReadMs: number) => ({ visible, sinceLastReadMs });
    expect(shouldReadWorkQueue('return', at(true, WORK_QUEUE_RETURN_MS))).toBe(true);
    expect(shouldReadWorkQueue('return', at(true, WORK_QUEUE_RETURN_MS - 1))).toBe(false);
    expect(shouldReadWorkQueue('interval', at(true, WORK_QUEUE_INTERVAL_MS))).toBe(true);
    expect(shouldReadWorkQueue('interval', at(true, WORK_QUEUE_INTERVAL_MS - 1))).toBe(false);
    expect(shouldReadWorkQueue('interval', at(false, WORK_QUEUE_INTERVAL_MS * 9))).toBe(false);
  });

  it('읽은 시각은 오늘이면 시각만, 다른 날이면 날짜까지 쓴다', () => {
    const now = new Date('2026-12-24T06:00:00.000Z');
    expect(describeReadAt('2026-12-24T05:32:00.000Z', now)).toBe('14:32');
    expect(describeReadAt('2026-12-23T05:32:00.000Z', now)).toBe('2026-12-23 14:32');
  });
});

describe('배선', () => {
  it('어드민 틀이 한 번 읽어 첫 화면과 메뉴가 함께 쓴다', () => {
    const shell = sourceOf('./AdminShell.tsx');
    expect(ADMIN_WORK_QUEUE_PATH).toBe('/admin/work-queue');
    expect(shell).toContain('useAdminWorkQueue(pathname)');
    expect(shell).toContain('<AdminWorkContext.Provider');
    const client = sourceOf('../_client.tsx');
    expect(client).toContain('useAdminWork()');
    expect(client).not.toMatch(/apiJson|useAdminList|useAdminWorkQueue/);
    // 화면을 옮길 때마다 다시 읽는다.
    expect(sourceOf('./useAdminWorkQueue.ts')).toContain('[pathname],');
  });

  it('주문번호는 주소가 아니라 메모리로 넘긴다', () => {
    const shell = sourceOf('./AdminShell.tsx');
    expect(shell).toContain('router.push(ORDER_SEARCH_PATH)');
    expect(shell).not.toMatch(/ORDER_SEARCH_PATH\}\?|localStorage|sessionStorage/);
  });

  it('첫 화면은 판매자 목록으로 넘기지 않고 처리할 일을 그린다', () => {
    const page = sourceOf('../page.tsx');
    expect(page).not.toContain('redirect(');
    expect(page).toContain("import('./_client')");
  });
});

describe('배송 보류 줄의 재배송비 상태', () => {
  const chips = (extra: Parameters<typeof held>[0]) =>
    section(queueOf({ heldOrders: ok([held(extra)]) }), 'heldOrders').rows[0].chips.map(
      (chip) => chip.label,
    );
  const reason = chips({})[0];

  it('결제를 기다리는 주문과 결제돼 재배송만 남은 주문을 나눠 보인다', () => {
    expect(chips({ redeliveryFeeState: 'WAITING' })).toEqual([reason, '재배송비 결제 대기']);
    expect(chips({ redeliveryFeeState: 'PAID' })).toEqual([reason, '결제됨 · 재배송 필요']);
  });

  it('재배송비가 없거나 서버가 칸을 주지 않으면 사유만 보인다', () => {
    expect(chips({ redeliveryFeeState: null })).toEqual([reason]);
    expect(chips({})).toEqual([reason]);
    expect(chips({ redeliveryFeeState: 'LATER' as never })).toEqual([reason]);
  });
});
