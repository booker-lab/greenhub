import { Bell, Search } from 'lucide-react';
import Link from 'next/link';
import SiteCartLink from '@/components/SiteCartLink';
import { isFeatureOn } from '@/lib/features';

// 새 손님 화면의 공용 머리(ui-redesign-plan.md §3): 바탕색 위 초록 로고와 알림·장바구니. PC 넓은 화면(data-pc-layout="wide")
// 에서는 하단 메뉴 대신 여기에 홈·상품·MY를 함께 둔다. 로고는 홈에서만 화면 제목(h1)이고 다른 화면에서는 홈 링크다.
const iconLinkStyle = {
  alignItems: 'center',
  color: 'var(--color-text)',
  display: 'inline-flex',
  height: 'var(--touch-target)',
  justifyContent: 'center',
  width: 'var(--touch-target)',
} as const;

const PC_LINKS = [
  { href: '/', label: '홈' },
  { href: '/category', label: '상품' },
  { href: '/mypage', label: 'MY' },
] as const;

const LOGO_STYLE = {
  color: 'var(--color-primary)',
  fontFamily: 'var(--font-brand)',
  fontWeight: 800,
  letterSpacing: '-0.01em',
} as const;

/** current: 지금 화면의 메뉴 주소. 메뉴에 없는 화면(상품 상세 등)은 비운다. */
export default function SiteHeader({ current }: { current?: (typeof PC_LINKS)[number]['href'] }) {
  const search = current === '/' && isFeatureOn('plant-search');
  const logoClassName = 'm-0 text-[22px] leading-[1.2] pc:text-[26px]';
  return (
    <>
      <header className="mx-auto flex max-w-[1280px] items-center justify-between py-1.5 pr-2.5 pl-5 pc:py-4 pc:pr-[46px] pc:pl-14">
        {current === '/' ? (
          <h1 className={logoClassName} style={LOGO_STYLE}>
            Green Love
          </h1>
        ) : (
          <Link
            href="/"
            className={`${logoClassName} flex min-h-11 items-center no-underline`}
            style={LOGO_STYLE}
          >
            Green Love
          </Link>
        )}
        <nav aria-label="바로가기" className="flex items-center pc:gap-3">
          {PC_LINKS.map(({ href, label }) => {
            const active = href === current;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className="hidden min-h-11 min-w-11 items-center justify-center px-2 no-underline pc:inline-flex"
                style={{
                  color: active ? 'var(--color-text)' : 'var(--color-text-secondary)',
                  fontWeight: 'var(--fw-bold)',
                }}
              >
                {label}
              </Link>
            );
          })}
          <Link href="/mypage/notifications" aria-label="알림" style={iconLinkStyle}>
            <Bell size={24} strokeWidth={1.9} aria-hidden />
          </Link>
          <SiteCartLink style={iconLinkStyle} />
        </nav>
      </header>
      {search && (
        // 식물 이름 검색(plant-search): 누르면 검색 화면으로 간다.
        <div className="mx-auto max-w-[1280px] px-5 pb-3 pc:px-14">
          <Link
            href="/search"
            aria-label="꽃 이름으로 찾기"
            style={{
              alignItems: 'center',
              background: 'var(--color-surface)',
              border: '1px solid var(--input)',
              borderRadius: 'var(--radius)',
              color: 'var(--color-text-secondary)',
              display: 'flex',
              fontSize: 'var(--font-size-sm)',
              gap: 8,
              minHeight: 'var(--touch-target)',
              padding: '0 16px',
              textDecoration: 'none',
            }}
          >
            <Search size={18} aria-hidden />꽃 이름으로 찾기 (호접란, 팔레놉시스…)
          </Link>
        </div>
      )}
    </>
  );
}
