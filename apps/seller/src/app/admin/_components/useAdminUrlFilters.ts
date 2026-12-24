'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { buildFilterUrl } from './urlFilters';

/**
 * 목록 거르기를 주소와 함께 바꾼다. 화면은 바로 바뀌고(날짜 칸 입력이 끊기지 않게 상태로도 둔다),
 * 주소는 브라우저 기록을 쌓지 않고 제자리에서 고친다. 뒤로 가기나 메뉴 링크로 주소가 바뀌면 주소를 따른다.
 * `read`는 화면의 _lib에 있는 고정 함수를 넘긴다(주소 값을 검증해 읽는다).
 */
export function useAdminUrlFilters<T extends Record<string, string>>(
  read: (params: URLSearchParams) => T,
): [T, (patch: Partial<T>) => void] {
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<T>(() => read(new URLSearchParams(searchParams)));

  // 빠르게 두 번 바꾸면 searchParams는 한 박자 늦게 온다. 늘 지금 주소를 읽어 옛 값으로 되돌리지 않는다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: searchParams는 주소가 바뀐 때를 알리는 데만 쓴다
  useEffect(() => {
    setFilters((current) => {
      const next = read(new URLSearchParams(window.location.search));
      return Object.keys(next).every((key) => next[key] === current[key]) ? current : next;
    });
  }, [searchParams, read]);

  const change = (patch: Partial<T>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    window.history.replaceState(
      null,
      '',
      buildFilterUrl(
        window.location.pathname,
        window.location.search,
        next,
        read(new URLSearchParams()),
      ),
    );
  };

  return [filters, change];
}
