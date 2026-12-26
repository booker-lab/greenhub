import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 회차 상세(app/sale-rounds/[id]/page.tsx)는 `[getRound, roundId]`가 바뀔 때마다 상세를 다시 받고,
// 그동안 폼을 내렸다가 새 회차로 편집 초안을 초기화한다. 그래서 토큰만 갱신됐을 때 getRound가
// 같은 함수로 남는지를 실제 훅으로 확인한다. DOM 없이 훅 정체성만 보려고 React 훅을 최소 구현으로 바꾼다.

type Session = {
  data: { user: { storeId?: string; accessToken?: string } } | null;
  status: 'loading' | 'authenticated' | 'unauthenticated';
};

const harness = vi.hoisted(() => {
  const slots: unknown[] = [];
  let cursor = 0;
  const state = {
    session: null as unknown,
    // 목록 조회를 보는 테스트만 useEffect를 실제로 돌린다(의존성이 바뀔 때 정리 후 다시 실행).
    runEffects: false,
    reset() {
      slots.length = 0;
      cursor = 0;
      state.runEffects = false;
    },
    beginRender() {
      cursor = 0;
    },
  };
  const sameDeps = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

  const react = {
    useRef<T>(initial: T) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index] as { current: T };
    },
    useState<T>(initial: T | (() => T)) {
      const index = cursor++;
      if (!(index in slots)) {
        const value = typeof initial === 'function' ? (initial as () => T)() : initial;
        const entry: [T, (next: T | ((current: T) => T)) => void] = [
          value,
          (next) => {
            entry[0] = typeof next === 'function' ? (next as (current: T) => T)(entry[0]) : next;
          },
        ];
        slots[index] = entry;
      }
      const entry = slots[index] as [T, (next: T | ((current: T) => T)) => void];
      return [entry[0], entry[1]] as const;
    },
    useCallback<T>(callback: T, deps: readonly unknown[]) {
      const index = cursor++;
      const previous = slots[index] as { callback: T; deps: readonly unknown[] } | undefined;
      if (previous && sameDeps(previous.deps, deps)) return previous.callback;
      slots[index] = { callback, deps };
      return callback;
    },
    useEffect(effect: () => undefined | (() => void), deps: readonly unknown[]) {
      const index = cursor++;
      if (!state.runEffects) return;
      const previous = slots[index] as
        | { deps: readonly unknown[]; cleanup: undefined | (() => void) }
        | undefined;
      if (previous && sameDeps(previous.deps, deps)) return;
      previous?.cleanup?.();
      slots[index] = { deps, cleanup: effect() };
    },
  };

  return { state, react };
});

const apiJson = vi.hoisted(() => vi.fn());

vi.mock('react', () => harness.react);
vi.mock('next-auth/react', () => ({ useSession: () => harness.state.session }));
vi.mock('@/lib/api', () => ({ apiJson }));

const { useSaleRounds } = await import('./useSaleRounds');

function render(session: Session) {
  harness.state.session = session;
  harness.state.beginRender();
  // biome-ignore lint/correctness/useHookAtTopLevel: 위에서 React 훅을 최소 구현으로 바꿔 한 번의 렌더를 흉내 낸다
  return useSaleRounds();
}

function authenticated(storeId: string, accessToken: string): Session {
  return { data: { user: { storeId, accessToken } }, status: 'authenticated' };
}

// 회차 상세 effect의 의존성 배열과 같은 비교 — 하나라도 바뀌면 상세를 다시 받는다.
function detailRefetches(
  previous: readonly [unknown, string],
  next: readonly [unknown, string],
): boolean {
  return previous.some((value, index) => !Object.is(value, next[index]));
}

