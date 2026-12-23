'use client';

import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { SettingsLinkSection, SettingsSections } from '../settings/_components/SettingsSections';
import { MORE_ROUND_LINKS } from './more-links';

/** 휴대폰 하단 메뉴의 더보기. 하단에 없는 회차 화면과 가게 설정을 한 번에 연다(ui-redesign-plan.md §2 Q14). */
export default function MorePage() {
  return (
    <PageShell>
      <PageHeader title="더보기" sticky={false} />
      <div className="mx-auto max-w-[720px] px-3.5 pt-1 pb-6">
        <div className="flex flex-col gap-3">
          <SettingsLinkSection label="판매 회차" links={MORE_ROUND_LINKS} />
          <SettingsSections />
        </div>
      </div>
    </PageShell>
  );
}
