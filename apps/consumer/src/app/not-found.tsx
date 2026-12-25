import { SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ButtonLink } from '@/components/Button';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import { TITLE_STYLE } from '@/components/PageFrame';
import SiteHeader from '@/components/SiteHeader';

export const metadata: Metadata = {
  title: '페이지를 찾을 수 없어요',
};

// 없는 주소나 내려간 상품으로 들어왔을 때 Next 기본(영어) 404 대신 보여주는 안내 화면
export default function NotFound() {
  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="mx-auto flex max-w-[600px] flex-col items-center px-5 py-16 text-center pc:py-24">
        <EmptyStateIcon icon={SearchX} />
        <h1 className="m-0 mt-5 text-[26px] leading-[1.35] pc:text-[34px]" style={TITLE_STYLE}>
          페이지를 찾을 수 없어요
        </h1>
        <p className="m-0 mt-2" style={{ color: 'var(--color-text-secondary)' }}>
          판매가 끝난 상품이거나 주소가 바뀌었을 수 있어요.
          <br />
          홈에서 이번 주 상품을 확인해 주세요.
        </p>
        <ButtonLink render={<Link href="/" />} className="mt-7 min-h-14 px-8 text-[17px]">
          홈으로 가기
        </ButtonLink>
      </div>
    </div>
  );
}
