'use client';

import { readRouteParam } from '@greenhub/shared';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/Button';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { DetailPageEditor } from './DetailPageEditor';
import { useDetailPageProduct } from './useDetailPageProduct';

/** 상품의 상세페이지를 채우는 화면. 이름·가격·색상 같은 나머지는 상품 수정 화면이 고친다. */
export default function ProductDetailPagePage() {
  const productId = readRouteParam(useParams().id);
  const router = useRouter();
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? '';
  const token = session?.user.accessToken ?? '';
  const loaded = useDetailPageProduct(storeId, productId, token);

  if (productId && loaded.status === 'ready') {
    return (
      <DetailPageEditor
        storeId={storeId}
        productId={productId}
        token={token}
        product={loaded.product}
        variety={loaded.variety}
        varietyFailed={loaded.varietyFailed}
        onRetryVariety={loaded.retryVariety}
        storeName={loaded.storeName}
        canEditVariety={session?.user.role === 'admin'}
      />
    );
  }
  if (productId && loaded.status === 'loading') return <LoadingState fullPage />;
  return (
    <PageShell>
      <PageHeader title="상세페이지" backHref="/products" containerSize="xl" />
      <div className="mx-auto max-w-[1320px] px-3.5 pt-1">
        {productId && loaded.status === 'error' ? (
          <ErrorState text={loaded.message} onRetry={loaded.retry} />
        ) : (
          <EmptyState
            text="상품을 찾을 수 없어요"
            action={
              <Button
                variant="light"
                className="h-12 rounded-[14px]"
                onClick={() => router.push('/products')}
              >
                상품 목록으로
              </Button>
            }
          />
        )}
      </div>
    </PageShell>
  );
}
