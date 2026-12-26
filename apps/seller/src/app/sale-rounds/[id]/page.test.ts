import { readFileSync } from 'node:fs';
import type { Product } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import {
  applyQuietRefresh,
  buildRoundPageData,
  describeRoundAttention,
  findPastSchedule,
  getRoundAction,
  hasUnsavedRoundEdits,
  isRoundCancelConfirmationValid,
  isRoundEditable,
  readSafeRoundId,
  resolveCompleteBelow,
  resolveRoundCancelAction,
  resolveRoundCancellationProgress,
} from './page.logic';
import { createRoundDraft, roundDraftStorageKey, serializeRoundDraft } from './RoundForm.draft';

const ROUND: SellerSaleRound = {
  id: 'round-a',
  storeId: 'store-a',
  name: '7월 넷째 주 회차',
  status: 'DRAFT',
  closeReason: null,
  cancellation: null,
  schedule: {
    orderOpenAt: '2026-07-18T15:00:00.000Z',
    orderCloseAt: '2026-07-19T15:00:00.000Z',
    auctionAt: '2026-07-20T00:00:00.000Z',
    deliveryStartAt: '2026-07-20T15:00:00.000Z',
    deliveryEndAt: '2026-07-21T00:00:00.000Z',
    timezone: 'Asia/Seoul',
  },
  deliveryRegion: {
    id: 'icheon',
    label: '경기도 이천시',
    province: '경기도',
    city: '이천시',
    enabled: true,
  },
  limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
  counters: {
    reservedDeliveryAddresses: 0,
    reservedItemQuantity: 0,
    orderedDeliveryAddresses: 0,
    orderedItemQuantity: 0,
    heldOrderCount: 0,
  },
  carrotLandingUrl: 'https://greenlove.co.kr/?round=round-a',
  cancelledAt: null,
  completedAt: null,
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
  items: [
    {
      id: 'item-a',
      roundId: 'round-a',
      storeId: 'store-a',
      productId: 'product-a',
      productNameSnapshot: '호접란 A',
      productImageUrlSnapshot: null,
      roundPrice: 39_000,
      saleLimitQuantity: 30,
      reservedQuantity: 0,
      orderedQuantity: 0,
      displayOrder: 0,
      status: 'ACTIVE',
      createdAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
    },
  ],
};

const PRODUCT: Product = {
  id: 'product-a',
  storeId: 'store-a',
  name: '호접란 A',
  images: [],
  price: 45_000,
  category: 'orchid',
  saleType: 'normal',
  deliverySize: 'medium',
  isActive: true,
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
};

