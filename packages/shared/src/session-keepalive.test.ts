import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidateSessionToken } from './session-authority.js';
import {
  isAccessTokenRefreshOverdue,
  probedAccessToken,
  SESSION_KEEPALIVE_INTERVAL_MS,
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

  it('확인이 실패하면 화면 세션은 그대로 두고 20초 뒤 한 번만 더 확인한다', async () => {
    // 확인 기한과 다시 확인할 때까지의 시간을 더해도 서버 회전 유예(60초) 안이다.
    expect(SESSION_PROBE_TIMEOUT_MS + SESSION_KEEPALIVE_RETRY_MS).toBeLessThan(60_000);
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

    // 다시 한 확인도 실패하면 더 되풀이하지 않고 다음 주기를 기다린다.
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_INTERVAL_MS - SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS);
    expect(probe).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 3);
    expect(probe).toHaveBeenCalledTimes(4);
    stop();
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
    await vi.advanceTimersByTimeAsync(SESSION_PROBE_TIMEOUT_MS + SESSION_KEEPALIVE_RETRY_MS - 1);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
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

  it('화면을 연 세션이 이미 갱신할 때를 넘겼으면 주기를 기다리지 않고 한 번 확인하고, 멈추면 하지 않는다', async () => {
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
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 3);
    expect(probe).toHaveBeenCalledTimes(1);
    stop();
    start(true).stop();
    const { stop: stopFresh } = start(false);
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 3);
    expect(probe).toHaveBeenCalledTimes(1);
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

  it('다른 곳이 청한 재확인은 한 번으로 묶고, 되풀이해 청해도 주기마다 한 번뿐이다', async () => {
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
    requestRecheck();
    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_MS * 2);
    expect(probe).toHaveBeenCalledTimes(1);
    stop();
  });
});
