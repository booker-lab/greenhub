import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_READ_TIMEOUT_MS,
  ApiConnectionError,
  ApiError,
  apiErrorMessage,
  apiJson,
  CONNECTION_UNSTABLE_MESSAGE,
  SERVER_LOAD_FAILED_MESSAGE,
  SERVER_SAVE_FAILED_MESSAGE,
  WRITE_RESULT_UNKNOWN_MESSAGE,
} from './api';

vi.mock('@/lib/api-base-url', () => ({ getApiBaseUrl: () => 'http://api.test' }));

describe('apiErrorMessage', () => {
  it('5xx 영문 기본 문구는 저장 실패 한국어 안내로 바꾼다', () => {
    expect(apiErrorMessage(500, 'Internal server error', 'POST')).toBe(SERVER_SAVE_FAILED_MESSAGE);
    expect(apiErrorMessage(502, 'Bad Gateway', 'patch')).toBe(SERVER_SAVE_FAILED_MESSAGE);
    expect(SERVER_SAVE_FAILED_MESSAGE).toBe(
      '서버에서 문제가 생겨 저장하지 못했어요. 입력은 그대로 있어요. 잠시 뒤 다시 시도해 주세요.',
    );
  });

  it('조회(GET) 실패는 불러오기 실패 안내를 쓴다', () => {
    expect(apiErrorMessage(500, 'Internal server error')).toBe(SERVER_LOAD_FAILED_MESSAGE);
    expect(apiErrorMessage(500, 'Internal server error', 'GET')).toBe(SERVER_LOAD_FAILED_MESSAGE);
  });

  it('본문 메시지가 없으면 상태와 상관없이 한국어 안내를 쓴다', () => {
    expect(apiErrorMessage(500, undefined, 'POST')).toBe(SERVER_SAVE_FAILED_MESSAGE);
    expect(apiErrorMessage(404, undefined, 'PATCH')).toBe(SERVER_SAVE_FAILED_MESSAGE);
    expect(apiErrorMessage(400, '   ', 'POST')).toBe(SERVER_SAVE_FAILED_MESSAGE);
  });

  it('4xx 서버 메시지는 그대로 둔다', () => {
    expect(apiErrorMessage(400, '상품명을 입력해 주세요.', 'POST')).toBe('상품명을 입력해 주세요.');
    expect(apiErrorMessage(409, 'Conflict', 'POST')).toBe('Conflict');
    // 입력 검증 실패는 배열로 온다(예전 Error 생성자와 같은 이어 붙임)
    expect(
      apiErrorMessage(400, ['price must be a number', 'name should not be empty'], 'POST'),
    ).toBe('price must be a number,name should not be empty');
  });

  it('5xx라도 서버가 일부러 담은 한국어 안내는 살린다', () => {
    expect(apiErrorMessage(503, '잠시 사람이 몰렸어요. 다시 시도해 주세요.', 'POST')).toBe(
      '잠시 사람이 몰렸어요. 다시 시도해 주세요.',
    );
  });
});

describe('apiJson 실패 응답', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(status: number, body: unknown) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        body === undefined
          ? new Response(null, { status })
          : new Response(JSON.stringify(body), {
              status,
              headers: { 'Content-Type': 'application/json' },
            }),
      ),
    );
  }

  async function caught(promise: Promise<unknown>): Promise<ApiError> {
    try {
      await promise;
    } catch (e) {
      if (e instanceof ApiError) return e;
      throw e;
    }
    throw new Error('ApiError가 던져지지 않았어요');
  }

  it('500 "Internal server error"는 상태를 보존한 채 한국어 안내로 던진다', async () => {
    stubFetch(500, { statusCode: 500, message: 'Internal server error' });
    const error = await caught(apiJson('/stores/s1/products', 't', { method: 'POST', body: '{}' }));
    expect(error.status).toBe(500);
    expect(error.message).toBe(SERVER_SAVE_FAILED_MESSAGE);
    expect(error.message).not.toContain('Internal server error');
  });

  it('본문이 없는 5xx도 한국어 안내로 던진다', async () => {
    stubFetch(504, undefined);
    const error = await caught(apiJson('/stores/s1/products', 't'));
    expect(error.status).toBe(504);
    expect(error.message).toBe(SERVER_LOAD_FAILED_MESSAGE);
  });

  it('4xx 한국어 메시지는 그대로 던진다', async () => {
    stubFetch(400, { statusCode: 400, message: '판매 마감 시간이 지났어요.' });
    const error = await caught(apiJson('/sale-rounds/r1', 't', { method: 'PATCH', body: '{}' }));
    expect(error.status).toBe(400);
    expect(error.message).toBe('판매 마감 시간이 지났어요.');
  });
});

describe('응답을 받지 못한 요청', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error('실패하지 않았어요');
      },
      (error: unknown) => error,
    );

  it('연결이 끊기면 브라우저 영어 문구 대신 한국어로 알린다(조회와 처리를 구분)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const read = await failure(apiJson('/x', 't'));
    const write = await failure(apiJson('/x', 't', { method: 'PATCH' }));
    expect(read).toBeInstanceOf(ApiConnectionError);
    expect(read).toMatchObject({ message: CONNECTION_UNSTABLE_MESSAGE });
    expect(write).toMatchObject({ message: WRITE_RESULT_UNKNOWN_MESSAGE });
    // 상태 코드가 없어야 "거절"이 아니라 "결과 모름"으로 분류된다.
    expect(write).not.toHaveProperty('status');
  });

  it('시간 안에 응답이 없으면 멈춘다', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const error = await failure(apiJson('/x', 't', { method: 'POST', timeoutMs: 5 }));
    expect(error).toMatchObject({ message: WRITE_RESULT_UNKNOWN_MESSAGE });
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('timeoutMs');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('[]')));
    await apiJson('/x', 't');
    expect(timeout.mock.calls).toEqual([[5], [API_READ_TIMEOUT_MS]]);
  });

  it('조회 본문을 받다 끊기면 빈 결과로 속이지 않고, 처리된 요청은 성공으로 둔다', async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start: (controller) => controller.error(new TypeError('terminated')),
        }),
      );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => broken()),
    );
    expect(await failure(apiJson('/x', 't'))).toBeInstanceOf(ApiConnectionError);
    await expect(apiJson('/x', 't', { method: 'PATCH' })).resolves.toEqual({});
  });

  it.each([
    ['비었으면', ''],
    ['깨졌으면', '{"caps":['],
  ])('조회 본문이 %s 읽기 실패로 던지고, 저장 요청은 성공으로 둔다', async (_label, body) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body)),
    );
    expect(await failure(apiJson('/x', 't'))).toMatchObject({
      name: 'ApiConnectionError',
      message: CONNECTION_UNSTABLE_MESSAGE,
    });
    await expect(apiJson('/x', 't', { method: 'PATCH' })).resolves.toEqual({});
  });

  it('값이 없으면 빈 본문을 주는 조회는 null로 읽고, 깨진 본문은 그대로 실패다', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(''));
    vi.stubGlobal('fetch', fetchMock);
    await expect(apiJson('/x', 't', { nullable: true })).resolves.toBeNull();
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('nullable');
    fetchMock.mockResolvedValue(new Response('{"a":'));
    expect(await failure(apiJson('/x', 't', { nullable: true }))).toBeInstanceOf(
      ApiConnectionError,
    );
  });

  it('부른 쪽이 멈춘 요청은 원래 오류를 그대로 던진다', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        throw init.signal?.reason;
      }),
    );
    expect(await failure(apiJson('/x', 't', { signal: controller.signal }))).toMatchObject({
      name: 'AbortError',
    });
  });
});
