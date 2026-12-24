import Link from 'next/link';
import type { ReactNode } from 'react';
import { TITLE_STYLE } from '@/components/PageFrame';
import SiteHeader from '@/components/SiteHeader';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';

type LegalDocumentPageProps = {
  children: ReactNode;
  description: string;
  effectiveDate: string;
  title: string;
};

const linkStyle = {
  alignItems: 'center',
  color: 'var(--color-primary-dark)',
  display: 'inline-flex',
  fontWeight: 'var(--fw-bold)',
  minHeight: 'var(--touch-target)',
  textDecoration: 'underline',
  textUnderlineOffset: 3,
} as const;

export default function LegalDocumentPage({
  children,
  description,
  effectiveDate,
  title,
}: LegalDocumentPageProps) {
  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <main
        className="mx-auto max-w-[720px] px-5 pt-3 pc:pt-1"
        style={{ paddingBottom: 'calc(48px + env(safe-area-inset-bottom))' }}
      >
        <Link href="/" style={linkStyle}>
          ← {PUBLIC_BUSINESS_INFO.brand} 홈
        </Link>

        <article style={{ color: 'var(--color-text)', overflowWrap: 'anywhere' }}>
          <header className="mb-8 border-0 border-b border-solid border-border pt-4 pb-6">
            <h1 className="m-0 text-[34px] leading-[1.26] pc:text-[42px]" style={TITLE_STYLE}>
              {title}
            </h1>
            <p className="m-0 mt-3 leading-[1.7]" style={{ color: 'var(--color-text-secondary)' }}>
              {description}
            </p>
            <dl
              style={{
                display: 'grid',
                fontSize: 'var(--font-size-sm)',
                gap: 6,
                gridTemplateColumns: 'max-content minmax(0, 1fr)',
                margin: '18px 0 0',
              }}
            >
              <dt style={{ color: 'var(--color-text-secondary)' }}>운영자</dt>
              <dd style={{ margin: 0 }}>{PUBLIC_BUSINESS_INFO.businessName}</dd>
              <dt style={{ color: 'var(--color-text-secondary)' }}>시행일</dt>
              <dd style={{ margin: 0 }}>{effectiveDate}</dd>
            </dl>
          </header>

          {/* 본문은 16px·줄 높이 1.8이다. 카드 안 소제목(h3)은 본문 크기의 굵은 글씨로 두고, 링크는 브라우저 파랑 대신 초록이다. */}
          <div className="text-base leading-[1.8] [&_a]:text-[var(--color-primary)] [&_a]:underline-offset-3 [&_div>p:last-child]:mb-0 [&_h3]:m-0 [&_h3]:mb-1.5 [&_h3]:text-base [&_h3]:leading-[1.5]">
            {children}
          </div>
        </article>

        <nav
          aria-label="법적 문서"
          style={{
            borderTop: 'var(--border)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px 20px',
            marginTop: 36,
            paddingTop: 18,
          }}
        >
          <Link href="/privacy" style={linkStyle}>
            개인정보처리방침
          </Link>
          <Link href="/terms" style={linkStyle}>
            이용약관
          </Link>
        </nav>
      </main>
    </div>
  );
}
