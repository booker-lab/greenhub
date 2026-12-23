'use client';

import { InputSection, inputClassName } from '@greenhub/ui/components/input';
import { cn } from '@greenhub/ui/lib/utils';
import { Search, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, ButtonLabel, ButtonLink } from '@/components/Button';
import ProductRequestBox from '@/components/benchmark/ProductRequestBox';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import ProductCard from '@/components/ProductCard';
import SiteHeader from '@/components/SiteHeader';
import { useProducts } from '@/hooks/useProducts';
import { matchesPlantQuery } from '@/lib/benchmark-format';
import { isFeatureOn } from '@/lib/features';
import {
  buildSearchHref,
  normalizeSearchQuery,
  readSearchQuery,
  SEARCH_URL_SYNC_DELAY_MS,
} from '@/lib/nav-search-query';

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const EMPTY_STACK = 'flex flex-col items-center justify-start gap-4 py-16';
const QUERY_STYLE = { fontWeight: 'var(--fw-bold)', color: 'var(--color-text)' } as const;
// 지우기(✕) 버튼: 눌리는 영역 44×44px(design-standard §4). 입력칸 오른쪽 칸도 같은 폭으로 둔다.
const CLEAR_BUTTON =
  'flex size-11 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-base leading-none';

// 검색어는 주소의 ?q=와 맞춘다. 결과에서 상세로 갔다가 뒤로 오거나 /search?q=호접란 링크로 들어와도
// 검색어와 결과가 남는다. useSearchParams는 정적 화면에서 Suspense 경계가 있어야 하므로(Next 16)
// 경계 밖 첫 HTML에는 빈 검색어 화면을 두고, 브라우저에서 주소의 검색어로 그린다.
export default function SearchPage() {
  return (
    <Suspense fallback={<SearchView urlQuery="" />}>
      <SearchFromUrl />
    </Suspense>
  );
}

function SearchFromUrl() {
  const searchParams = useSearchParams();
  return <SearchView urlQuery={readSearchQuery(searchParams)} />;
}