describe('판매 회차 상세 라우트 경계', () => {
  it('안전한 단일 회차 식별자만 허용한다', () => {
    expect(readSafeRoundId('round_2026-07')).toBe('round_2026-07');
    expect(readSafeRoundId(['round-a'])).toBeNull();
    expect(readSafeRoundId('round/a')).toBeNull();
    expect(readSafeRoundId('round a')).toBeNull();
    expect(readSafeRoundId(`round\u0000a`)).toBeNull();
    expect(readSafeRoundId('r'.repeat(129))).toBeNull();
  });

  it.each([
    ['DRAFT', 'schedule'],
    ['SCHEDULED', null],
    ['OPEN', 'close'],
    ['CLOSED', 'complete'],
    ['COMPLETED', null],
    ['CANCELLED', null],
  ] as const)('%s 상태에는 허용된 상세 동작만 제공한다', (status, action) => {
    expect(getRoundAction(status)).toBe(action);
  });

  it.each([
    ['DRAFT', true],
    ['SCHEDULED', true],
    ['OPEN', false],
    ['CLOSED', false],
    ['COMPLETED', false],
    ['CANCELLED', false],
  ] as const)('%s 회차는 서버 수정 허용과 같게 편집 가능 여부를 정한다', (status, editable) => {
    expect(isRoundEditable({ status, cancellation: null })).toBe(editable);
  });

  it('취소가 걸린 회차는 판매 예정이어도 읽기 전용이다', () => {
    expect(
      isRoundEditable({
        status: 'SCHEDULED',
        cancellation: {
          status: 'LOCAL_FAILED',
          reason: '확인 필요',
          failedOrderId: null,
          updatedAt: '2026-11-01T00:00:00.000Z',
          completedAt: null,
        },
      }),
    ).toBe(false);
  });

  it('검증된 회차와 현재 스토어 상품으로 당근 링크를 구성한다', () => {
    const otherStoreProduct = { ...PRODUCT, id: 'product-other', storeId: 'store-b' };
    const result = buildRoundPageData(ROUND, [PRODUCT, otherStoreProduct]);

    expect(result.products).toEqual([PRODUCT]);
    expect(result.carrotLinks.representativeUrl).toBe(
      'https://greenlove.co.kr/?round=round-a&utm_source=carrot',
    );
    expect(result.carrotLinks.productLinks).toEqual([
      {
        productId: 'product-a',
        url: 'https://greenlove.co.kr/products/product-a?round=round-a&utm_source=carrot',
      },
    ]);
  });

  it.each([
    'javascript:alert(1)',
    'https://evil.example/?round=round-a',
    'https://greenlove.co.kr/products/product-a?round=round-a',
    'https://greenlove.co.kr/?round=round-b',
    'https://greenlove.co.kr/\u0000?round=round-a',
  ])('허용되지 않은 대표 링크 %s를 거부한다', (carrotLandingUrl) => {
    expect(() => buildRoundPageData({ ...ROUND, carrotLandingUrl }, [PRODUCT])).toThrow(
      /당근 대표 링크/,
    );
  });

  it('중복 회차 상품 식별자를 손상 응답으로 거부한다', () => {
    const duplicateItem = { ...ROUND.items[0], id: 'item-b' };
    expect(() =>
      buildRoundPageData({ ...ROUND, items: [...ROUND.items, duplicateItem] }, [PRODUCT]),
    ).toThrow('회차 상품 식별자 응답이 올바르지 않습니다.');
  });

  it('가게에 0원 상품이 있어도 회차 편집을 막지 않는다(서버가 0원 상품을 받는다)', () => {
    const free = { ...PRODUCT, id: 'product-free', price: 0 };
    expect(buildRoundPageData(ROUND, [PRODUCT, free]).products).toEqual([PRODUCT, free]);
  });

  it('중복되거나 손상된 현재 스토어 상품을 폼 데이터로 승격하지 않는다', () => {
    expect(() => buildRoundPageData(ROUND, [PRODUCT, { ...PRODUCT }])).toThrow(
      '가게 상품 응답이 올바르지 않습니다.',
    );
    expect(() => buildRoundPageData(ROUND, [{ ...PRODUCT, id: 'product/a' }])).toThrow(
      '가게 상품 응답이 올바르지 않습니다.',
    );
  });
});

