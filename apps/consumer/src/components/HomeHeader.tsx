import { Bell, Search } from 'lucide-react';
import Link from 'next/link';
import HomeCartLink from '@/components/HomeCartLink';
import { isFeatureOn } from '@/lib/features';

// 홈 맨 위 머리(ui-redesign-plan.md §3): 바탕색 위 초록 로고와 알림·장바구니. PC 회차 홈에서는 하단 메뉴 대신
// 여기에 홈·상품·MY를 함께 둔다. 다른 화면에는 쓰지 않는다.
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

export default function HomeHeader() {
  const search = isFeatureOn('plant-search');
  return (
    <>
      <header className="mx-auto flex max-w-[1280px] items-center justify-between py-1.5 pr-2.5 pl-5 home-wide:py-4 home-wide:pr-[46px] home-wide:pl-14">
        <h1
          className="m-0 text-[22px] leading-[1.2] home-wide:text-[26px]"
          style={{
            color: 'var(--color-primary)',
            fontFamily: 'var(--font-brand)',
            fontWeight: 800,
            letterSpacing: '-0.01em',
          }}
        >
          Green Love
        </h1>
        <nav aria-label="바로가기" className="flex items-center home-wide:gap-3">
          {PC_LINKS.map(({ href, label }) => {
            const current = href === '/';
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? 'page' : undefined}
                className="hidden min-h-11 min-w-11 items-center justify-center px-2 no-underline home-wide:inline-flex"
                style={{
                  color: current ? 'var(--color-text)' : 'var(--color-text-secondary)',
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
          <HomeCartLink style={iconLinkStyle} />
        </nav>
      </header>
      {search && (
        // 식물 이름 검색(plant-search): 누르면 검색 화면으로 간다.
        <div className="mx-auto max-w-[1280px] px-5 pb-3 home-wide:px-14">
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
