'use client';

import type { Product } from '@greenhub/shared';
import { Switch } from '@greenhub/ui/components/switch';
import { ImageOff, Package, Plus } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { ConfirmModal } from '@/components/ConfirmModal';
import { ERROR_TEXT } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { PillTabs } from '@/components/PillTabs';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import {
  resolveStoreProductsFilteredView,
  resolveStoreProductsView,
} from '@/hooks/useStoreProducts.recovery';
import { ApiError, apiJson } from '@/lib/api';
import { Button, ButtonLink } from '../../components/Button';
import { resolveProductDeleteFailure } from './_deleteResult';
import { findRoundsSelling, stopSellingNotice } from './_stopSelling';

type ProductFilter = 'all' | 'active' | 'inactive';

const CATEGORY_LABEL: Record<string, string> = {
  cut_flower: '절화',
  orchid: '난',
  foliage: '관엽',
};

export default function ProductsPage() {
  const { data: session, status: sessionStatus } = useSession();
  const storeId = session?.user.storeId ?? null;
  const { products, loading, error, retry, hasLoaded, isStale } = useStoreProducts(storeId);
  const [filter, setFilter] = useState<ProductFilter>('all');

  const filtered = products.filter((p) => {
    if (filter === 'active') return p.isActive;
    if (filter === 'inactive') return !p.isActive;
    return true;
  });

  const view = resolveStoreProductsView({
    storeId,
    loading,
    error,
    productCount: products.length,
    hasLoaded,
  });
  const listView = resolveStoreProductsFilteredView(view, filtered.length);
  // 초기 로딩·첫 조회 실패 단계에서는 0건 카운트를 확정 수치처럼 노출하지 않는다.
  // 건수를 아직 모르면(불러오는 중·오류) 라벨 뒤에 "…"만 붙이고 숫자는 주지 않는다.
  const countsReady = hasLoaded && !error;
  const tabLabel = (label: string) => (countsReady ? label : `${label} …`);
  const tabCount = (count: number) => (countsReady ? count : undefined);
  const activeCount = products.filter((p) => p.isActive).length;
  const inactiveCount = products.length - activeCount;

  return (
    <PageShell>
      <PageHeader
        title="상품 관리"
        containerSize="lg"
        right={
          <ButtonLink
            render={<Link href="/products/new" />}
            className="h-11 rounded-[14px] px-3.5 text-base"
          >
            + 등록
          </ButtonLink>
        }
      />

      <div className="mx-auto flex max-w-[1140px] flex-col gap-3 px-3.5 pt-1 pb-6">
        <PillTabs<ProductFilter>
          tabs={[
            { key: 'all', label: tabLabel('전체'), count: tabCount(products.length) },
            { key: 'active', label: tabLabel('판매 중'), count: tabCount(activeCount) },
            { key: 'inactive', label: tabLabel('비활성'), count: tabCount(inactiveCount) },
          ]}
          value={filter}
          onChange={setFilter}
          ariaLabel="상품 상태"
        />

        {/* 상품 목록 — error/empty/filter-empty 분리. 첫 조회 실패는 empty로 collapse하지 않는다. */}
        {!storeId && sessionStatus === 'loading' && <LoadingState />}

        {!storeId && sessionStatus !== 'loading' && (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">가게 정보를 확인할 수 없습니다</strong>
                로그인한 판매자 계정의 가게 정보를 확인한 뒤 다시 시도해 주세요.
              </>
            }
          />
        )}

        {!!storeId && listView === 'loading' && <LoadingState />}

        {!!storeId && listView === 'error' && (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">상품을 불러오지 못했습니다</strong>
                {error}
              </>
            }
            onRetry={retry}
            retryLabel="다시 조회"
          />
        )}

        {!!storeId && isStale && (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">최신 상품 정보를 확인하지 못했습니다</strong>
                지난번에 불러온 목록을 보여 드려요. 실제 상태와 다를 수 있으니 바꾸기 전에 다시
                조회해 주세요.
              </>
            }
            onRetry={retry}
            retryLabel="다시 조회"
          />
        )}

        {!!storeId && listView === 'empty' && (
          <EmptyState
            icon={<Package size={48} strokeWidth={1.5} />}
            text="등록된 상품이 없습니다"
            action={
              <ButtonLink render={<Link href="/products/new" />} className="h-12 rounded-[14px]">
                <Plus className="size-4" data-icon="inline-start" />
                상품 등록하기
              </ButtonLink>
            }
          />
        )}

        {!!storeId && listView === 'filter-empty' && (
          <EmptyState text="조건에 맞는 상품이 없습니다" />
        )}

        {!!storeId && (listView === 'list' || listView === 'stale') && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((product) => (
              <ProductCard key={product.id} product={product} storeId={storeId} />
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

function ProductCard({ product, storeId }: { product: Product; storeId: string | null }) {
  const { data: session } = useSession();
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 주문·회차에 쓰여 지울 수 없는 상품 — 판매 중지 버튼으로 유도한다.
  const [inUse, setInUse] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // 판매 예정·판매 중 회차에 든 상품을 판매 중지하기 전에 보이는 안내.
  const [stopNotice, setStopNotice] = useState<ReturnType<typeof stopSellingNotice>>(null);

  async function handleToggleActive() {
    if (!storeId) return;
    if (product.isActive) {
      setToggling(true);
      const token = session?.user.accessToken ?? '';
      const notice = stopSellingNotice(
        await findRoundsSelling((path) => apiJson(path, token), storeId, product.id),
      );
      setToggling(false);
      if (notice) {
        setStopNotice(notice);
        return;
      }
    }
    await changeActive();
  }

  async function changeActive() {
    if (!storeId) return;
    setToggling(true);
    setError(null);
    setInUse(false);
    try {
      await apiJson(
        `/stores/${storeId}/products/${product.id}/active`,
        session?.user.accessToken ?? '',
        { method: 'PATCH', body: JSON.stringify({ isActive: !product.isActive }) },
      );
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '상품 상태 변경에 실패했습니다');
    } finally {
      setToggling(false);
      setStopNotice(null);
    }
  }

  async function handleDelete() {
    if (!storeId) return;
    setDeleting(true);
    setError(null);
    setInUse(false);
    try {
      await apiJson(`/stores/${storeId}/products/${product.id}`, session?.user.accessToken ?? '', {
        method: 'DELETE',
      });
      setConfirmOpen(false);
    } catch (e) {
      const failure = resolveProductDeleteFailure(e, product.isActive);
      setError(failure.message);
      setInUse(failure.inUse);
      // 지울 수 없는 상품이면 확인창을 닫아 카드의 안내와 판매 중지 버튼을 보이게 한다.
      if (failure.inUse) setConfirmOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  const editHref = `/products/${product.id}/edit`;
  const detailPageHref = `/products/${product.id}/detail-page`;

  return (
    <div className="flex flex-col overflow-hidden rounded-card bg-card">
      {/* 사진. 팔지 않는 상품은 흐리게 하고, 글자 칩으로도 알린다. */}
      <div className="relative aspect-[16/10] w-full bg-(--color-surface-muted) sm:aspect-[4/3]">
        {product.images[0] ? (
          <Image
            fill
            src={product.images[0]}
            alt={product.name}
            sizes="(min-width: 1280px) 260px, (min-width: 1024px) 250px, (min-width: 640px) 50vw, 100vw"
            className={`object-cover ${product.isActive ? '' : 'opacity-45 grayscale'}`}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-sm text-muted-foreground">
            <ImageOff className="size-7" strokeWidth={1.5} aria-hidden />
            사진 없음
          </div>
        )}
        <span className="absolute top-3 left-3">
          <StatusChip tone={product.isActive ? 'go' : 'done'}>
            {product.isActive ? '판매 중' : '비활성'}
          </StatusChip>
        </span>
      </div>

      <div className="flex flex-1 flex-col px-[18px] pt-3 pb-2">
        <p className="m-0 text-[17px] leading-[1.4] font-bold break-keep [overflow-wrap:anywhere]">
          {product.name}
        </p>
        <p className="m-0 mt-0.5 text-sm text-muted-foreground">
          {CATEGORY_LABEL[product.category]}
          {product.saleType === 'group' && ' · 공동구매'}
        </p>
        <p className="m-0 mt-1 text-xl font-extrabold tracking-[-0.02em] tabular-nums">
          {product.price.toLocaleString()}원
        </p>
        {error && <p className={`${ERROR_TEXT} mt-1`}>{error}</p>}
        {inUse && product.isActive && (
          <Button
            variant="light"
            className="mt-2 h-11 w-full rounded-[14px]"
            onClick={handleToggleActive}
            disabled={toggling}
            aria-busy={toggling}
          >
            판매 중지
          </Button>
        )}

        <ButtonLink
          render={<Link href={detailPageHref} />}
          variant="light"
          className="mt-2.5 h-11 w-full rounded-[14px]"
        >
          상세페이지 채우기
        </ButtonLink>
        {/* 수정과 삭제를 잘못 누르지 않게 누르는 영역 44px, 간격 16px로 둔다. */}
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <div className="-ml-3 flex items-center gap-4">
            <ButtonLink
              render={<Link href={editHref} />}
              variant="ghost"
              className="h-11 min-w-11 rounded-[14px] px-3 text-(--color-primary-dark)"
            >
              수정
            </ButtonLink>
            <Button
              variant="subtle-destructive"
              className="h-11 min-w-11 rounded-[14px] px-3"
              onClick={() => setConfirmOpen(true)}
              disabled={deleting}
              aria-busy={deleting}
            >
              삭제
            </Button>
          </div>
          {/* 스위치(38×20) 둘레를 눌러도 켜고 끈다: 누르는 영역만 44px로 잡는다. */}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: Base UI Switch가 감싼 label 안에 숨은 checkbox를 그린다. 이름은 Switch의 aria-label이다. */}
          <label className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-end">
            <Switch
              checked={product.isActive}
              onCheckedChange={() => void handleToggleActive()}
              disabled={toggling}
              aria-label={
                product.isActive ? '판매 중 — 클릭하여 비활성' : '비활성 — 클릭하여 판매 중으로'
              }
            />
          </label>
        </div>
      </div>

      <ConfirmModal
        opened={confirmOpen}
        title="상품 삭제"
        message={`"${product.name}" 상품을 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다. 주문·회차에 쓰인 상품은 지울 수 없어요.`}
        confirmLabel="삭제"
        confirmColor="brand"
        loading={deleting}
        onConfirm={handleDelete}
        onClose={() => {
          if (!deleting) setConfirmOpen(false);
        }}
      />
      <ConfirmModal
        opened={stopNotice !== null}
        title={stopNotice?.title ?? ''}
        message={stopNotice?.message ?? ''}
        confirmLabel="판매 중지"
        confirmColor="brand"
        loading={toggling}
        onConfirm={changeActive}
        onClose={() => {
          if (!toggling) setStopNotice(null);
        }}
      />
    </div>
  );
}
