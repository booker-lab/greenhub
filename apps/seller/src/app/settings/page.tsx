'use client';

import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { SETTINGS_GRID, SettingsSections } from './_components/SettingsSections';

export default function SettingsPage() {
  return (
    <PageShell>
      <PageHeader title="가게 설정" sticky={false} containerSize="lg" />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className={SETTINGS_GRID}>
          <SettingsSections />
        </div>
      </div>
    </PageShell>
  );
}
