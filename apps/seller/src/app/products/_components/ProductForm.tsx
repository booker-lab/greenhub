'use client';

import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { useLeaveGuard } from '@/components/useLeaveGuard';
import { useStoreSalesMode } from '@/hooks/useStoreSalesMode';
import { Button } from '../../../components/Button';
import { DetailPackageCard } from './DetailPackageCard';
import { ProductBasicSection } from './ProductBasicSection';
import type { ProductFormProps } from './productForm.types';
import { ProductPricingSection } from './ProductPricingSection';
import TouchSelector from './TouchSelector';
import { useProductForm } from './useProductForm';

export type { ProductFormData, ProductFormProps } from './productForm.types';

// ① 외형 유지(UI 교체 P2b): Mantine Text(p, 16px·줄 높이 1.55·여백 0)·UnstyledButton·Container(sm = 720px) 값.
const TEXT = 'm-0 p-0 text-base font-normal';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';

/** 상품 등록·수정 한 화면. 마법사 단계 이동 없이 모든 구역을 한 번에 보여 주고 한 번에 저장한다. */
export default function ProductForm(props: ProductFormProps) {
  const { mode, storeId, token } = props;
  const router = useRouter();
  const f = useProductForm(props);
  const guard = useLeaveGuard(f.unsaved);
  const salesMode = useStoreSalesMode(storeId, token);

  return (
    <PageShell>
      <PageHeader
        title={mode === 'create' ? '상품 등록' : '상품 수정'}
        onBack={() => guard.leave(() => router.back())}
        right={
          mode === 'create' && (
            <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
              <button
                type="button"
                onClick={f.handleDraftReset}
                className={UNSTYLED_BUTTON}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                초기화
              </button>
              <button
                type="button"
                onClick={f.handleDraftSave}
                className={UNSTYLED_BUTTON}
                style={{
                  fontSize: 'var(--font-size-sm)',
                  fontWeight: 'var(--fw-bold)',
                  color: f.draftSaved ? 'var(--color-primary-dark)' : 'var(--color-text-secondary)',
                }}
              >
                {f.draftSaved ? '저장됨 ✓' : '임시저장'}
              </button>
            </div>
          )
        }
      />

      <div className="mx-auto max-w-[720px] px-4 pt-4 pb-24 break-keep [overflow-wrap:anywhere]">
        <div className="flex flex-col gap-3">
          <DetailPackageCard detailPackage={f.detailPackage} />
          <ProductBasicSection
            storeId={storeId}
            token={token}
            form={f.form}
            set={f.set}
            setAvailableStemTypes={f.setAvailableStemTypes}
            photosUploading={f.photosUploading}
            setPhotosUploading={f.setPhotosUploading}
          />
          <TouchSelector
            value={f.form.selection}
            onChange={(s) => f.set('selection', s)}
            availableStemTypes={f.availableStemTypes}
          />
          <ProductPricingSection
            storeId={storeId}
            token={token}
            form={f.form}
            set={f.set}
            setGroupConfig={f.setGroupConfig}
            salesMode={salesMode}
            pickCriteriaResetToken={f.draftResetCount}
          />
          {f.error && (
            <p
              className={`${TEXT} px-2.5 text-center`}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
            >
              {f.error}
            </p>
          )}
          <div className="mt-2.5 flex flex-row flex-wrap items-center justify-start gap-2.5">
            <Button
              onClick={f.handleSubmit}
              disabled={f.submitting || f.photosUploading}
              size="lg"
              className="flex-1"
              style={{ backgroundColor: 'var(--primary)', fontWeight: 'var(--fw-bold)' }}
            >
              {f.photosUploading
                ? '사진 올리는 중'
                : f.submitting
                  ? '처리 중...'
                  : mode === 'create'
                    ? '등록하기'
                    : '저장하기'}
            </Button>
          </div>
        </div>
      </div>
      {guard.dialog}
    </PageShell>
  );
}