describe('useSaleRounds — 토큰 갱신과 요청 함수 정체성', () => {
  beforeEach(() => {
    harness.state.reset();
    apiJson.mockReset();
  });

  it('토큰만 바뀌면 getRound와 저장·상태 변경 함수가 그대로라 회차 상세를 다시 받지 않는다', () => {
    const before = render(authenticated('store-a', 'token-1'));
    const after = render(authenticated('store-a', 'token-2'));

    expect(after.getRound).toBe(before.getRound);
    expect(after.saveRound).toBe(before.saveRound);
    expect(after.changeStatus).toBe(before.changeStatus);
    expect(after.completeRound).toBe(before.completeRound);
    expect(detailRefetches([before.getRound, 'round-a'], [after.getRound, 'round-a'])).toBe(false);
  });

  it('토큰 갱신 중 세션이 잠깐 loading이 돼도 getRound는 그대로다', () => {
    const before = render(authenticated('store-a', 'token-1'));
    const during = render({ ...authenticated('store-a', 'token-1'), status: 'loading' });
    const after = render(authenticated('store-a', 'token-2'));

    expect(during.getRound).toBe(before.getRound);
    expect(after.getRound).toBe(before.getRound);
  });

  it('같은 getRound라도 호출 시점의 최신 토큰으로 요청한다', async () => {
    const before = render(authenticated('store-a', 'token-1'));
    render(authenticated('store-a', 'token-2'));
    apiJson.mockRejectedValueOnce(new Error('응답 형식 확인 생략'));

    await expect(before.getRound('round-a')).rejects.toThrow('응답 형식 확인 생략');
    expect(apiJson).toHaveBeenCalledWith('/stores/store-a/sale-rounds/round-a', 'token-2');
  });

  it('roundId가 바뀌면 회차 상세를 다시 받는다', () => {
    const current = render(authenticated('store-a', 'token-1'));

    expect(detailRefetches([current.getRound, 'round-a'], [current.getRound, 'round-b'])).toBe(
      true,
    );
  });

  it('스토어가 바뀌면 getRound가 새 함수가 돼 다시 받는다', () => {
    const before = render(authenticated('store-a', 'token-1'));
    const after = render(authenticated('store-b', 'token-1'));

    expect(after.getRound).not.toBe(before.getRound);
  });

  it('세션을 불러오는 중이라 토큰이 없다가 생기면 getRound가 새 함수가 돼 첫 조회를 다시 한다', () => {
    const loading = render({ data: null, status: 'loading' });
    const ready = render(authenticated('store-a', 'token-1'));

    expect(ready.getRound).not.toBe(loading.getRound);
  });

  it('토큰이 사라지면 인증 오류로 닫는다', async () => {
    render(authenticated('store-a', 'token-1'));
    const signedOut = render({ data: { user: { storeId: 'store-a' } }, status: 'authenticated' });

    await expect(signedOut.getRound('round-a')).rejects.toThrow(
      '판매자 가게 정보를 확인할 수 없습니다.',
    );
    expect(apiJson).not.toHaveBeenCalled();
  });
});

describe('useSaleRounds — 토큰 갱신과 회차 목록 재조회', () => {
  const listPath = (storeId: string) => `/stores/${storeId}/sale-rounds`;
  const listCalls = () => apiJson.mock.calls.filter(([path]) => path === listPath('store-a'));

  beforeEach(() => {
    harness.state.reset();
    harness.state.runEffects = true;
    apiJson.mockReset();
    apiJson.mockResolvedValue({ items: [] });
  });

  it('토큰만 바뀌면 회차 목록을 다시 받지 않는다', () => {
    render(authenticated('store-a', 'token-1'));
    render(authenticated('store-a', 'token-2'));
    render(authenticated('store-a', 'token-3'));

    expect(listCalls()).toEqual([[listPath('store-a'), 'token-1']]);
  });

  it('토큰 갱신 중 세션이 잠깐 loading이 돼도 회차 목록을 다시 받지 않는다', () => {
    render(authenticated('store-a', 'token-1'));
    render({ ...authenticated('store-a', 'token-1'), status: 'loading' });
    render(authenticated('store-a', 'token-2'));

    expect(apiJson).toHaveBeenCalledTimes(1);
  });

  it('토큰만 바뀐 뒤 refetch는 최신 토큰으로 목록을 받는다', async () => {
    render(authenticated('store-a', 'token-1'));
    const after = render(authenticated('store-a', 'token-2'));

    await after.refetch();
    expect(apiJson).toHaveBeenLastCalledWith(listPath('store-a'), 'token-2');
  });

  it('스토어가 바뀌면 새 스토어 목록을 받는다', () => {
    render(authenticated('store-a', 'token-1'));
    render(authenticated('store-b', 'token-1'));

    expect(apiJson.mock.calls).toEqual([
      [listPath('store-a'), 'token-1'],
      [listPath('store-b'), 'token-1'],
    ]);
  });

  it('세션을 불러오는 중이라 토큰이 없다가 생기면 첫 목록을 받는다', () => {
    const loading = render({ data: null, status: 'loading' });
    expect(apiJson).not.toHaveBeenCalled();
    expect(loading.loading).toBe(true);

    render(authenticated('store-a', 'token-1'));
    expect(listCalls()).toEqual([[listPath('store-a'), 'token-1']]);
  });

  it('토큰이 사라지면 목록을 비우고 인증 오류로 닫는다', () => {
    render(authenticated('store-a', 'token-1'));
    render({ data: { user: { storeId: 'store-a' } }, status: 'authenticated' });
    const signedOut = render({ data: { user: { storeId: 'store-a' } }, status: 'authenticated' });

    expect(apiJson).toHaveBeenCalledTimes(1);
    expect(signedOut.rounds).toEqual([]);
    expect(signedOut.error).toBe('판매자 가게 정보를 확인할 수 없습니다.');
  });
});