describe('회차 취소(관리자 전용)', () => {
  const NOW = Date.parse('2026-11-09T01:00:00.000Z');
  const cancellation = (
    status: 'CANCELLING' | 'LOCAL_FAILED' | 'COMPLETED',
    leaseExpiresAt: string | null = null,
  ) => ({
    status,
    reason: '판매 회차 취소',
    failedOrderId: null,
    leaseExpiresAt,
    updatedAt: '2026-11-09T00:59:00.000Z',
    completedAt: null,
  });

  it('관리자만, 서버가 취소를 받는 상태에서만 버튼이 보인다', () => {
    for (const status of ['DRAFT', 'SCHEDULED', 'OPEN', 'CLOSED'] as const) {
      expect(resolveRoundCancelAction({ status, cancellation: null }, 'admin', NOW)).toBe('cancel');
      expect(resolveRoundCancelAction({ status, cancellation: null }, 'seller', NOW)).toBeNull();
    }
    for (const status of ['COMPLETED', 'CANCELLED'] as const) {
      expect(resolveRoundCancelAction({ status, cancellation: null }, 'admin', NOW)).toBeNull();
    }
    expect(resolveRoundCancelAction({ status: 'OPEN', cancellation: null }, null, NOW)).toBeNull();
  });

  it('멈춘 취소(LOCAL_FAILED·lease 만료)는 "다시 진행", 진행 중이면 버튼을 숨긴다', () => {
    const failed = { status: 'CLOSED' as const, cancellation: cancellation('LOCAL_FAILED') };
    expect(resolveRoundCancellationProgress(failed, NOW)).toBe('STUCK');
    expect(resolveRoundCancelAction(failed, 'admin', NOW)).toBe('resume');
    expect(resolveRoundCancelAction(failed, 'seller', NOW)).toBeNull();

    const running = {
      status: 'OPEN' as const,
      cancellation: cancellation('CANCELLING', '2026-11-09T01:04:00.000Z'),
    };
    expect(resolveRoundCancellationProgress(running, NOW)).toBe('RUNNING');
    expect(resolveRoundCancelAction(running, 'admin', NOW)).toBeNull();

    const expired = {
      status: 'OPEN' as const,
      cancellation: cancellation('CANCELLING', '2026-11-09T00:55:00.000Z'),
    };
    expect(resolveRoundCancellationProgress(expired, NOW)).toBe('STUCK');
    expect(resolveRoundCancelAction(expired, 'admin', NOW)).toBe('resume');

    expect(
      resolveRoundCancellationProgress(
        { status: 'CANCELLED', cancellation: cancellation('COMPLETED') },
        NOW,
      ),
    ).toBe('NONE');
  });

  it('회차 이름을 그대로 입력해야 취소할 수 있다(앞뒤 공백만 무시)', () => {
    expect(isRoundCancelConfirmationValid('11월 10일 배송 회차', '11월 10일 배송 회차')).toBe(true);
    expect(isRoundCancelConfirmationValid(' 11월 10일 배송 회차 ', '11월 10일 배송 회차')).toBe(
      true,
    );
    expect(isRoundCancelConfirmationValid('11월 10일 배송', '11월 10일 배송 회차')).toBe(false);
    expect(isRoundCancelConfirmationValid('11월10일 배송 회차', '11월 10일 배송 회차')).toBe(false);
    expect(isRoundCancelConfirmationValid('', '')).toBe(false);
  });
});

describe('저장하지 않은 입력이 있으면 상태를 바꾸지 않는다', () => {
  const NOW = new Date('2026-07-18T01:00:00.000Z');
  const stored = (roundPrice: number, baseUpdatedAt = ROUND.updatedAt, savedAt = NOW) => {
    const draft = createRoundDraft(ROUND);
    const raw = serializeRoundDraft(
      { ...draft, items: [{ ...draft.items[0], roundPrice }] },
      savedAt,
      baseUpdatedAt,
    );
    return (key: string) => (key === roundDraftStorageKey('store-a', 'round-a') ? raw : null);
  };
  const check = (patch: Partial<Parameters<typeof hasUnsavedRoundEdits>[0]>) =>
    hasUnsavedRoundEdits({
      round: ROUND,
      formUnsaved: null,
      readStored: () => null,
      now: NOW,
      ...patch,
    });

  it('작성 중·판매 예정 회차는 폼이 알린 값을 그대로 따른다', () => {
    for (const status of ['DRAFT', 'SCHEDULED'] as const) {
      const round = { ...ROUND, status };
      expect(check({ round, formUnsaved: true })).toBe(true);
      // 폼에서 되돌린 직후 아직 지우지 못한 임시저장이 남아 있어도 폼을 따른다.
      expect(check({ round, formUnsaved: false, readStored: stored(41_000) })).toBe(false);
    }
  });

  it('폼이 아직 없으면 이 기기에 남은 임시저장으로 본다', () => {
    expect(check({ readStored: stored(41_000) })).toBe(true);
    expect(check({})).toBe(false);
    // 저장된 회차와 같은 초안, 기준이 달라진 초안, 만료된 초안은 폼도 복원하지 않는다.
    expect(check({ readStored: stored(39_000) })).toBe(false);
    expect(check({ readStored: stored(41_000, '2026-07-17T00:00:00.000Z') })).toBe(false);
    expect(
      check({ readStored: stored(41_000, ROUND.updatedAt, new Date('2026-07-01T00:00:00.000Z')) }),
    ).toBe(false);
  });

  it('편집할 수 없는 회차(판매 중·주문 마감 등)는 마감·완료를 막지 않는다', () => {
    for (const status of ['OPEN', 'CLOSED', 'COMPLETED', 'CANCELLED'] as const) {
      const round = { ...ROUND, status };
      expect(check({ round, formUnsaved: true, readStored: stored(41_000) })).toBe(false);
    }
  });
});

