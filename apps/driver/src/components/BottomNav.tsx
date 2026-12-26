'use client';

import { usePathname } from 'next/navigation';
import { AppLink } from '@/app/board/_lib/in-place-navigation';
import { text } from './look';

const TABS = [
  {
    href: '/board',
    label: '배송',
    icon: (active: boolean) => (
      <svg
        width="24"
        height="24"
        fill="none"
        stroke={active ? 'var(--driver-soft-ink)' : 'var(--driver-text-muted)'}
        strokeWidth={active ? 2.4 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
    ),
  },
  {
    href: '/map',
    label: '지도',
    icon: (active: boolean) => (
      <svg
        width="24"
        height="24"
        fill="none"
        stroke={active ? 'var(--driver-soft-ink)' : 'var(--driver-text-muted)'}
        strokeWidth={active ? 2.4 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.8 12 21 12 21zM14.5 9.5a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z" />
      </svg>
    ),
  },
  {
    href: '/profile',
    label: '내 정보',
    icon: (active: boolean) => (
      <svg
        width="24"
        height="24"
        fill="none"
        stroke={active ? 'var(--driver-soft-ink)' : 'var(--driver-text-muted)'}
        strokeWidth={active ? 2.4 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
      </svg>
    ),
  },
] as const;

export default function BottomNav() {
  const pathname = usePathname();

  if (pathname === '/login') return null;

  return (
    <nav
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        backgroundColor: 'var(--card)',
        boxShadow: 'var(--driver-bar-shadow)',
        height: 'calc(72px + env(safe-area-inset-bottom))',
        paddingBottom: 'env(safe-area-inset-bottom)',
        display: 'flex',
        justifyContent: 'center',
      }}
    >
      <div style={{ maxWidth: 480, width: '100%', display: 'flex' }}>
        {TABS.map((tab) => {
          const active = pathname.startsWith(tab.href);
          return (
            <AppLink
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className="flex-1 cursor-pointer text-inherit no-underline"
            >
              <div className="flex h-full flex-col items-center justify-center gap-1">
                {tab.icon(active)}
                <p
                  className={text}
                  style={{
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: active ? 'var(--fw-bold)' : 'var(--fw-regular)',
                    color: active ? 'var(--driver-soft-ink)' : 'var(--driver-text-muted)',
                  }}
                >
                  {tab.label}
                </p>
              </div>
            </AppLink>
          );
        })}
      </div>
    </nav>
  );
}
