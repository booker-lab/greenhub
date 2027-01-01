import type { AdminOrderSearchResult } from '@greenhub/shared';
import { formatAdminDate } from '../_components/adminFormat';

export const ORDER_SEARCH_PATH = '/admin/search';

/**
 * 검색 결과 문장. 결과가 없을 때 "없음"(모두 찾아봄)과 "더 오래된 주문은 찾지 않음"(truncated)을 구분한다.
 * 이름·전화·주문번호를 전체로 적으면 서버가 기간과 상관없이 찾으므로, 못 찾은 것은 일부만 맞는 오래된 주문뿐이다.
 */
export function describeSearchResult(
  result: Pick<
    AdminOrderSearchResult,
    'moreMatches' | 'searchedCount' | 'oldestSearchedAt' | 'truncated'
  > & { orders: readonly unknown[] },
): { headline: string; notes: string[] } {
  const found = result.orders.length;
  const notes: string[] = [];
  if (result.moreMatches) {
    notes.push(`맞는 주문이 더 있어 최근 ${found}건만 보입니다. 더 길게 적으면 좁혀집니다.`);
  }
  if (result.truncated) {
    const oldest = formatAdminDate(result.oldestSearchedAt);
    notes.push(
      `최근 주문 ${result.searchedCount}건${oldest ? `(${oldest}까지)` : ''}만 찾아봤고, 더 오래된 주문은 찾지 않았습니다. 이름·전화번호·주문번호를 전체로 적으면 오래된 주문도 찾습니다.`,
    );
  }
  if (found > 0) return { headline: `${found}건${result.moreMatches ? ' 이상' : ''} 찾음`, notes };
  if (result.truncated) return { headline: '최근 주문에는 맞는 주문이 없습니다.', notes };
  return {
    headline: '맞는 주문이 없습니다.',
    notes: [
      result.searchedCount > 0
        ? `주문 ${result.searchedCount}건을 모두 찾아봤습니다.`
        : '이 주문번호로 받은 주문이 없습니다. 번호를 다시 확인해 주세요.',
    ],
  };
}
