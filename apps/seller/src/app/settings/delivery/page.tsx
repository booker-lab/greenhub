'use client';

import { Switch } from '@greenhub/ui/components/switch';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { CARD_BUTTON, ERROR_TEXT, FIELD_INPUT, HINT } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { useResettableTimeout } from '@/hooks/useResettableTimeout';
import { ApiError, apiJson } from '@/lib/api';
import { useStoreDraft } from '@/lib/use-store-draft';
import { Button } from '../../../components/Button';

interface DeliveryConfig {
  directFee: number;
  hubFee: number;
  parcelFee: number;
  freeThresholdDirect: number;
  freeThresholdHub: number;
  freeThresholdParcel: number;
  weatherRestrictionActive: boolean;
}

const DEFAULTS: DeliveryConfig = {
  directFee: 3000,
  hubFee: 1000,
  parcelFee: 4000,
  freeThresholdDirect: 50000,
  freeThresholdHub: 30000,
  freeThresholdParcel: 50000,
  weatherRestrictionActive: false,
};

/** 조회 응답에는 가게 ID와 만든·고친 시각도 있다. 저장할 때 서버가 받는 칸만 남긴다. */
function toConfig(data: Partial<DeliveryConfig>): DeliveryConfig {
  return {
    directFee: data.directFee ?? DEFAULTS.directFee,
    hubFee: data.hubFee ?? DEFAULTS.hubFee,
    parcelFee: data.parcelFee ?? DEFAULTS.parcelFee,
    freeThresholdDirect: data.freeThresholdDirect ?? DEFAULTS.freeThresholdDirect,
    freeThresholdHub: data.freeThresholdHub ?? DEFAULTS.freeThresholdHub,
    freeThresholdParcel: data.freeThresholdParcel ?? DEFAULTS.freeThresholdParcel,
    weatherRestrictionActive: data.weatherRestrictionActive ?? DEFAULTS.weatherRestrictionActive,
  };
}

type FeeField = { label: string; field: keyof DeliveryConfig };
const BASE_FEES: readonly FeeField[] = [
  { label: '직배송', field: 'directFee' },
  { label: '거점 픽업', field: 'hubFee' },
  { label: '택배', field: 'parcelFee' },
];
const FREE_THRESHOLDS: readonly FeeField[] = [
  { label: '직배송', field: 'freeThresholdDirect' },
  { label: '거점 픽업', field: 'freeThresholdHub' },
  { label: '택배', field: 'freeThresholdParcel' },
];

/** 배송 방법별 금액 세 칸. */
function FeeCard({
  title,
  step,
  fields,
  config,
  onChange,
}: {
  title: string;
  step: number;
  fields: readonly FeeField[];
  config: DeliveryConfig;
  onChange: (field: keyof DeliveryConfig, value: string) => void;
}) {
  return (
    <WorkCard title={title}>
      <div className="mt-3 flex flex-col gap-3">
        {fields.map(({ label, field }) => (
          <div key={field} className="flex items-center gap-3">
            <span className="w-[76px] shrink-0 text-sm font-bold">{label}</span>
            <input
              type="number"
              min="0"
              step={step}
              aria-label={`${label} ${title}`}
              value={config[field] as number}
              onChange={(e) => onChange(field, e.target.value)}
              className={`${FIELD_INPUT} min-w-0 flex-1 border border-solid border-input bg-background text-right text-foreground tabular-nums`}
            />
            <span className="shrink-0 text-sm text-muted-foreground">원</span>
          </div>
        ))}
      </div>
    </WorkCard>
  );
}

export default function DeliverySettingsPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedResetTimer = useResettableTimeout();
  const [error, setError] = useState('');

  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;
  // 소유자 확인 경로: 관리자가 가게를 치워 손님 화면에서 숨겨도 판매자 본인은 설정을 본다.
  const {
    draft: config,
    failed,
    setDraft: setConfig,
    reload,
  } = useStoreDraft(storeId, token, '/delivery-config/owner', toConfig);

  function handleNum(field: keyof DeliveryConfig, value: string) {
    const num = parseInt(value, 10);
    if (!Number.isNaN(num) && num >= 0) setConfig((prev) => ({ ...prev, [field]: num }));
  }

  async function handleSave() {
    if (!storeId || !token || !config) return;
    setSaving(true);
    setError('');
    try {
      await apiJson(`/stores/${storeId}/delivery-config`, token, {
        method: 'PATCH',
        body: JSON.stringify(config),
      });
      setSaved(true);
      savedResetTimer.schedule(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '저장에 실패했습니다');
    } finally {
      setSaving(false);
    }
  }

  if (!config) {
    return (
      <PageShell>
        <PageHeader title="배송비 설정" onBack={() => router.back()} containerSize="lg" />
        <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
          {failed ? (
            <ErrorState
              text="배송비 설정을 불러오지 못했어요"
              onRetry={reload}
              retryLabel="다시 불러오기"
            />
          ) : (
            <LoadingState />
          )}
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      {/* 머리는 다른 화면과 같은 부품을 쓴다. 뒤로는 이전 화면이다. */}
      <PageHeader title="배송비 설정" onBack={() => router.back()} containerSize="lg" />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
          <FeeCard
            title="기본 배송비"
            step={500}
            fields={BASE_FEES}
            config={config}
            onChange={handleNum}
          />
          <FeeCard
            title="무료 배송 기준금액"
            step={1000}
            fields={FREE_THRESHOLDS}
            config={config}
            onChange={handleNum}
          />

          {/* 기상 제한 토글 */}
          <WorkCard>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="m-0 text-[17px] leading-[1.5] font-bold">기상 제한 배송</h2>
                <p className={HINT}>악천후 시 배송 제한 활성화</p>
              </div>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: Base UI Switch가 감싼 label 안에 숨은 checkbox를 그린다. 이름은 Switch의 aria-label이다. */}
              <label className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-end">
                <Switch
                  aria-label="기상 제한 배송"
                  checked={config.weatherRestrictionActive}
                  onCheckedChange={(checked) =>
                    setConfig((prev) => ({ ...prev, weatherRestrictionActive: checked }))
                  }
                />
              </label>
            </div>
          </WorkCard>

          <div className="flex flex-col gap-2.5">
            {error && (
              <p role="alert" className={ERROR_TEXT}>
                {error}
              </p>
            )}
            <Button onClick={handleSave} disabled={saving} className={CARD_BUTTON}>
              {saving ? '저장 중...' : saved ? '저장 완료!' : '저장'}
            </Button>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
