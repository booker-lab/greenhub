import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OrchidDrawing } from '@/components/ProductPhoto';
import SiteHeader from '@/components/SiteHeader';
import { shouldShowEmailLoginForm } from './_email-login-visibility';
import { LoginForm } from './_form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: '로그인 | 그린러브' };

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const showCredentials = shouldShowEmailLoginForm(process.env, await searchParams);

  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      {/* 하단 메뉴를 뺀 화면 높이의 가운데에 둔다. */}
      <div className="mx-auto flex min-h-[calc(100dvh-var(--bottom-nav-height,64px))] max-w-[440px] items-center px-5 py-8 pc:py-5 pc:min-h-[calc(100dvh-160px)]">
        <div className="flex w-full flex-col items-stretch justify-start gap-7 pc:gap-5">
          <div className="flex flex-col items-center justify-start">
            <div
              aria-hidden
              className="mb-6 flex h-[150px] w-[118px] pc:mb-4 pc:h-[116px] items-center justify-center rounded-(--photo-radius) bg-[var(--color-apricot)]"
            >
              <OrchidDrawing className="w-[84px]" />
            </div>
            <h1
              className="m-0 text-center text-[42px] leading-[1.2]"
              style={{
                fontFamily: 'var(--font-brand)',
                color: 'var(--color-primary)',
                fontWeight: 800,
                letterSpacing: '-0.01em',
              }}
            >
              Green Love
            </h1>
            <p
              className="m-0 text-sm"
              style={{ color: 'var(--color-primary)', fontWeight: 'var(--fw-bold)' }}
            >
              그린러브
            </p>
            <p
              className="m-0 mt-3 text-center text-[19px] leading-[1.5]"
              style={{
                color: 'var(--color-text)',
                fontFamily: 'var(--font-title)',
                fontWeight: 'var(--fw-bold)',
                letterSpacing: '-0.03em',
              }}
            >
              월요일 아침 경매, 화요일 아침 문 앞 도착
            </p>
          </div>
          <Suspense fallback={<div style={{ height: 240 }} />}>
            <LoginForm showCredentials={showCredentials} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