// 화면은 '@/' alias를 써서 vitest에서 직접 그릴 수 없다. 요청을 보내기 전에 막는 순서를 소스에서 고정한다.
describe('회차 상세의 저장 먼저 배선', () => {
  const source = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
  const between = (from: string, to: string) => {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  };

  it('예약·마감·완료와 회차 취소는 요청 전에 저장하지 않은 입력을 확인한다', () => {
    expect(between('const handleAction = async', 'await completeRound(')).toContain(
      'if (blockUnsavedEdits()) return;',
    );
    expect(
      between('const handleCancelRound = async', "changeStatus(roundId, 'CANCELLED')"),
    ).toContain('if (blockUnsavedEdits()) return;');
  });

  it('확인창도 저장하지 않은 입력이 있으면 열지 않는다', () => {
    expect(source).toMatch(
      /if \(blockUnsavedEdits\(\)\) return;\s*if \(blockPastSchedule\(\)\) return;\s+setAction\(availableAction\);/,
    );
    expect(source).toMatch(/if \(blockUnsavedEdits\(\)\) return;\s+setCancelOpen\(true\);/);
  });
});

describe('지난 시각으로 예약하지 않는다', () => {
  const at = (iso: string) => Date.parse(iso);

  it('지난 일정을 모두, 한국 시간으로 알린다', () => {
    expect(findPastSchedule(ROUND.schedule, at('2026-07-18T14:59:00.000Z'))).toBeNull();
    expect(findPastSchedule(ROUND.schedule, at('2026-07-18T15:00:00.000Z'))).toBe(
      '주문 시작(7월 19일 (일) 00:00)이 이미 지났어요. 일정을 고쳐 저장한 뒤 예약해 주세요.',
    );
    expect(findPastSchedule(ROUND.schedule, at('2026-07-19T16:00:00.000Z'))).toBe(
      '주문 시작(7월 19일 (일) 00:00), 주문 마감(7월 20일 (월) 00:00)이 이미 지났어요. 일정을 고쳐 저장한 뒤 예약해 주세요.',
    );
  });

  it('예약 확인창을 열 때와 요청을 보내기 직전에 확인하고, 판매 예정 회차를 저장할 때도 확인한다', () => {
    const source = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
    expect(source.match(/blockPastSchedule\(\)/g)).toHaveLength(2);
    expect(source).toMatch(
      /round\?\.status === 'SCHEDULED' && findPastSchedule\(input\.schedule, Date\.now\(\)\)/,
    );
  });
});

describe('회차 저장은 읽은 뒤 바뀐 회차를 덮어쓰지 않는다', () => {
  const page = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
  const form = readFileSync(new URL('./RoundForm.tsx', import.meta.url), 'utf8');

  it('편집을 시작한 회차의 updatedAt을 함께 보내고, 거절되면 새로 불러올 수 있다', () => {
    expect(page).toContain('saveRound(roundId, { ...input, expectedUpdatedAt: round?.updatedAt })');
    expect(page).toContain('onReload={onRetry}');
    expect(form).toContain('conflict: isSaveConflict(error)');
  });
});

describe('회차 상세를 켜 두면 조용히 다시 읽는다', () => {
  it('주문을 받는 회차는 새로 읽은 수량으로 바꾼다', () => {
    const open: SellerSaleRound = { ...ROUND, status: 'OPEN' };
    const latest = { ...open, items: [{ ...open.items[0], orderedQuantity: 7 }] };
    expect(applyQuietRefresh(open, latest)).toBe(latest);
  });

  it('고칠 수 있는 회차는 서버에서 바뀌었을 때만 바꾼다', () => {
    expect(applyQuietRefresh(ROUND, { ...ROUND })).toBe(ROUND);
    const moved = { ...ROUND, updatedAt: '2026-07-18T02:00:00.000Z' };
    expect(applyQuietRefresh(ROUND, moved)).toBe(moved);
    const opened: SellerSaleRound = { ...ROUND, status: 'OPEN' };
    expect(applyQuietRefresh(ROUND, opened)).toBe(opened);
  });

  it('고치는 중인 입력이나 열린 확인창이 있으면 읽기 전과 뒤 모두 건너뛴다', () => {
    const page = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
    expect(page).toContain(
      'round !== null && action === null && !cancelOpen && !hasUnsavedEdits()',
    );
    const refresh = page.slice(
      page.indexOf('useVisibleRefresh(async'),
      page.indexOf('const handleSave'),
    );
    expect(refresh.match(/!canRefreshRef\.current\(\)/g)).toHaveLength(2);
    expect(refresh).not.toContain('setDetailLoading');
  });
});

