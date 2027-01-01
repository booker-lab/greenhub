'use client';

import { Images } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { ERROR_TEXT, FOOTER_SPACE, FooterBar, MAIN_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { useLeaveGuard } from '@/components/useLeaveGuard';
import { LinkCard } from '@/components/WorkCard';
import { useStoreSalesMode } from '@/hooks/useStoreSalesMode';
import { Button } from '../../../components/Button';
import { DetailPackageCard } from './DetailPackageCard';
import { ProductBasicSection } from './ProductBasicSection';
import { ProductPricingSection } from './ProductPricingSection';
import type { ProductFormProps } from './productForm.types';
import TouchSelector from './TouchSelector';
import { useProductForm } from './useProductForm';

export type { ProductFormData, ProductFormProps } from './productForm.types';

const HEADER_BUTTON =
  'inline-flex min-h-11 cursor-pointer appearance-none items-center rounded-[14px] border-0 bg-transparent px-2.5 text-sm font-bold whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-primary';

/** 상품 등록·수정 한 화면. 마법사 단계 이동 없이 모든 구역을 한 번에 보여 주고 한 번에 저장한다. */
export default function ProductForm(props: ProductFormProps) {
  const { mode, productId, storeId, token } = props;
  const router = useRouter();
  const f = useProductForm(props);
  const salesMode = useStoreSalesMode(storeId, token);
  const isNew = mode === 'create';
  const guard = useLeaveGuard(f.unsaved && !f.submitting);

  return (
    <PageShell>
      <PageHeader
        title={mode === 'create' ? '상품 등록' : '상품 수정'}
        onBack={() => router.back()}
        beforeBack={guard.leave}
        containerSize="lg"
        right={
          isNew && (
            <div className="-mr-2.5 flex shrink-0 items-center">
              <button
                type="button"
                onClick={f.handleDraftReset}
                className={`${HEADER_BUTTON} text-muted-foreground`}
              >
                초기화
              </button>
              <button
                type="button"
                onClick={f.handleDraftSave}
                className={`${HEADER_BUTTON} text-(--color-primary-dark)`}
              >
                {f.draftSaved ? '저장됨 ✓' : '임시저장'}
              </button>
            </div>
          )
        }
      />

      <div
        className={`mx-auto max-w-[1140px] px-3.5 pt-1 break-keep [overflow-wrap:anywhere] ${FOOTER_SPACE}`}
      >
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
          <div className="flex min-w-0 flex-col gap-3">
            {!isNew && productId && (
              <LinkCard
                href={`/products/${encodeURIComponent(productId)}/detail-page`}
                title="상세페이지 채우기"
                description="사진·크기·꽃대·고르는 기준은 여기에서 고쳐요"
                icon={<Images className="size-6" aria-hidden />}
              />
            )}
            <DetailPackageCard detailPackage={f.detailPackage} />
            <ProductBasicSection
              storeId={storeId}
              token={token}
              form={f.form}
              set={f.set}
              setAvailableStemTypes={f.setAvailableStemTypes}
              showPhotos={f.detailFields.photos}
              photosUploading={f.photosUploading}
              setPhotosUploading={f.setPhotosUploading}
            />
            <TouchSelector
              value={f.form.selection}
              onChange={(s) => f.set('selection', s)}
              availableStemTypes={f.availableStemTypes}
              showStemType={f.detailFields.stemType}
            />
          </div>
          <div className="min-w-0">
            <ProductPricingSection
              storeId={storeId}
              token={token}
              form={f.form}
              set={f.set}
              setGroupConfig={f.setGroupConfig}
              salesMode={salesMode}
              pickCriteriaResetToken={f.draftResetCount}
              showPickCriteria={f.detailFields.pickCriteria}
              showSize={f.detailFields.size}
            />
          </div>
        </div>
      </div>

      {/* 저장 버튼과 오류는 어디까지 내려가 있어도 보이게 아래에 고정한다. */}
      <FooterBar>
        {f.error && (
          <p role="alert" className={ERROR_TEXT}>
            {f.error}
          </p>
        )}
        <Button
          onClick={f.handleSubmit}
          disabled={f.submitting || f.photosUploading}
          className={MAIN_BUTTON}
        >
          {f.photosUploading
            ? '사진 올리는 중'
            : f.submitting
              ? '처리 중...'
              : mode === 'create'
                ? '등록하기'
                : '저장하기'}
        </Button>
      </FooterBar>
      {guard.dialog}
    </PageShell>
  );
}
