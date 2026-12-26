'use client';

import { readRouteParam } from '@greenhub/shared';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useMemo } from 'react';
import { Button } from '@/components/Button';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { marketRefFormFromProduct } from '@/lib/market-price';
import type { ProductFormData } from '../../_components/ProductForm';
import ProductForm from '../../_components/ProductForm';
import { extrasFromProduct } from '../../_components/productExtras';
import { selectionFromProduct } from '../../_components/TouchSelector';
import { useOwnerProduct } from '../useOwnerProduct';

// Firestore Timestamp | ISO string → YYYY-MM-DD
function toISODate(value: unknown): Date | null {
  if (!value) return null;
  if (typeof value === 'string') return new Date(value);
  if (typeof value === 'object' && value !== null && 'seconds' in value)
    return new Date((value as { seconds: number }).seconds * 1000);
  return null;
}

// datetime-local 입력용: "YYYY-MM-DDTHH:mm" (로컬 시간)
function toDateTimeLocalStr(value: unknown): string {
  const d = toISODate(value);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// date 입력용: "YYYY-MM-DD" (로컬 날짜)
function toDateStr(value: unknown): string {
  const d = toISODate(value);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 저장된 상품을 수정 폼의 값으로 바꾼다. 사진·고르는 기준·크기·꽃대는 상세페이지 화면이 고치므로 읽지도 보내지도 않는다. */
// biome-ignore lint/suspicious/noExplicitAny: 공동구매 값은 저장된 때에 따라 Timestamp나 문자열이라 타입이 하나가 아니다.
function toFormData(data: any): Partial<ProductFormData> {
  const mapped: Partial<ProductFormData> = {
    name: data.name ?? '',
    category: data.category ?? 'cut_flower',
    deliverySize: data.deliverySize ?? 'small',
    price: String(data.price ?? ''),
    saleType: data.saleType ?? 'normal',
    varietyId: data.varietyId ?? '',
    selection: selectionFromProduct(data),
    extras: extrasFromProduct(data),
    marketRef: marketRefFormFromProduct(data.marketRef),
  };
  if (data.groupConfig) {
    mapped.groupConfig = {
      minQuantity: String(data.groupConfig.minQuantity ?? ''),
      targetQuantity: String(data.groupConfig.targetQuantity ?? ''),
      maxPerPerson: String(data.groupConfig.maxPerPerson ?? ''),
      recruitDeadline: toDateTimeLocalStr(data.groupConfig.recruitDeadline),
      groupDeliveryDate: toDateStr(data.groupConfig.groupDeliveryDate),
      groupDeliveryMethod: data.groupConfig.groupDeliveryMethod ?? 'direct',
    };
  }
  return mapped;
}

export default function EditProductPage() {
  const params = useParams();
  const router = useRouter();
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 요청하지 않고 "찾을 수 없음"을 보여 준다.
  const productId = readRouteParam(params.id);
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? '';
  const token = session?.user.accessToken ?? '';

  const { state, retry } = useOwnerProduct(storeId, productId, token);
  // 고치는 동안 같은 값을 쓰도록 읽은 상품이 바뀔 때만 다시 만든다.
  const initialData = useMemo(
    () => (state.status === 'ready' ? toFormData(state.product) : null),
    [state],
  );

  if (productId && state.status === 'error') {
    return (
      <PageShell>
        <PageHeader title="상품 수정" onBack={() => router.back()} containerSize="lg" />
        <div className="mx-auto max-w-[1140px] px-3.5 pt-1">
          <ErrorState text={state.message} onRetry={retry} />
        </div>
      </PageShell>
    );
  }

  if (!productId || state.status === 'not-found') {
    return (
      <PageShell>
        <PageHeader title="상품 수정" onBack={() => router.back()} containerSize="lg" />
        <EmptyState
          text="상품을 찾을 수 없습니다"
          action={
            <Button variant="light" className="h-12 rounded-[14px]" onClick={() => router.back()}>
              돌아가기
            </Button>
          }
        />
      </PageShell>
    );
  }

  if (!initialData) {
    return <LoadingState fullPage />;
  }

  return (
    <ProductForm
      mode="edit"
      productId={productId}
      storeId={storeId}
      token={token}
      initialData={initialData}
      onSuccess={() => router.push('/products')}
    />
  );
}
