'use client';

import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { notify } from '@/components/AppToaster';
import ProductForm from '../_components/ProductForm';

export default function NewProductPage() {
  const { data: session } = useSession();
  const router = useRouter();

  return (
    <ProductForm
      mode="create"
      storeId={session?.user.storeId ?? ''}
      token={session?.user.accessToken ?? ''}
      onSuccess={(productId) => {
        if (!productId) {
          router.push('/products');
          return;
        }
        notify({
          title: '상품을 등록했어요',
          message: '이어서 상세페이지의 남은 칸을 채워 주세요. 나중에 채워도 돼요.',
        });
        // 뒤로 가면 빈 등록 화면이 아니라 등록하기 전 화면으로 돌아간다.
        router.replace(`/products/${encodeURIComponent(productId)}/detail-page`);
      }}
    />
  );
}
