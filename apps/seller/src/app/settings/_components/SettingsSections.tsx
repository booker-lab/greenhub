'use client';

import { ColorSchemeSetting } from '@greenhub/ui/components/color-scheme-setting';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import type { ReactNode } from 'react';
import { useStoreSalesMode } from '@/hooks/useStoreSalesMode';
import { ADMIN_HOME_PATH } from '@/lib/admin-landing';
import { isFeatureOn } from '@/lib/features';
import { logout } from '@/lib/logout';
import { benchmarkSettingsLinks, operationSettingsFor } from '../settings-links';

const ROW =
  'flex min-h-[52px] w-full cursor-pointer appearance-none items-center justify-between gap-3 border-0 border-solid border-(--color-border) bg-transparent px-[18px] py-3 text-start text-base text-foreground no-underline outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&:not(:first-child)]:border-t';

/** 묶음 카드 배치. 휴대폰은 한 줄, PC는 두 줄로 흘려 놓는다. */
export const SETTINGS_GRID = 'columns-1 gap-3 lg:columns-2 lg:gap-5 *:mb-3 *:break-inside-avoid';

/** 이름 붙은 메뉴 묶음 카드. */
function SectionCard({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="block overflow-hidden rounded-card bg-card pt-3.5 pb-1.5">
      <h2 className="m-0 px-[18px] pb-1 text-sm font-bold text-muted-foreground">{label}</h2>
      <div>{children}</div>
    </section>
  );
}

function LinkRow({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={ROW}>
      {label}
      <ChevronRight size={18} className="shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

export function SettingsLinkSection({
  label,
  links,
}: {
  label: string;
  links: ReadonlyArray<{ href: string; label: string }>;
}) {
  return (
    <SectionCard label={label}>
      {links.map(({ href, label: name }) => (
        <LinkRow key={href} href={href} label={name} />
      ))}
    </SectionCard>
  );
}

/** 설정 화면(PC 왼쪽 메뉴)과 더보기 화면(휴대폰)이 함께 쓰는 메뉴 묶음. */
export function SettingsSections() {
  const { data: session } = useSession();
  // 겸직 계정(어드민 + 자기 store 보유)만 관리자 콘솔 진입 노출 (#CL-52)
  const isDualRole = session?.user.role === 'admin' && !!session.user.storeId;
  // 회차 판매 가게에는 적용되지 않는 예전 방식 메뉴(배송비·배송 슬롯·거점)를 숨기려고 판매 방식을 확인한다.
  const salesMode = useStoreSalesMode(session?.user.storeId, session?.user.accessToken);
  const benchmarkLinks = benchmarkSettingsLinks(isFeatureOn);

  return (
    <>
      <SectionCard label="계정">
        <LinkRow href="/onboarding" label="사업자 프로필 수정" />
        <button type="button" onClick={() => void logout()} className={ROW}>
          로그아웃
        </button>
      </SectionCard>

      {isDualRole && (
        <SettingsLinkSection
          label="관리자"
          links={[{ href: ADMIN_HOME_PATH, label: '관리자 콘솔로 이동' }]}
        />
      )}

      {operationSettingsFor(salesMode).map((section) => (
        <SettingsLinkSection key={section.label} {...section} />
      ))}

      {benchmarkLinks.length > 0 && (
        <SettingsLinkSection label="고객 관리" links={benchmarkLinks} />
      )}

      <SectionCard label="정보">
        {/* 화면 모드(시스템/밝게/어둡게, design-direction.md §9.3) */}
        <ColorSchemeSetting className="px-[18px] py-2" />
        <div className="flex min-h-[52px] items-center justify-between gap-4 border-0 border-t border-solid border-(--color-border) px-[18px] py-3">
          <span>앱 버전</span>
          <span className="text-muted-foreground tabular-nums">0.1.0</span>
        </div>
      </SectionCard>
    </>
  );
}
