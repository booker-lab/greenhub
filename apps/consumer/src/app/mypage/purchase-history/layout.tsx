import type { Metadata } from 'next';

// 화면 본문이 클라이언트 컴포넌트라 브라우저 제목을 여기서 정한다.
export const metadata: Metadata = { title: '구매한 꽃 | 그린러브' };

export default function PurchaseHistoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
