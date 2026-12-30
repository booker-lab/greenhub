'use client';

import {
  type MarketPriceSummary,
  type Product,
  SALE_ROUND_ITEM_NOTE_MAX_LENGTH,
  type SaleRoundDeliveryRegion,
} from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Input } from '@greenhub/ui/components/input';
import { NumberInput } from '@greenhub/ui/components/number-input';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import { Switch } from '@greenhub/ui/components/switch';
import { Copy, Link2, PackagePlus, Trash2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { checkRoundPrice, MARKET_PRICE_SOURCE, roundPriceCheckText } from '@/lib/market-price';
import { ACQUISITION_SOURCE_LABEL } from '../../../lib/acquisition-source';
import { textLength } from '../../../lib/textLength';
import { Button } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import { type ShareChannel, ShareChannelTabs, withShareChannel } from './ShareChannel';

export type NumericValue = number | string;

export interface ItemDraft {
  key: string;
  productId: string;
  name: string;
  roundPrice: NumericValue;
  saleLimitQuantity: NumericValue;
  displayOrder: NumericValue;
  roundNote: string;
}

export interface FormDraft {
  name: string;
  orderOpenAt: string;
  orderCloseAt: string;
  auctionAt: string;
  deliveryStartAt: string;
  deliveryEndAt: string;
  deliveryRegionEnabled: boolean;
  maxDeliveryAddresses: NumericValue;
  maxItemQuantity: NumericValue;
  items: ItemDraft[];
}

export interface CopyFeedback {
  kind: 'success' | 'error';
  message: string;
}

// ① 외형 유지(UI 교체 P4): Mantine Paper·Title·Text·Group·Stack·SimpleGrid·TextInput·NumberInput·Switch·Alert와
// 같은 값을 Tailwind와 @greenhub/ui로 그린다. Text = p(16px·줄 높이 1.55·여백 0), Title order 4 = h4(18px·800·1.45),
// Paper = 흰 바탕·모서리 16(그림자는 ② D2로 걷음, 하위 카드는 --frame 면·모서리 8), SimpleGrid 간격 16px(sm = 48em부터 여러 칸).
const TEXT = 'm-0 p-0 text-base font-normal';
const ROW = 'flex flex-row flex-wrap items-center';
const COLUMN = 'flex flex-col items-stretch justify-start';
// ② 디자인 방향(D2): 흰 카드 안의 하위 카드는 그림자·1px 테두리 대신 --frame 면이다(주문 상세 기록 카드와 같은 규칙).
// 안의 입력칸 선은 유지한다.
const BORDER_PAPER = 'block rounded-[8px] bg-[var(--frame)] p-3';
// 고칠 수 없는 회차의 입력칸은 저장된 값을 읽는 자리다. 꺼진 입력칸 기본 글자(gray-5, 대비 1.75:1) 대신
// 연회색 면 위 보조 글자(4.6:1)로 쓴다(2026-11-19 화면 검수 1장 Q1-A). 저장 중이라 잠긴 입력칸은 기본 모양 그대로다.
export const READ_ONLY_INPUT =
  'disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100';

// Mantine NumberInput 값(숫자 또는 글자)을 @greenhub/ui NumberInput 값(숫자 또는 빈 칸)으로 옮긴다.
function toNumberValue(value: NumericValue): number | '' {
  if (typeof value === 'number') return value;
  if (value.trim() === '') return '';
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : '';
}

export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="block rounded-[16px] bg-card p-4">
      <div className={`${COLUMN} gap-4`}>
        <div>
          <h4 className="m-0 text-[18px] leading-[1.45] font-extrabold">{title}</h4>
          {description && (
            <p
              className={`${TEXT} break-keep`}
              style={{
                marginTop: 4,
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-text-secondary)',
              }}
            >
              {description}
            </p>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

export function ScheduleSection({
  draft,
  busy,
  readOnly = false,
  onChange,
}: {
  draft: FormDraft;
  busy: boolean;
  /** 고칠 수 없는 회차: 입력칸 글자를 읽을 수 있는 대비로 쓴다. */
  readOnly?: boolean;
  onChange: (
    key: 'orderOpenAt' | 'orderCloseAt' | 'auctionAt' | 'deliveryStartAt' | 'deliveryEndAt',
    value: string,
  ) => void;
}) {
  const id = useId();
  return (
    <FormSection
      title="일정"
      description="한국 시간 기준입니다. 주문 시작 → 주문 마감 → 경매 → 배송 시작 → 배송 종료 순서로 맞춰 주세요."
    >
      <div className="grid grid-cols-1 gap-4 min-[48em]:grid-cols-2">
        {(
          [
            ['orderOpenAt', '주문 시작'],
            ['orderCloseAt', '주문 마감'],
            ['auctionAt', '경매 시각'],
            ['deliveryStartAt', '배송 시작'],
            ['deliveryEndAt', '배송 종료'],
          ] as const
        ).map(([key, label]) => (
          <Field key={key}>
            <FieldLabel htmlFor={`${id}-${key}`} required>
              {label}
            </FieldLabel>
            {/* Mantine 입력칸 줄 높이(높이 - 2px = 34px). text-sm 1.45로 두면 날짜 글자가 소수점만큼 어긋난다. */}
            <Input
              id={`${id}-${key}`}
              type="datetime-local"
              className={readOnly ? `leading-[34px] ${READ_ONLY_INPUT}` : 'leading-[34px]'}
              value={draft[key]}
              onChange={(event) => onChange(key, event.currentTarget.value)}
              disabled={busy}
              required
            />
          </Field>
        ))}
      </div>
    </FormSection>
  );
}

export function DeliveryRegionSection({
  region,
  enabled,
  busy,
  onChange,
}: {
  region: SaleRoundDeliveryRegion;
  enabled: boolean;
  busy: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const labelId = useId();
  return (
    <FormSection
      title="배송 지역"
      description="이 회차에서 주문을 받는 지역입니다. 끄면 이 지역 주문을 받지 않습니다."
    >
      <div className="flex flex-row flex-nowrap items-center justify-between gap-4">
        <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
          {region.label}
        </p>
        {/* Mantine Switch sm + 오른쪽 라벨(15px·줄 높이 20px·왼쪽 12px, 잠기면 gray-5). */}
        {/* biome-ignore lint/a11y/noLabelWithoutControl: Base UI Switch가 감싼 label 안에 숨은 checkbox를 그린다(글자를 눌러도 켜고 끈다). 이름은 aria-labelledby로 준다. */}
        <label className="flex [-webkit-tap-highlight-color:transparent]">
          <Switch
            aria-labelledby={labelId}
            checked={enabled}
            onCheckedChange={(checked) => onChange(checked)}
            disabled={busy}
          />
          <span
            id={labelId}
            className={`inline-flex flex-col text-[15px] leading-5 ps-3 ${
              busy ? 'cursor-not-allowed text-ui-gray-5' : 'cursor-pointer'
            }`}
          >
            배송 지역 활성
          </span>
        </label>
      </div>
      {!enabled && (
        <Alert variant="warning" role="alert">
          <AlertTitle>배송 지역 비활성</AlertTitle>
          <AlertDescription>
            저장하면 이 회차에서 해당 지역 주문을 받을 수 없습니다.
          </AlertDescription>
        </Alert>
      )}
    </FormSection>
  );
}

function NumberField({
  label,
  value,
  min,
  thousandSeparator,
  disabled,
  readOnly = false,
  onChange,
}: {
  label: string;
  value: NumericValue;
  min: number;
  thousandSeparator?: string;
  disabled: boolean;
  readOnly?: boolean;
  onChange: (value: NumericValue) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id} required>
        {label}
      </FieldLabel>
      <NumberInput
        id={id}
        withControls
        min={min}
        step={1}
        thousandSeparator={thousandSeparator}
        value={toNumberValue(value)}
        onValueChange={onChange}
        disabled={disabled}
        className={readOnly ? READ_ONLY_INPUT : undefined}
        required
      />
    </Field>
  );
}

export function LimitsSection({
  maxDeliveryAddresses,
  maxItemQuantity,
  busy,
  readOnly = false,
  onChange,
}: {
  maxDeliveryAddresses: NumericValue;
  maxItemQuantity: NumericValue;
  busy: boolean;
  readOnly?: boolean;
  onChange: (key: 'maxDeliveryAddresses' | 'maxItemQuantity', value: NumericValue) => void;
}) {
  return (
    <FormSection title="회차 한도">
      <div className="grid grid-cols-1 gap-4 min-[48em]:grid-cols-2">
        <NumberField
          label="배송지 한도"
          min={1}
          value={maxDeliveryAddresses}
          onChange={(value) => onChange('maxDeliveryAddresses', value)}
          disabled={busy}
          readOnly={readOnly}
        />
        <NumberField
          label="판매 수량 한도"
          min={1}
          value={maxItemQuantity}
          onChange={(value) => onChange('maxItemQuantity', value)}
          disabled={busy}
          readOnly={readOnly}
        />
      </div>
    </FormSection>
  );
}

export function ProductsSection({
  items,
  availableProducts,
  productPrices,
  busy,
  readOnly = false,
  onAdd,
  onRemove,
  onUpdate,
  marketSummaries = {},
}: {
  items: ItemDraft[];
  availableProducts: readonly Product[];
  /** 상품 ID별 상품 기준가(스토어 상품 목록의 price). 목록에 없는 상품은 기준가를 숨긴다. */
  productPrices?: ReadonlyMap<string, number>;
  busy: boolean;
  readOnly?: boolean;
  /** 상품별 경매 시세(연결한 상품만). 회차 가격 옆에 예상 매입가를 보여 준다. */
  marketSummaries?: Readonly<Record<string, MarketPriceSummary | null>>;
  onAdd: (product: Product) => void;
  onRemove: (key: string) => void;
  onUpdate: (
    key: string,
    field: 'roundPrice' | 'saleLimitQuantity' | 'displayOrder' | 'roundNote',
    value: NumericValue,
  ) => void;
}) {
  return (
    <FormSection
      title="회차 상품"
      description="회차 가격과 상품별 판매 한도는 1 이상, 노출 순서는 0부터 숫자로 적어 주세요(작은 숫자가 먼저 보입니다)."
    >
      {items.length === 0 && (
        <Alert variant="warning" role="alert">
          <AlertTitle>선택한 상품이 없습니다</AlertTitle>
          <AlertDescription>
            아래 상품 목록에서 회차에 포함할 상품을 추가해 주세요.
          </AlertDescription>
        </Alert>
      )}
      {items.map((item) => {
        const basePrice = productPrices?.get(item.productId);
        return (
          <div key={item.key} className={BORDER_PAPER}>
            <div className={`${COLUMN} gap-3`}>
              <div className="flex flex-row flex-nowrap items-start justify-between gap-4">
                <div>
                  <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
                    {item.name}
                  </p>
                  {basePrice !== undefined && (
                    <p
                      className={TEXT}
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      상품 기준가 {basePrice.toLocaleString()}원
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="subtle-destructive"
                  onClick={() => onRemove(item.key)}
                  disabled={busy}
                >
                  <Trash2 className="size-3.5" data-icon="inline-start" />
                  제거
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-4 min-[48em]:grid-cols-3">
                <NumberField
                  label="회차 가격"
                  min={1}
                  thousandSeparator=","
                  value={item.roundPrice}
                  onChange={(value) => onUpdate(item.key, 'roundPrice', value)}
                  disabled={busy}
                  readOnly={readOnly}
                />
                <NumberField
                  label="상품별 한도"
                  min={1}
                  value={item.saleLimitQuantity}
                  onChange={(value) => onUpdate(item.key, 'saleLimitQuantity', value)}
                  disabled={busy}
                  readOnly={readOnly}
                />
                <NumberField
                  label="노출 순서"
                  min={0}
                  value={item.displayOrder}
                  onChange={(value) => onUpdate(item.key, 'displayOrder', value)}
                  disabled={busy}
                  readOnly={readOnly}
                />
              </div>
              <RoundNoteField
                value={item.roundNote}
                busy={busy}
                readOnly={readOnly}
                onChange={(value) => onUpdate(item.key, 'roundNote', value)}
              />
              <RoundPriceMarketHint
                roundPrice={item.roundPrice}
                summary={marketSummaries[item.productId]}
              />
            </div>
          </div>
        );
      })}
      {items.some((item) => marketSummaries[item.productId]) && (
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          경매 시세 {MARKET_PRICE_SOURCE}
        </p>
      )}

      <div className={`${COLUMN} gap-2.5`}>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
        >
          추가 가능한 상품
        </p>
        {availableProducts.length === 0 && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            추가할 수 있는 상품이 없습니다. 상품 관리에서 판매 중인 상품을 먼저 등록해 주세요.
          </p>
        )}
        {availableProducts.map((product) => (
          <div
            key={product.id}
            className="flex flex-row flex-nowrap items-center justify-between gap-4"
          >
            <div>
              <div className={`${ROW} justify-start gap-2.5`}>
                <p className={TEXT} style={{ fontSize: 'var(--font-size-sm)' }}>
                  {product.name}
                </p>
                {!product.isActive && <StatusDot tone="done">비활성</StatusDot>}
              </div>
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                상품 기준가 {product.price.toLocaleString()}원
              </p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="light"
              onClick={() => onAdd(product)}
              disabled={busy || !product.isActive}
            >
              <PackagePlus className="size-3.5" data-icon="inline-start" />
              추가
            </Button>
          </div>
        ))}
      </div>
    </FormSection>
  );
}

function LinkRow({
  label,
  url,
  disabled,
  onCopy,
}: {
  label: string;
  url: string | null;
  disabled: boolean;
  onCopy: (url: string, label: string) => Promise<void>;
}) {
  return (
    <div className={BORDER_PAPER}>
      <div className="flex flex-row flex-nowrap items-center justify-between gap-4">
        <div
          className="flex flex-row flex-nowrap items-center justify-start gap-3"
          style={{ minWidth: 0 }}
        >
          <Link2 size={18} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
            >
              {label}
            </p>
            <p
              className={TEXT}
              style={{
                fontSize: 'var(--font-size-sm)',
                color: url ? 'var(--color-text-secondary)' : 'var(--color-text-secondary)',
                wordBreak: 'break-all',
              }}
            >
              {url ?? '아직 공유 링크가 없습니다.'}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="xs"
          variant="light"
          onClick={() => url && void onCopy(url, label)}
          disabled={disabled || !url}
          style={{ flexShrink: 0 }}
        >
          <Copy className="size-3.5" data-icon="inline-start" />
          복사
        </Button>
      </div>
    </div>
  );
}

export function CarrotLinksSection({
  items,
  representativeUrl,
  copyFeedback,
  busy,
  getProductLink,
  onCopy,
}: {
  items: ItemDraft[];
  representativeUrl: string | null;
  copyFeedback: CopyFeedback | null;
  busy: boolean;
  getProductLink: (productId: string) => string | null;
  onCopy: (url: string, label: string) => Promise<void>;
}) {
  const [channel, setChannel] = useState<ShareChannel>('carrot');
  const channelLabel = ACQUISITION_SOURCE_LABEL[channel];
  return (
    <FormSection
      title="공유 링크"
      description="링크를 올릴 곳을 고르고 복사해서 쓰세요. 손님이 어디서 왔는지 주문 상세에 남습니다."
    >
      <ShareChannelTabs value={channel} onChange={setChannel} />
      <div className={`${COLUMN} gap-3`}>
        <LinkRow
          label={`${channelLabel} 대표 링크`}
          url={withShareChannel(representativeUrl, channel)}
          disabled={busy}
          onCopy={onCopy}
        />
        {items.map((item) => (
          <LinkRow
            key={`link:${item.key}`}
            label={`${item.name} 상품 링크`}
            url={withShareChannel(getProductLink(item.productId), channel)}
            disabled={busy}
            onCopy={(url, label) => onCopy(url, `${channelLabel} ${label}`)}
          />
        ))}
      </div>
      {copyFeedback && (
        <Alert
          variant={copyFeedback.kind === 'success' ? 'default' : 'destructive'}
          role={copyFeedback.kind === 'success' ? 'status' : 'alert'}
        >
          <AlertTitle>
            {copyFeedback.kind === 'success' ? '링크 복사 완료' : '링크 복사 실패'}
          </AlertTitle>
          <AlertDescription>{copyFeedback.message}</AlertDescription>
        </Alert>
      )}
    </FormSection>
  );
}

/** 회차 품목 "이번 회차 한마디"(선택). 비워 두면 손님 상세페이지에 이 구역이 나오지 않는다. */
function RoundNoteField({
  value,
  busy,
  readOnly,
  onChange,
}: {
  value: string;
  busy: boolean;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>이번 회차 한마디 (선택)</FieldLabel>
      <Input
        id={id}
        placeholder="예: 이번 회차에는 향이 은은한 꽃만 골라 왔어요"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        disabled={busy}
        className={readOnly ? READ_ONLY_INPUT : undefined}
      />
      <p
        className={TEXT}
        style={{
          fontSize: 'var(--font-size-xs)',
          color: 'var(--color-text-secondary)',
          textAlign: 'right',
        }}
      >
        {textLength(value)} / {SALE_ROUND_ITEM_NOTE_MAX_LENGTH}
      </p>
    </Field>
  );
}

/** 회차 가격과 경매 시세로 낸 예상 매입가 비교. 시세를 연결하지 않은 상품은 아무것도 보이지 않는다. */
function RoundPriceMarketHint({
  roundPrice,
  summary,
}: {
  roundPrice: NumericValue;
  summary: MarketPriceSummary | null | undefined;
}) {
  if (!summary) return null;
  const price = roundPrice === '' ? null : Number(roundPrice);
  const check = checkRoundPrice(price, summary);
  const text =
    roundPriceCheckText(check) ??
    (summary.recent || summary.latest
      ? '회차 가격을 넣으면 예상 매입가와 비교해 드려요.'
      : '아직 이 상품에 맞는 경매 시세가 없어요.');
  return (
    <p
      className={TEXT}
      style={{
        fontSize: 'var(--font-size-sm)',
        color: check.kind === 'below' ? 'var(--color-danger)' : 'var(--color-text-secondary)',
      }}
    >
      경매 시세 · {text}
    </p>
  );
}
