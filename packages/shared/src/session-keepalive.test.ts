import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidateSessionToken } from './session-authority.js';
import {
  isAccessTokenRefreshOverdue,
  probedAccessToken,
  SESSION_KEEPALIVE_INTERVAL_MS,
  SESSION_KEEPALIVE_RETRY_MAX,
  SESSION_KEEPALIVE_RETRY_MS,
  SESSION_PROBE_TIMEOUT_MS,
  shouldSyncSessionAccessToken,
  startSessionKeepAlive,
} from './session-keepalive.js';

describe('세션 유지', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('다른 쓸 수 있는 토큰일 때만 화면 세션을 갱신한다', () => {
    expect(shouldSyncSessionAccessToken('new', 'old')).toBe(true);
    expect(shouldSyncSessionAccessToken('same', 'same')).toBe(false);
    expect(shouldSyncSessionAccessToken('', 'old')).toBe(false);
    expect(shouldSyncSessionAccessToken(null, 'old')).toBe(false);
    expect(shouldSyncSessionAccessToken(undefined, undefined)).toBe(false);
  });

  it('2분마다 확인하고 새 토큰을 받았을 때만 갱신한다', async () => {
    let current = 'token-1';
    const probe = vi.fn(async () => current);
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => current,
      syncSession: sync,
    });

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS - 1);
    expect(probe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();

    probe.mockResolvedValueOnce('token-2');
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(sync).toHaveBeenCalledTimes(1);
    current = 'token-2';
    stop();
  });

  it('확인이 실패하면 화면 세션은 그대로 두고 회전 유예 안에 세 번까지 더 확인한다', async () => {
    // 마지막 재확인도 서버 회전 유예(60초) 안에 시작한다.
    expect(SESSION_KEEPALIVE_RETRY_MS * SESSION_KEEPALIVE_RETRY_MAX).toBeLessThan(60_000);
    const probe = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('token-new')
      .mockResolvedValue(null);
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: sync,
    });

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenCalledTimes(1);

    // 계속 실패하면 세 번까지만 되풀이하고 다음 주기를 기다린다.
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS - SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(3);
    for (let i = 1; i <= SESSION_KEEPALIVE_RETRY_MAX; i += 1) {
      await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
      expect(probe).toHaveBeenCalledTimes(3 + i);
    }
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 3);
    expect(probe).toHaveBeenCalledTimes(3 + SESSION_KEEPALIVE_RETRY_MAX);
    stop();
  });

  it('확인마다 기한을 다 써도 세 번 모두 회전 유예 안에 시작한다', async () => {
    const startedAt: number[] = [];
    const { stop } = startSessionKeepAlive({
      probeAccessToken: () => {
        startedAt.push(Date.now());
        return new Promise(() => undefined);
      },
      currentAccessToken: () => 'token-old',
      syncSession: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS + 100_000);
    const [first = 0, ...retries] = startedAt;
    expect(retries).toHaveLength(SESSION_KEEPALIVE_RETRY_MAX);
    for (const at of retries) expect(at - first).toBeLessThan(60_000);
    stop();
  });

  it('확인이 실패한 동안 연결이 돌아오면 바로 확인하고, 되찾은 뒤에는 연결 알림에 확인하지 않는다', async () => {
    const listeners = new Set<() => void>();
    const online = async () => {
      for (const listener of listeners) listener();
      await vi.advanceTimersByTimeAsync(0);
    };
    let answer: string | null = 'token-old';
    const probe = vi.fn(async () => answer);
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: sync,
      subscribeOnline: (onOnline) => {
        listeners.add(onOnline);
        return () => listeners.delete(onOnline);
      },
    });
    // 정상일 때는 연결 알림이 와도 확인하지 않는다.
    await online();
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    await online();
    expect(probe).toHaveBeenCalledTimes(1);

    // 재확인을 다 쓴 뒤에도 실패 중이면 연결이 돌아올 때 바로 확인한다.
    answer = null;
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * SESSION_KEEPALIVE_RETRY_MAX);
    expect(probe).toHaveBeenCalledTimes(2 + SESSION_KEEPALIVE_RETRY_MAX);
    answer = 'token-new';
    await online();
    expect(probe).toHaveBeenCalledTimes(3 + SESSION_KEEPALIVE_RETRY_MAX);
    expect(sync).toHaveBeenCalledTimes(1);
    await online();
    expect(probe).toHaveBeenCalledTimes(3 + SESSION_KEEPALIVE_RETRY_MAX);
    stop();
    expect(listeners.size).toBe(0);
  });

  it('따로 넘기지 않으면 브라우저의 연결 알림을 듣고, 멈추면 푼다', async () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    try {
      const probe = vi.fn(async () => null);
      const { stop } = startSessionKeepAlive({
        probeAccessToken: probe,
        currentAccessToken: () => 'token-old',
        syncSession: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
      target.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
      expect(probe).toHaveBeenCalledTimes(2);
      stop();
      target.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
      expect(probe).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('끝나지 않은 확인과 겹쳐 보내지 않고, 기한이 지나면 실패로 보고 다시 확인한다', async () => {
    const probe = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValue('token-new');
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: sync,
    });
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(SESSION_PROBE_TIMEOUT_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  // 서버는 토큰을 바꿨는데 그 응답을 잃으면 Auth.js는 옛 토큰이 든 세션을 정상 응답으로 돌려준다.
  it('갱신할 때가 지난 옛 토큰을 돌려받으면 실패로 보고 회전 유예 안에 되찾는다', async () => {
    vi.setSystemTime(1_000_000_000);
    let cookie: Record<string, unknown> | null = {
      accessToken: 'token-a',
      refreshToken: 'refresh-a',
      accessTokenExpires: Date.now(),
    };
    let rotatedAt: number | null = null;
    const refresh = vi.fn(async (token: Record<string, unknown>) => {
      if (rotatedAt === null) {
        rotatedAt = Date.now();
        return { ...token };
      }
      if (Date.now() - rotatedAt > 60_000) return null;
      return { ...token, accessToken: 'token-b', accessTokenExpires: Date.now() + 55 * 60_000 };
    });
    let current = 'token-a';
    let probing: Promise<unknown> = Promise.resolve();
    const probe = async () => {
      if (!cookie) return null;
      cookie = await revalidateSessionToken(cookie, {
        verify: async () => ({ kind: 'ok' }),
        refresh,
      });
      return probedAccessToken(
        cookie && {
          accessToken: cookie.accessToken as string,
          refreshOverdue: isAccessTokenRefreshOverdue(cookie.accessTokenExpires, Date.now()),
        },
      );
    };
    const { stop } = startSessionKeepAlive({
      probeAccessToken: () => {
        probing = probe();
        return probing;
      },
      currentAccessToken: () => current,
      syncSession: () => {
        current = cookie?.accessToken as string;
      },
    });
    // 토큰 지문 계산(crypto)은 가짜 시계와 무관하므로 확인이 끝날 때까지 따로 기다린다.
    const advance = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await probing;
      await vi.advanceTimersByTimeAsync(0);
    };
    await advance(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(current).toBe('token-a');
    await advance(SESSION_KEEPALIVE_RETRY_MS);
    expect(current).toBe('token-b');
    // 갱신한 뒤에는 토큰이 그대로여도 성공이다(확인을 두 배로 늘리지 않는다).
    await advance(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('화면을 연 세션이 이미 갱신할 때를 넘겼으면 주기를 기다리지 않고 유예 안에 확인하고, 멈추면 하지 않는다', async () => {
    const probe = vi.fn(async () => null);
    const start = (refreshOverdue: boolean) =>
      startSessionKeepAlive({
        probeAccessToken: probe,
        currentAccessToken: () => 'token-a',
        syncSession: vi.fn(),
        refreshOverdue,
      });
    const { stop } = start(true);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 4);
    expect(probe).toHaveBeenCalledTimes(SESSION_KEEPALIVE_RETRY_MAX);
    stop();
    start(true).stop();
    const { stop: stopFresh } = start(false);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 3);
    expect(probe).toHaveBeenCalledTimes(SESSION_KEEPALIVE_RETRY_MAX);
    stopFresh();
  });

  it('멈춘 뒤 도착한 확인 결과로는 갱신하지 않는다', async () => {
    let resolveProbe: (value: unknown) => void = () => undefined;
    const probe = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolveProbe = resolve;
        }),
    );
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: sync,
    });

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    stop();
    resolveProbe('token-new');
    await vi.advanceTimersByTimeAsync(0);
    expect(sync).not.toHaveBeenCalled();
  });

  it('숨은 탭에서는 주기 확인을 건너뛰고 다시 보이면 즉시 1회 확인한다', async () => {
    let hidden = true;
    const listeners = new Set<() => void>();
    const emit = () => {
      for (const listener of listeners) listener();
    };
    const probe = vi.fn(async () => 'token-new');
    const sync = vi.fn();
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: sync,
      isHidden: () => hidden,
      subscribeVisible: (onVisible) => {
        listeners.add(onVisible);
        return () => listeners.delete(onVisible);
      },
    });

    // 숨은 동안에는 여러 주기가 지나도 확인하지 않는다.
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS * 3);
    expect(probe).not.toHaveBeenCalled();

    // 다시 보이면 주기를 기다리지 않고 즉시 1회 확인한다.
    hidden = false;
    emit();
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);

    // 보이는 동안은 주기 확인을 이어 간다.
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(probe).toHaveBeenCalledTimes(2);

    // 멈추면 보이기 리스너를 해제한다.
    stop();
    expect(listeners.size).toBe(0);
  });

  it('보이게 된 순간 확인이 진행 중이면 겹쳐 보내지 않는다', async () => {
    let becomeVisible: () => void = () => undefined;
    const probe = vi.fn(() => new Promise<unknown>(() => undefined));
    const { stop } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-old',
      syncSession: vi.fn(),
      subscribeVisible: (onVisible) => {
        becomeVisible = onVisible;
        return () => undefined;
      },
    });

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    becomeVisible();
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    stop();
  });

  it('갱신할 때가 지난 세션의 토큰은 쓸 토큰으로 보지 않는다', () => {
    expect(isAccessTokenRefreshOverdue(1_000, 1_000)).toBe(true);
    expect(isAccessTokenRefreshOverdue(1_001, 1_000)).toBe(false);
    expect(isAccessTokenRefreshOverdue(undefined, 1_000)).toBe(false);
    expect(probedAccessToken({ accessToken: 'token-a' })).toBe('token-a');
    expect(probedAccessToken({ accessToken: 'token-a', refreshOverdue: true })).toBeNull();
    expect(probedAccessToken(undefined)).toBeNull();
  });

  it('다른 곳이 청한 재확인은 하나로 묶고, 되풀이해 청해도 주기마다 세 번까지다', async () => {
    const probe = vi.fn(async () => null);
    const { stop, requestRecheck } = startSessionKeepAlive({
      probeAccessToken: probe,
      currentAccessToken: () => 'token-a',
      syncSession: vi.fn(),
    });
    requestRecheck();
    requestRecheck();
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i += 1) {
      requestRecheck();
      await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
    }
    expect(probe).toHaveBeenCalledTimes(SESSION_KEEPALIVE_RETRY_MAX);
    stop();
  });
});