function SearchView({ urlQuery }: { urlQuery: string }) {
  const [query, setQuery] = useState(urlQuery);
  const { products, loading, error, refetch } = useProducts();

  // 마지막으로 주소에 맞춘 검색어. 주소가 밖에서 바뀌면(링크·앞뒤 이동) 입력을 그 값으로 바꾼다.
  const syncedQueryRef = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery === syncedQueryRef.current) return;
    syncedQueryRef.current = urlQuery;
    setQuery(urlQuery);
  }, [urlQuery]);

  // 주소를 지금 검색어로 맞춘다. 기록을 쌓지 않고 서버도 다시 부르지 않도록 History API의
  // replaceState를 쓴다(Next 라우터가 useSearchParams와 맞춰 준다).
  const syncUrl = useCallback(() => {
    const next = normalizeSearchQuery(query);
    if (next === syncedQueryRef.current) return;
    syncedQueryRef.current = next;
    window.history.replaceState(null, '', buildSearchHref(next, window.location.search));
  }, [query]);

  // 입력할 때마다가 아니라 입력이 잠깐 멈추면 맞춘다.
  useEffect(() => {
    const timer = window.setTimeout(syncUrl, SEARCH_URL_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [syncUrl]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // 식물 이름 검색(plant-search): 별칭·학명과 상품 별칭(aliases)까지 본다.
    if (isFeatureOn('plant-search')) {
      return products.filter((p) =>
        matchesPlantQuery(q, [p.name, p.description, p.content?.headline, ...(p.aliases ?? [])]),
      );
    }
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q),
    );
  }, [query, products]);

  const hasQuery = query.trim().length > 0;

  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="mx-auto max-w-[720px] px-5 pb-10 pc:max-w-[1280px] pc:px-14 pc:pb-14">
        {/* 화면 제목: 보이는 제목 자리는 검색창이 대신하므로 화면 읽기용으로만 둔다(다른 화면처럼 h1 하나). */}
        <h1 className="sr-only">상품 검색</h1>
        {/* 검색창 */}
        <div className="sticky top-0 z-10 -mx-5 bg-background px-5 pt-4 pb-3 pc:static pc:mx-0 pc:max-w-[600px] pc:px-0 pc:pt-5">
          <div className="relative">
            <InputSection side="left" className="pointer-events-auto w-12">
              <Search size={20} strokeWidth={1.9} />
            </InputSection>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isFeatureOn('plant-search') ? '꽃 이름·별칭으로 찾기' : '상품명을 검색하세요'
              }
              // 검색어를 들고 들어오면(뒤로 오기·?q= 링크) 자판이 결과를 가리지 않게 자동 초점을 주지 않는다.
              // biome-ignore lint/a11y/noAutofocus: 검색하러 온 화면이라 바로 입력할 수 있게 한다.
              autoFocus={!urlQuery}
              data-slot="input"
              className={cn(
                inputClassName,
                'h-[52px] rounded-[4px] bg-card ps-12 text-base',
                query && 'pe-12',
              )}
            />
            {query ? (
              <InputSection side="right" className="pointer-events-auto w-12">
                <button
                  type="button"
                  className={CLEAR_BUTTON}
                  style={{ color: 'var(--color-text-secondary)' }}
                  onClick={() => setQuery('')}
                  aria-label="검색어 지우기"
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </InputSection>
            ) : null}
          </div>
        </div>

        {/* 결과 영역: 입력 직후 결과를 누르면 상세로 가기 전에 주소부터 맞춘다. */}
        <div className="pt-3" onClickCapture={syncUrl}>
          {loading && (
            <p className="m-0 py-12 text-center" style={SECONDARY}>
              불러오는 중...
            </p>
          )}

          {!loading && error && (
            <div className="flex flex-col items-center justify-start gap-3 py-12" role="alert">
              <p className="m-0 text-center" style={SECONDARY}>
                {error}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={refetch}
                data-testid="products-retry"
              >
                다시 시도
              </Button>
            </div>
          )}

          {!loading && !error && !hasQuery && (
            <div className={EMPTY_STACK}>
              <EmptyStateIcon icon={Search} />
              <p className="m-0" style={SECONDARY}>
                찾고 싶은 상품을 검색해보세요.
              </p>
            </div>
          )}

          {/* 조회 실패 중에는 결과 없음을 함께 쓰지 않는다(위 오류 안내와 "다시 시도"만 보인다). */}
          {!loading && !error && hasQuery && filtered.length === 0 && (
            <div className={EMPTY_STACK}>
              <EmptyStateIcon icon={SearchX} />
              <p className="m-0 text-center" style={SECONDARY}>
                <span style={QUERY_STYLE}>"{query}"</span>에 맞는 상품이 없어요.
                <br />
                다른 이름으로 찾아보거나 전체 상품을 둘러보세요.
              </p>
              {/* 다음 행동: 기능 토글과 관계없이 늘 하나는 있다(상품 요청 상자는 product-request가 켜진 가게만). */}
              <ButtonLink render={<Link href="/category" />} size="md" variant="secondary">
                <ButtonLabel>상품 둘러보기</ButtonLabel>
              </ButtonLink>
              {isFeatureOn('product-request') && (
                <div className="mt-4 w-full">
                  <ProductRequestBox
                    key={query}
                    storeId={products[0]?.storeId ?? null}
                    initialText={query.trim()}
                  />
                </div>
              )}
            </div>
          )}

          {!loading && hasQuery && filtered.length > 0 && (
            <>
              <p className="m-0 mb-4" style={SECONDARY}>
                <span style={QUERY_STYLE}>"{query}"</span> 검색 결과 {filtered.length}개
              </p>
              <div className="grid grid-cols-2 gap-x-3.5 gap-y-[26px] pc:grid-cols-4 pc:gap-x-6">
                {filtered.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
