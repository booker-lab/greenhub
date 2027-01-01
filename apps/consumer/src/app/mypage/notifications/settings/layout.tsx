import type { Metadata } from 'next';

// 화면 본문이 클라이언트 컴포넌트라 브라우저 제목을 여기서 정한다.
export const metadata: Metadata = { title: '마케팅 알림 설정 | 그린러브' };

export default function NotificationSettingsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
