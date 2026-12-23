import Image from 'next/image';
import type { ReactNode } from 'react';

/** 메뉴가 없는 화면(로그인·초대·로그인 오류)의 가운데 카드. */
export function CenterCard({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-frame px-3.5 py-6">
      <div className="block w-full max-w-[440px] rounded-card bg-card px-6 py-8 break-keep">
        {children}
      </div>
    </main>
  );
}

export function AppIcon() {
  return (
    <Image
      src="/icons/icon-192x192.png"
      alt="그린러브 판매자 앱 아이콘"
      width={72}
      height={72}
      className="block rounded-[20px]"
    />
  );
}

/** 카카오 버튼 색은 카카오 규정 값이라 밝은 화면과 어두운 화면이 같다. */
export const KAKAO_BUTTON =
  'h-[54px] w-full rounded-[16px] bg-[#FEE500] text-[17px] font-extrabold text-[#191919] hover:bg-[#F2DA00]';
