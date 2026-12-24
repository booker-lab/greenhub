'use client';

import dynamic from 'next/dynamic';

const OrderDetailClient = dynamic(() => import('./_client'), {
  ssr: false,
  loading: () => (
    <div
      // PC에서 화면이 뜨기 전후로 폭과 하단 메뉴가 바뀌지 않게 한다.
      data-pc-layout="wide"
      style={{ padding: '60px 24px', textAlign: 'center', color: 'var(--color-text-secondary)' }}
    >
      로딩 중...
    </div>
  ),
});

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <OrderDetailClient params={params} />;
}
