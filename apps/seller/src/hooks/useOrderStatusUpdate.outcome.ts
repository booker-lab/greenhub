import { InvalidApiPathSegmentError } from '@greenhub/shared';
import { SERVER_SAVE_FAILED_MESSAGE } from '../lib/api';
import { classifyAdminCommandError } from './useAdmin.outcome';

/**
 * 판매자 주문 명령(상태 변경·보류·환불·종결)의 결과.
 * 어드민 명령과 같은 구분을 쓴다: 4xx는 거절, 5xx·연결 끊김·시간 초과는 결과 모름.
 */
export type OrderCommandFailure =
  | { kind: 'rejected'; message: string }
  /** reason은 서버가 일부러 담은 한국어 안내(없으면 null). */
  | { kind: 'unknown'; reason: string | null };

export type OrderCommandOutcome = { kind: 'confirmed' } | OrderCommandFailure;

/** 주문 명령의 응답을 기다리는 시간. 넘으면 주문을 다시 읽어 실제 상태를 보인다. */
export const ORDER_COMMAND_TIMEOUT_MS = 40_000;

export const ORDER_COMMAND_UNKNOWN_MESSAGE =
  '처리됐는지 확인하지 못했어요. 지금 상태를 다시 불러왔어요.';
export const ORDER_COMMAND_UNKNOWN_STALE_MESSAGE =
  "처리됐는지 확인하지 못했어요. 지금 상태도 불러오지 못했으니 다시 누르지 말고 '다시 확인'을 눌러 주세요.";

/**
 * 명령을 한 번 보내고 결과를 가른다. 결과를 모르면 같은 명령을 다시 보내지 않고 주문을 다시 읽은 뒤 돌려준다.
 */
export async function settleOrderCommand(
  invoke: () => Promise<unknown>,
  reloadOrder: () => Promise<unknown>,
): Promise<OrderCommandOutcome> {
  try {
    await invoke();
    return { kind: 'confirmed' };
  } catch (error) {
    // 경로 형식이 틀려 보내지 않은 요청은 결과를 모르는 것이 아니다.
    if (error instanceof InvalidApiPathSegmentError) {
      return { kind: 'rejected', message: error.message };
    }
    const classified = classifyAdminCommandError(error);
    if (classified.kind === 'rejected') {
      return { kind: 'rejected', message: classified.message };
    }
    await reloadOrder();
    return { kind: 'unknown', reason: serverReason(error) };
  }
}

/** 5xx에 서버가 일부러 담은 안내만 남긴다. "저장하지 못했어요" 기본 문구는 결과를 모를 때 쓰지 않는다. */
function serverReason(error: unknown): string | null {
  const { status, message } = (error ?? {}) as { status?: unknown; message?: unknown };
  if (typeof status !== 'number' || typeof message !== 'string') return null;
  return message === SERVER_SAVE_FAILED_MESSAGE ? null : message;
}

/** 화면에 보일 문장. orderStale은 주문을 다시 읽지 못했는지다. */
export function describeOrderCommandFailure(
  failure: OrderCommandFailure,
  orderStale: boolean,
): string {
  if (failure.kind === 'rejected') return failure.message;
  const guide = orderStale ? ORDER_COMMAND_UNKNOWN_STALE_MESSAGE : ORDER_COMMAND_UNKNOWN_MESSAGE;
  return failure.reason ? `${failure.reason} ${guide}` : guide;
}
