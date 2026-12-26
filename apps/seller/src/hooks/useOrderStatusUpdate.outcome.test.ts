import { InvalidApiPathSegmentError } from '@greenhub/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiConnectionError, ApiError, SERVER_SAVE_FAILED_MESSAGE } from '../lib/api';
import { describeOrderCommandFailure, settleOrderCommand } from './useOrderStatusUpdate.outcome';

vi.mock('@/lib/api-base-url', () => ({ getApiBaseUrl: () => 'http://api.test' }));

async function settle(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  const reload = vi.fn().mockResolvedValue(undefined);
  const outcome = await settleOrderCommand(invoke, reload);
  expect(invoke).toHaveBeenCalledTimes(1);
  return { outcome, reloads: reload.mock.calls.length };
}

describe('판매자 주문 명령의 결과', () => {
  it('성공하면 다시 읽지 않고 확정으로 돌려준다(재조회는 부른 쪽이 한다)', async () => {
    const reload = vi.fn();
    await expect(settleOrderCommand(async () => ({}), reload)).resolves.toEqual({
      kind: 'confirmed',
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it('서버가 거절하면 이유를 그대로 보이고 다시 읽지 않는다', async () => {
    const { outcome, reloads } = await settle(new ApiError(409, '주문 상태가 변경되었습니다.'));
    expect(outcome).toEqual({ kind: 'rejected', message: '주문 상태가 변경되었습니다.' });
    expect(reloads).toBe(0);
  });

  it('보내지 않은 요청은 결과를 모르는 것으로 보지 않는다', async () => {
    const { outcome, reloads } = await settle(new InvalidApiPathSegmentError());
    expect(outcome.kind).toBe('rejected');
    expect(reloads).toBe(0);
  });

  it.each([
    ['연결 끊김', new ApiConnectionError('PATCH', new TypeError('Failed to fetch'))],
    ['서버 오류', new ApiError(500, SERVER_SAVE_FAILED_MESSAGE)],
  ])('%s이면 한 번만 보내고 주문을 다시 읽어 한국어로 알린다', async (_name, error) => {
    const { outcome, reloads } = await settle(error);
    expect(reloads).toBe(1);
    if (outcome.kind !== 'unknown') throw new Error(outcome.kind);
    expect(describeOrderCommandFailure(outcome, false)).toBe(
      '처리됐는지 확인하지 못했어요. 지금 상태를 다시 불러왔어요.',
    );
    const stale = describeOrderCommandFailure(outcome, true);
    expect(stale).toContain('지금 상태도 불러오지 못했으니');
    expect(stale).not.toContain('다시 불러왔어요');
  });

  it('서버가 일부러 담은 5xx 안내는 살린다', async () => {
    const { outcome } = await settle(new ApiError(503, '환불을 확인하고 있어요.'));
    if (outcome.kind !== 'unknown') throw new Error(outcome.kind);
    expect(describeOrderCommandFailure(outcome, false)).toBe(
      '환불을 확인하고 있어요. 처리됐는지 확인하지 못했어요. 지금 상태를 다시 불러왔어요.',
    );
  });
});
