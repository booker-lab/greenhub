'use client';

import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import {
  SETTINGS_GRID,
  SettingsLinkSection,
  SettingsSections,
} from '../settings/_components/SettingsSections';
import { MORE_ROUND_LINKS } from './more-links';

/** 휴대폰 하단 메뉴의 더보기. 하단에 없는 회차 화면과 가게 설정을 한 번에 연다(ui-redesign-plan.md §2 Q14). */
export default function MorePage() {
  return (
    <PageShell>
      <PageHeader title="더보기" sticky={false} containerSize="lg" />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className={SETTINGS_GRID}>
          <SettingsLinkSection label="판매 회차" links={MORE_ROUND_LINKS} />
          <SettingsSections />
        </div>
      </div>
    </PageShell>
  );
}