describe('useSaleRounds — 진행 중인 작업과 상세 조회', () => {
  const pending = () => {
    let settle: { resolve: (value: unknown) => void; reject: (error: Error) => void } = {
      resolve: () => {},
      reject: () => {},
    };
    const promise = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    return { promise, ...settle };
  };

  beforeEach(() => {
    harness.state.reset();
    apiJson.mockReset();
  });

  // 세션이 첫 렌더부터 있으면(proxy가 넘긴 첫 세션) 상세 화면 effect가 마운트 즉시 조회를 시작한다.
  // 개발 모드 Strict Mode는 effect를 정리 후 다시 돌리므로 첫 조회가 끝나기 전에 두 번째 조회가 온다.
  it('앞선 상세 조회가 끝나기 전의 새 상세 조회를 막지 않고 둘 다 요청한다', async () => {
    const first = pending();
    const second = pending();
    apiJson.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const hook = render(authenticated('store-a', 'token-1'));

    const firstCall = hook.getRound('round-a');
    const secondCall = hook.getRound('round-a');
    expect(apiJson).toHaveBeenCalledTimes(2);

    first.reject(new Error('앞선 조회 실패'));
    await expect(firstCall).rejects.toThrow('앞선 조회 실패');
    // 대체된 앞선 조회는 새 조회의 진행 표시와 오류를 건드리지 않는다.
    const during = render(authenticated('store-a', 'token-1'));
    expect(during.pendingOperation).toBe('detail');
    expect(during.operationError).toBeNull();

    second.reject(new Error('응답 형식 확인 생략'));
    await expect(secondCall).rejects.toThrow('응답 형식 확인 생략');
    const after = render(authenticated('store-a', 'token-1'));
    expect(after.pendingOperation).toBeNull();
    expect(after.operationError).toBe('응답 형식 확인 생략');
  });

  it('상세 조회 중의 변경 작업은 그대로 막는다', async () => {
    const first = pending();
    apiJson.mockReturnValueOnce(first.promise);
    const hook = render(authenticated('store-a', 'token-1'));

    const detail = hook.getRound('round-a');
    await expect(hook.changeStatus('round-a', 'OPEN' as never)).rejects.toThrow(
      '진행 중인 회차 작업이 끝난 뒤 다시 시도해 주세요.',
    );
    expect(apiJson).toHaveBeenCalledTimes(1);

    first.reject(new Error('응답 형식 확인 생략'));
    await expect(detail).rejects.toThrow('응답 형식 확인 생략');
  });
});

