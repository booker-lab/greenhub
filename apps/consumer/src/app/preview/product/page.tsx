import type { Metadata } from 'next';
import ProductPreview from './ProductPreview';

// 판매자 앱이 iframe으로 여는 상품 상세 미리보기(product-registration-restructure-plan.md §6 Q96).
// 다른 사이트의 틀에 넣는 것은 next.config.ts가 이 경로에서만 판매자 앱에 허용한다.
export const metadata: Metadata = {
  title: '상품 상세 미리보기',
  robots: { index: false, follow: false },
  // 손님 앱을 설치하는 화면이 아니다.
  manifest: null,
  appleWebApp: null,
};

export default function ProductPreviewPage() {
  return <ProductPreview />;
}
