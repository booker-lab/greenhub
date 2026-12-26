'use client';

import { PRODUCT_PREVIEW_PATH } from '@greenhub/shared';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import Providers from '@/app/providers';
import BottomNav from '@/components/BottomNav';
import OfflineNotice from '@/components/OfflineNotice';

/**
 * 모든 화면의 바깥 틀: 로그인 조회, 오프라인 안내, 하단 메뉴.
 * 판매자 앱 안에 뜨는 미리보기는 아무것도 조회하지 않으므로 이 틀 없이 화면만 그린다.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  if (usePathname() === PRODUCT_PREVIEW_PATH) return <>{children}</>;
  return (
    <Providers>
      {/* 연결 상태는 브라우저에서만 읽는다(요청 헤더를 읽지 않아 정적 렌더링을 유지한다). */}
      <OfflineNotice />
      <main
        style={{
          maxWidth: 'var(--app-frame-width, 430px)',
          margin: '0 auto',
          position: 'relative',
          backgroundColor: 'var(--color-bg)',
          minHeight: '100dvh',
        }}
      >
        {children}
      </main>
      <BottomNav />
    </Providers>
  );
}