describe('useSaleRounds — "오늘"을 켜 두면 회차를 스스로 다시 읽는다', () => {
  const MINUTE = 60_000;
  const session = authenticated('store-a', 'token-1');
  const poll = () => {
    harness.state.session = session;
    harness.state.beginRender();
    return useSaleRounds({ pollIntervalMs: MINUTE });
  };
  const round = (status: string) => ({
    id: 'round-a',
    storeId: 'store-a',
    name: '12월 29일 배송 회차',
    status,
    closeReason: null,
    schedule: {
      orderOpenAt: '2026-12-24T01:00:00.000Z',
      orderCloseAt: '2026-12-27T15:00:00.000Z',
      auctionAt: '2026-12-27T22:00:00.000Z',
      deliveryStartAt: '2026-12-28T15:00:00.000Z',
      deliveryEndAt: '2026-12-29T00:00:00.000Z',
      timezone: 'Asia/Seoul',
    },
    deliveryRegion: { id: 'i', label: 'l', province: 'p', city: 'c', enabled: true },
    limits: { maxDeliveryAddresses: 1, maxItemQuantity: 1 },
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
    },
    carrotLandingUrl: null,
    cancellation: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  const page = { visibilityState: 'visible' };
  const listeners = new Map<string, () => void>();
  const target = {
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  };

  beforeEach(() => {
    harness.state.reset();
    harness.state.runEffects = true;
    apiJson.mockReset();
    apiJson.mockResolvedValue({ items: [round('OPEN')] });
    page.visibilityState = 'visible';
    listeners.clear();
    vi.useFakeTimers();
    vi.stubGlobal('document', Object.assign(page, target));
    vi.stubGlobal('window', target);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('1분마다 다시 읽어 바뀐 단계를 보이고, 그동안 불러오는 중으로 되돌리지 않는다', async () => {
    poll();
    await vi.advanceTimersByTimeAsync(0);
    expect(poll().rounds.map((item) => item.status)).toEqual(['OPEN']);

    apiJson.mockResolvedValue({ items: [round('CLOSED')] });
    vi.advanceTimersByTime(MINUTE);
    expect(apiJson).toHaveBeenCalledTimes(2);
    expect(poll().loading).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(poll().rounds.map((item) => item.status)).toEqual(['CLOSED']);
  });

  it('숨은 탭이면 읽지 않고, 돌아오면 한 번만 바로 읽는다', async () => {
    poll();
    await vi.advanceTimersByTimeAsync(0);
    page.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(MINUTE * 5);
    expect(apiJson).toHaveBeenCalledTimes(1);

    page.visibilityState = 'visible';
    listeners.get('visibilitychange')?.();
    listeners.get('focus')?.();
    expect(apiJson).toHaveBeenCalledTimes(2);
  });

  it('다시 읽기에 실패하면 이전 회차를 그대로 두고, 회차를 바꾸는 중에는 읽지 않는다', async () => {
    poll();
    await vi.advanceTimersByTimeAsync(0);
    apiJson.mockRejectedValueOnce(new Error('연결 끊김'));
    await vi.advanceTimersByTimeAsync(MINUTE);
    const after = poll();
    expect(after.rounds).toHaveLength(1);
    expect(after.error).toBeNull();

    apiJson.mockClear();
    apiJson.mockReturnValue(new Promise(() => {}));
    void after.completeRound('round-a');
    await vi.advanceTimersByTimeAsync(MINUTE * 3);
    expect(apiJson).toHaveBeenCalledTimes(1);
  });

  it('간격을 넘기지 않은 화면은 스스로 다시 읽지 않는다', async () => {
    render(session);
    await vi.advanceTimersByTimeAsync(MINUTE * 3);
    expect(apiJson).toHaveBeenCalledTimes(1);
  });
});

describe('useSaleRounds — 상세를 조용히 다시 읽기', () => {
  beforeEach(() => {
    harness.state.reset();
    apiJson.mockReset();
  });

  it('진행 표시를 켜지 않고, 실패해도 화면 오류로 남기지 않는다', async () => {
    const hook = render(authenticated('store-a', 'token-1'));
    apiJson.mockRejectedValueOnce(new Error('연결 끊김'));
    const reading = hook.refreshRound('round-a');
    expect(render(authenticated('store-a', 'token-1')).operationLoading).toBe(false);
    await expect(reading).rejects.toThrow('연결 끊김');
    expect(render(authenticated('store-a', 'token-1')).operationError).toBeNull();
  });

  it('회차를 바꾸는 중에는 읽지 않는다', async () => {
    const hook = render(authenticated('store-a', 'token-1'));
    apiJson.mockReturnValue(new Promise(() => {}));
    void hook.changeStatus('round-a', 'CLOSED');
    await expect(hook.refreshRound('round-a')).resolves.toBeNull();
    expect(apiJson).toHaveBeenCalledTimes(1);
  });
});
