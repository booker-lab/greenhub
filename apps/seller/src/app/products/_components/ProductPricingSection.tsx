'use client';

import type { SalesMode } from '@greenhub/shared';
import { NumberInput } from '@greenhub/ui/components/number-input';
import { useId } from 'react';
import { FIELD_INPUT } from '@/components/form-parts';
import { WorkCard } from '@/components/WorkCard';
import { useOptionStocks } from '@/hooks/useOptionStocks';
import { isFeatureOn } from '@/lib/features';
import { showsGroupBuyChoice } from '@/lib/sales-mode';
import { Field, FieldLabel } from '../../../components/Field';
import { ChoiceRow, FieldBlock } from './FormPrimitives';
import GroupConfigSection from './GroupConfigSection';
import { MarketRefSection } from './MarketRefSection';
import { PickCriteriaSection } from './PickCriteriaSection';
import { ProductExtrasSection } from './ProductExtrasSection';
import { DELIVERY_SIZES, type GroupConfigForm, type ProductFormData } from './productForm.types';

interface ProductPricingSectionProps {
  storeId: string;
  token: string;
  form: ProductFormData;
  set: <K extends keyof ProductFormData>(key: K, value: ProductFormData[K]) => void;
  setGroupConfig: <K extends keyof GroupConfigForm>(key: K, value: GroupConfigForm[K]) => void;
  salesMode: SalesMode | undefined;
  pickCriteriaResetToken?: number;
  /** 고르는 기준과 크기는 상세페이지 화면이 고친다. 수정 화면은 파일로 채웠을 때만 보인다. */
  showPickCriteria: boolean;
  showSize: boolean;
}

/** 상품 등록·수정 한 화면의 가격·배송·판매 방식과 추가 정보 구역. */
export function ProductPricingSection({
  storeId,
  token,
  form,
  set,
  setGroupConfig,
  salesMode,
  pickCriteriaResetToken,
  showPickCriteria,
  showSize,
}: ProductPricingSectionProps) {
  const optionStocks = useOptionStocks(storeId, token, isFeatureOn('option-sheet'));
  const priceId = useId();
  return (
    <div className="flex flex-col gap-3">
      <WorkCard title="가격·배송">
        <div className="mt-3 flex flex-col gap-4">
          {/* 값이 들어가도 무슨 칸인지 보이게 이름을 둔다(placeholder는 E2E가 찾는 값이라 그대로다). */}
          <Field>
            <FieldLabel htmlFor={priceId}>가격</FieldLabel>
            <NumberInput
              id={priceId}
              placeholder="가격"
              // 금액은 숫자 뒤에 "원"을 붙인다(design-standard, 2026-11-21 결정).
              rightSection={<span className="text-sm text-muted-foreground">원</span>}
              thousandSeparator=","
              min={0}
              max={100_000_000}
              value={form.price === '' ? '' : Number(form.price)}
              onValueChange={(val) => set('price', val === '' ? '' : String(val))}
              className={`${FIELD_INPUT} pe-10 text-xl font-bold tabular-nums`}
            />
          </Field>
          <FieldBlock label="배송 사이즈">
            <ChoiceRow
              options={DELIVERY_SIZES}
              value={form.deliverySize}
              onChange={(v) => set('deliverySize', v)}
            />
          </FieldBlock>
          {/* 공동구매는 예전 판매 방식 가게 전용 — 회차 판매 가게에는 판매 방식 선택을 숨긴다. */}
          {showsGroupBuyChoice(salesMode, form.saleType) && (
            <FieldBlock label="판매 방식">
              <div className="flex flex-row flex-wrap items-center justify-start gap-x-8">
                {(['normal', 'group'] as const).map((type) => (
                  <label key={type} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="saleType"
                      checked={form.saleType === type}
                      onChange={() => set('saleType', type)}
                      className="m-0 size-5"
                      style={{ accentColor: 'var(--brand)' }}
                    />
                    {type === 'normal' ? '일반 판매' : '공동구매'}
                  </label>
                ))}
              </div>
              <GroupConfigSection
                visible={form.saleType === 'group'}
                config={form.groupConfig}
                setGroupConfig={setGroupConfig}
              />
            </FieldBlock>
          )}
        </div>
      </WorkCard>
      {showPickCriteria && (
        <PickCriteriaSection
          value={form.pickCriteria}
          onChange={(next) => set('pickCriteria', next)}
          resetToken={pickCriteriaResetToken}
        />
      )}
      <MarketRefSection
        storeId={storeId}
        token={token}
        value={form.marketRef}
        onChange={(next) => set('marketRef', next)}
      />
      <ProductExtrasSection
        extras={form.extras}
        category={form.category}
        onChange={(next) => set('extras', next)}
        optionStocks={optionStocks.stocks}
        optionStocksError={optionStocks.error}
        showSize={showSize}
      />
    </div>
  );
}
