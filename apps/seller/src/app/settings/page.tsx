'use client';

import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { SettingsSections } from './_components/SettingsSections';

export default function SettingsPage() {
  return (
    <PageShell>
      <PageHeader title="설정" sticky={false} />
      <div className="mx-auto max-w-[720px] px-3.5 pt-1 pb-6">
        <div className="flex flex-col gap-3">
          <SettingsSections />
        </div>
      </div>
    </PageShell>
  );
}