describe('회차 목록 카드의 문제 상자', () => {
  const NOW = Date.parse('2026-11-09T01:00:00.000Z');
  const stuck: SellerSaleRound = {
    ...ROUND,
    status: 'CLOSED',
    cancellation: {
      status: 'LOCAL_FAILED',
      reason: '판매 회차 취소',
      failedOrderId: null,
      updatedAt: '2026-11-09T00:59:00.000Z',
      completedAt: null,
    },
  };
  const held = (round: SellerSaleRound) => ({
    ...round,
    counters: { ...round.counters, heldOrderCount: 2 },
  });

  it('회차 취소가 멈췄으면 그 말을 제목으로 쓰고 0건인 배송 보류는 쓰지 않는다', () => {
    expect(describeRoundAttention(stuck, NOW)).toEqual({
      title: '회차 취소가 끝나지 않았어요',
      detail: null,
      cancellationStuck: true,
    });
    expect(describeRoundAttention(held(stuck), NOW).detail).toBe('배송 보류 2건');
  });

  it('취소가 멈추지 않았으면 배송 보류 건수가 제목이다', () => {
    expect(describeRoundAttention(held(ROUND), NOW)).toEqual({
      title: '배송 보류 2건',
      detail: null,
      cancellationStuck: false,
    });
  });

  it('멈춘 취소는 회차 화면으로, 배송 보류는 주문 목록으로 보낸다', () => {
    const list = readFileSync(new URL('../page.tsx', import.meta.url), 'utf8');
    expect(list).toMatch(
      /\{cancellationStuck && \(\s+<Link href=\{roundHref\(round\)\} className=\{PROBLEM_LINK\}>/,
    );
    expect(list).toMatch(/\{hasHeldOrders && \(\s+<Link href="\/orders/);
    // PC 표에서도 멈춘 취소를 숨기지 않는다.
    expect(list).toMatch(/describeRoundAttention\(round, Date\.now\(\)\)\.cancellationStuck && \(/);
  });
});

describe('마감한 회차 아래의 회차 완료', () => {
  const closed = { ...ROUND, status: 'CLOSED' as const, cancellation: null };
  const read = { waiting: false, unknown: false, stage: 'DELIVERING' as const };
  const cancelling = (status: 'IN_PROGRESS' | 'LOCAL_FAILED') =>
    ({ ...closed, cancellation: { status } }) as unknown as SellerSaleRound;

  it('남은 주문이 있으면 작은 버튼과 안내를 둔다', () => {
    expect(resolveCompleteBelow(closed, read)).toEqual({ button: true, hint: true });
  });

  it.each(['IN_PROGRESS', 'LOCAL_FAILED'] as const)(
    '회차 취소가 끝나지 않았으면(%s) 둘 다 숨긴다',
    (status) => {
      const none = { button: false, hint: false };
      expect(resolveCompleteBelow(cancelling(status), { ...read, stage: null })).toEqual(none);
    },
  );

  it('주문을 읽지 못했으면 안내 글만 뺀다', () => {
    expect(resolveCompleteBelow(closed, { ...read, unknown: true, stage: null })).toEqual({
      button: true,
      hint: false,
    });
  });

  it('주문받는 중이거나 읽는 중이거나 완료할 차례면 아래에 두지 않는다', () => {
    const none = { button: false, hint: false };
    expect(resolveCompleteBelow({ ...closed, status: 'OPEN' }, read)).toEqual(none);
    expect(resolveCompleteBelow(closed, { ...read, waiting: true, unknown: true })).toEqual(none);
    expect(resolveCompleteBelow(closed, { ...read, stage: 'FINISHED' })).toEqual(none);
  });
});
