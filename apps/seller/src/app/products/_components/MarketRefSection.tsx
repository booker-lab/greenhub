'use client';

import { FLOWER_MARKET_GUBN_LABELS, FLOWER_MARKET_GUBNS } from '@greenhub/shared';
import { Autocomplete } from '@greenhub/ui/components/autocomplete';
import { Input } from '@greenhub/ui/components/input';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { useId } from 'react';
import { FIELD_INPUT, HINT } from '@/components/form-parts';
import { useMarketCatalog, useMarketLookup } from '@/hooks/useMarketPrices';
import {
  MARKET_PRICE_SOURCE,
  type MarketRefForm,
  marketLookupQuery,
  marketSummaryLines,
  marketUnitLabel,
} from '@/lib/market-price';
import { Field, FieldDescription, FieldLabel } from '../../../components/Field';
import { FieldCard } from './FormPrimitives';

const GUBN_OPTIONS = [
  { value: '', label: '연결 안 함' },
  ...FLOWER_MARKET_GUBNS.map((gubn) => ({
    value: String(gubn),
    label: FLOWER_MARKET_GUBN_LABELS[gubn],
  })),
];

/**
 * 상품이 따를 경매 시세(aT 화훼공판장 경락가격). 손님에게는 보이지 않는다.
 * 이름은 수집된 목록에서 고르거나, 아직 수집 전이면 경매 이름 그대로 적는다.
 */
export function MarketRefSection({
  storeId,
  token,
  value,
  onChange,
}: {
  storeId: string;
  token: string;
  value: MarketRefForm;
  onChange: (next: MarketRefForm) => void;
}) {
  const unitsId = useId();
  const catalog = useMarketCatalog(storeId, token, value.flowerGubn);
  const lookup = useMarketLookup(storeId, token, marketLookupQuery(value));
  const set = (patch: Partial<MarketRefForm>) => onChange({ ...value, ...patch });

  const pumNames = catalog?.items.map((item) => item.pumName) ?? [];
  const goodNames =
    catalog?.items.find((item) => item.pumName === value.pumName.trim())?.goodNames ?? [];
  const unit = marketUnitLabel(value.flowerGubn);

  return (
    <FieldCard label="경매 시세 연결 (판매자만 보여요)">
      <div className="flex flex-col gap-3">
        <p className={HINT}>
          연결하면 회차 가격을 정할 때와 구매 목록에서 최근 경락가로 예상 매입가를 보여 줘요.
        </p>
        <NativeSelect
          aria-label="경매 부류"
          data={GUBN_OPTIONS}
          value={value.flowerGubn}
          onChange={(event) =>
            set({
              flowerGubn: event.currentTarget.value as MarketRefForm['flowerGubn'],
              pumName: '',
              goodName: '',
              grade: '',
            })
          }
          size="md"
          className={FIELD_INPUT}
        />
        {value.flowerGubn !== '' && (
          <>
            <Autocomplete
              aria-label="경매 품목"
              placeholder="품목 (예: 호접란)"
              items={pumNames}
              value={value.pumName}
              onValueChange={(pumName) => set({ pumName, goodName: '', grade: '' })}
              className={FIELD_INPUT}
            />
            <Autocomplete
              aria-label="경매 품종"
              placeholder="품종 (비우면 품목 전체)"
              items={goodNames}
              value={value.goodName}
              onValueChange={(goodName) => set({ goodName, grade: '' })}
              className={FIELD_INPUT}
            />
            <Autocomplete
              aria-label="경매 등급"
              placeholder="등급 (비우면 전체 등급)"
              items={lookup.summary?.grades ?? []}
              value={value.grade}
              onValueChange={(grade) => set({ grade })}
              className={FIELD_INPUT}
            />
            <Field>
              <FieldLabel
                htmlFor={unitsId}
              >{`상품 1개에 드는 경매 단위 수 (1${unit} 기준)`}</FieldLabel>
              <FieldDescription>
                {unit === '속' ? '예: 꽃다발 하나에 2속이 들면 2' : '예: 화분 하나에 1분이면 1'}
              </FieldDescription>
              <Input
                id={unitsId}
                inputMode="decimal"
                value={value.unitsPerItem}
                onChange={(event) => set({ unitsPerItem: event.currentTarget.value })}
                size="md"
                className={FIELD_INPUT}
              />
            </Field>
            {lookup.summary &&
              marketSummaryLines(lookup.summary).map((line) => (
                <p key={line} className="m-0 text-sm break-keep tabular-nums">
                  {line}
                </p>
              ))}
            {lookup.summary && <p className={HINT}>{MARKET_PRICE_SOURCE}</p>}
            {lookup.error && <p className={HINT}>{lookup.error}</p>}
            {catalog && catalog.items.length === 0 && (
              <p className={HINT}>
                아직 수집된 경매 이름이 없어요. 경매 이름을 그대로 적어 두면 수집 뒤에 시세가
                보여요.
              </p>
            )}
          </>
        )}
      </div>
    </FieldCard>
  );
}
