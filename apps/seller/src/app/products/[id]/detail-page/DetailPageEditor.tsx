'use client';

import type { Product } from '@greenhub/shared';
import Link from 'next/link';
import { useMemo } from 'react';
import { ERROR_TEXT, FOOTER_SPACE, FooterBar, HINT } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { useLeaveGuard } from '@/components/useLeaveGuard';
import { CardLink } from '@/components/WorkCard';
import { useIsWide } from '@/hooks/useIsWide';
import { Button, ButtonLink, LoadingButton } from '../../../../components/Button';
import { DETAIL_SLOT_COUNT, detailFill, emptySlotText } from '../../_components/detailFill';
import { DetailPackageCard } from '../../_components/DetailPackageCard';
import { detailFillProduct, detailPreviewData } from '../../_components/detailPageForm';
import { PickCriteriaSection } from '../../_components/PickCriteriaSection';
import { PhotoSlots } from './PhotoSlots';
import { PreviewDialog, PreviewPhone, usePreviewDialog } from './ProductPreview';
import { SizeCard } from './SizeCard';
import { useDetailPageForm } from './useDetailPageForm';
import { useVariety } from './useDetailPageProduct';
import { VarietyCard } from './VarietyCard';

export function DetailPageEditor({
  storeId,
  productId,
  token,
  product,
  storeName,
  canEditVariety,
}: {
  storeId: string;
  productId: string;
  token: string;
  product: Partial<Product>;
  storeName: string | null;
  canEditVariety: boolean;
}) {
  const f = useDetailPageForm({ storeId, productId, token, product });
  const { form, change, uploading, save, saving, dirty } = f;
  const { variety, varietyFailed, retryVariety } = useVariety(form.varietyId, token);
  const isWide = useIsWide();
  const preview = usePreviewDialog();

  const guard = useLeaveGuard(f.unsaved);
  const fill = detailFill(detailFillProduct(form, product), variety);
  const left = emptySlotText(fill);
  const previewData = useMemo(
    () => detailPreviewData(form, product, variety, storeName),
    [form, product, variety, storeName],
  );
  const editHref = `/products/${encodeURIComponent(productId)}/edit`;

  return (
    <PageShell>
      <PageHeader
        title={`${product.name ?? ''} 상세페이지`}
        backHref="/products"
        beforeBack={guard.leave}
        containerSize="xl"
        right={
          <ButtonLink
            render={<Link href={editHref} />}
            variant="light"
            className="hidden h-11 shrink-0 rounded-[14px] px-3.5 sm:inline-flex"
          >
            상품 정보·가격
          </ButtonLink>
        }
      />
      <div
        className={`mx-auto max-w-[1320px] px-3.5 pt-1 break-keep [overflow-wrap:anywhere] lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:gap-5 ${FOOTER_SPACE}`}
      >
        <div className="flex min-w-0 flex-col gap-3">
          {/* 휴대폰은 제목이 길어 머리글 아래에 둔다. */}
          <div className="flex justify-end sm:hidden">
            <CardLink href={editHref}>상품 정보·가격</CardLink>
          </div>
          <section className="block rounded-card bg-(--todo) p-[18px] text-(--todo-on)">
            <h2 className="m-0 text-[22px] leading-[1.3] font-extrabold tracking-[-0.03em] tabular-nums">
              {DETAIL_SLOT_COUNT}칸 중 {fill.filled}칸을 채웠어요
            </h2>
            <div className="mt-1 text-sm text-(--todo-sub)">
              {left && <p className="m-0">남은 칸: {left}</p>}
              <p className="m-0">빈 칸은 고객에게 보이지 않아요.</p>
            </div>
            <div aria-hidden className="mt-3 flex gap-[5px]">
              {Array.from({ length: DETAIL_SLOT_COUNT }, (_, index) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: 순서만 있는 장식 막대다.
                  key={index}
                  className={`h-1.5 flex-1 rounded-[3px] ${index < fill.filled ? 'bg-(--todo-accent)' : 'bg-white/20'}`}
                />
              ))}
            </div>
          </section>
          <DetailPackageCard detailPackage={f.detailPackage} />
          <PhotoSlots
            storeId={storeId}
            photos={form}
            onChange={f.changePhotos}
            onUploadingChange={f.setUploading}
            disabled={f.detailPackage.step !== null}
          />
          <SizeCard
            size={form.size}
            stemType={form.stemType}
            filled={fill.size}
            onSizeChange={(size) => change({ size })}
            onStemTypeChange={(stemType) => change({ stemType })}
          />
          <PickCriteriaSection
            value={form.pickCriteria}
            onChange={(pickCriteria) => change({ pickCriteria })}
          />
          <VarietyCard
            variety={variety}
            failed={varietyFailed}
            state={fill.variety}
            hasVariety={Boolean(form.varietyId)}
            editHref={editHref}
            canEditVariety={canEditVariety}
            onRetry={retryVariety}
          />
        </div>
        {isWide && (
          <aside
            aria-label="고객 화면 미리보기"
            className="sticky top-[76px] flex h-[calc(100dvh-76px-92px)] flex-col gap-2"
          >
            <p className="m-0 text-sm font-bold">고객 화면 미리보기</p>
            <div className="min-h-0 flex-1">
              <PreviewPhone data={previewData} />
            </div>
          </aside>
        )}
      </div>

      <FooterBar containerClassName="max-w-[1320px]">
        {save.kind === 'error' && (
          <p role="alert" className={ERROR_TEXT}>
            {save.message}
          </p>
        )}
        <div className="flex items-center gap-2.5 lg:justify-end">
          <p role="status" className={`${HINT} hidden lg:block`}>
            {save.kind === 'saved' && !dirty
              ? '저장했어요'
              : dirty
                ? '아직 저장하지 않은 내용이 있어요'
                : ''}
          </p>
          <Button
            type="button"
            variant="light"
            className="h-[54px] shrink-0 rounded-[16px] px-5 lg:hidden"
            onClick={preview.show}
          >
            미리보기
          </Button>
          <LoadingButton
            measured
            type="button"
            className="h-[54px] w-full min-w-0 flex-1 rounded-[16px] text-[17px] font-extrabold lg:w-[360px] lg:flex-none"
            buttonHeight={54}
            loading={saving}
            disabled={saving || uploading || !dirty}
            onClick={() => void f.submit()}
          >
            {uploading
              ? '사진 올리는 중'
              : save.kind === 'saved' && !dirty
                ? '저장했어요'
                : '저장하기'}
          </LoadingButton>
        </div>
      </FooterBar>
      {!isWide && <PreviewDialog open={preview.open} onClose={preview.close} data={previewData} />}
      {guard.dialog}
    </PageShell>
  );
}
