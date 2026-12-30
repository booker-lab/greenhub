import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifySessionResponse, readSession } from './session-read.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.useRealTimers();
});

describe('classifySessionResponse', () => {
  it('사용자가 있으면 세션, 본문이 null이거나 빈 객체일 때만 세션 없음이다', async () => {
    const session = { user: { id: 'u1' }, expires: 'x' };
    expect(await classifySessionResponse(json(session))).toEqual({ kind: 'session', session });
    expect(await classifySessionResponse(json(null))).toEqual({ kind: 'empty' });
    expect(await classifySessionResponse(json({}))).toEqual({ kind: 'empty' });
  });

  it('5xx·읽을 수 없는 본문·비어 있지 않은데 사용자가 없는 응답은 실패다', async () => {
    const responses = [
      json(null, 503),
      new Response('<html>'),
      new Response(''),
      json({ error: 'x' }),
      json({ user: null }),
      json([]),
      json(''),
      json(false),
    ];
    for (const response of responses) {
      expect(await classifySessionResponse(response)).toEqual({ kind: 'failed' });
    }
  });

  it('부른 쪽이 본문을 다시 읽을 수 있다', async () => {
    const response = json(null);
    await classifySessionResponse(response);
    expect(await response.json()).toBeNull();
  });
});

describe('readSession', () => {
  it('세션 조회를 보내 결과를 가른다', async () => {
    const urls: string[] = [];
    const fetchImpl = async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return json(null);
    };
    expect(await readSession(fetchImpl)).toEqual({ kind: 'empty' });
    expect(urls).toEqual(['/api/auth/session']);
  });

  it('네트워크 오류와 시간 초과는 실패다', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await readSession(offline)).toEqual({ kind: 'failed' });

    vi.useFakeTimers();
    const hanging = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const read = readSession(hanging);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await read).toEqual({ kind: 'failed' });
  });
});
