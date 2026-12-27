import type { Metadata } from 'next';
import NotFoundScreen from '@/components/NotFoundScreen';

export const metadata: Metadata = {
  title: '페이지를 찾을 수 없어요',
};

// 이 화면이 쓰는 부품은 모든 화면이 함께 받는다. 머리·버튼을 여기서 바로 쓰면 Next가 같은 부품이 든 홈의 코드를 그 부품의
// 파일로 골라 상품·장바구니·결제에도 싣는다. 그래서 화면 전체를 클라이언트 부품 하나로 둔다.
export default function NotFound() {
  return <NotFoundScreen />;
}
