'use client';

import {
  type MarketPriceSummary,
  type Product,
  SALE_ROUND_ITEM_NOTE_MAX_LENGTH,
  type SaleRoundDeliveryRegion,
  type SaleRoundItem,
  type SaleRoundSchedule,
} from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Input } from '@greenhub/ui/components/input';
import { NumberInput } from '@greenhub/ui/components/number-input';
import { Switch } from '@greenhub/ui/components/switch';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  ImageOff,
  PackagePlus,
  Trash2,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { type ReactNode, useId, useState } from 'react';
import { checkRoundPrice, MARKET_PRICE_SOURCE, roundPriceCheckText } from '@/lib/market-price';
import { Button } from '../../../components/Button';
import { CloseTime } from '../../../components/CloseTime';
import { Field, FieldLabel } from '../../../components/Field';
import { DATE_INPUT, FIELD_INPUT, HINT, INNER_BOX, InfoList } from '../../../components/form-parts';
import { StatusChip } from '../../../components/StatusChip';
import { WorkCard } from '../../../components/WorkCard';
import { ACQUISITION_SOURCE_LABEL } from '../../../lib/acquisition-source';
import { holidayNotice } from '../../../lib/holidays';
import { textLength } from '../../../lib/textLength';
import { formatDayTime, midnightText } from '../../../lib/today-stage';
import { parseKstDateTimeInput, perCustomerLimit } from './RoundForm.logic';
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

// 폼 값(숫자 또는 글자)을 @greenhub/ui NumberInput 값(숫자 또는 빈 칸)으로 옮긴다.
function toNumberValue(value: NumericValue): number | '' {
  if (typeof value === 'number') return value;
  if (value.trim() === '') return '';
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : '';
}

/** 뜻이 있는 묶음 하나 = 카드 하나. */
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
    <WorkCard title={title}>
      {description && <p className={`${HINT} mt-0.5`}>{description}</p>}
      <div className="mt-3.5 flex flex-col gap-4">{children}</div>
    </WorkCard>
  );
}

const SCHEDULE_FIELDS = [
  ['orderOpenAt', '주문 시작'],
  ['orderCloseAt', '주문 마감'],
  ['auctionAt', '경매 시각'],
  ['deliveryStartAt', '배송 시작'],
  ['deliveryEndAt', '배송 종료'],
] as const;

/** 주문 마감 칸 아래: 자정이면 손님이 읽는 요일을 알린다. */
export function CloseHint({ input }: { input: string }) {
  const night = midnightText(parseKstDateTimeInput(input) ?? '');
  return night && <p className={`${HINT} mt-1`}>손님에게는 {night}로 보여요.</p>;
}

/** 경매일이나 배송일이 설·추석 연휴와 겹친다고 알린다. 막지 않는다. */
export function HolidayNotice({
  schedule,
}: {
  schedule: Pick<SaleRoundSchedule, 'auctionAt' | 'deliveryStartAt' | 'deliveryEndAt'>;
}) {
  const text = holidayNotice(schedule);
  return (
    text && (
      <p
        role="status"
        className="m-0 rounded-[14px] bg-(--chip-prep) px-3.5 py-2.5 text-sm font-bold break-keep text-(--chip-prep-on)"
      >
        {text}
      </p>
    )
  );
}

export function ScheduleSection({
  draft,
  busy,
  onChange,
}: {
  draft: FormDraft;
  busy: boolean;
  onChange: (key: (typeof SCHEDULE_FIELDS)[number][0], value: string) => void;
}) {
  const id = useId();
  return (
    <FormSection
      title="일정"
      description="한국 시간 기준입니다. 주문 시작 → 주문 마감 → 경매 → 배송 시작 → 배송 종료 순서로 맞춰 주세요."
    >
      {/* 날짜와 시각이 잘리지 않는 폭(232px)이 나올 때만 두 칸으로 놓는다. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,232px),1fr))] gap-4">
        {SCHEDULE_FIELDS.map(([key, label]) => (
          <Field key={key}>
            <FieldLabel htmlFor={`${id}-${key}`} required>
              {label}
            </FieldLabel>
            <Input
              id={`${id}-${key}`}
              type="datetime-local"
              className={DATE_INPUT}
              value={draft[key]}
              onChange={(event) => onChange(key, event.currentTarget.value)}
              disabled={busy}
              required
            />
            {key === 'orderCloseAt' && <CloseHint input={draft.orderCloseAt} />}
          </Field>
        ))}
      </div>
      <HolidayNotice
        schedule={{
          auctionAt: parseKstDateTimeInput(draft.auctionAt) ?? '',
          deliveryStartAt: parseKstDateTimeInput(draft.deliveryStartAt) ?? '',
          deliveryEndAt: parseKstDateTimeInput(draft.deliveryEndAt) ?? '',
        }}
      />
    </FormSection>
  );
}

// 오르내림 버튼은 마우스용이고 읽기 도구에서 빠져 있다. 입력칸 높이(48px)에 맞춰 늘린다.
const STEPPER =
  '[&_[data-direction]]:h-[23px] [&_[data-direction=down]]:rounded-ee-[13px] [&_[data-direction=up]]:rounded-se-[13px] [&_div:has(>[data-direction])]:h-[46px]';

function NumberField({
  label,
  value,
  min,
  thousandSeparator,
  disabled,
  className = '',
  note,
  onChange,
}: {
  label: string;
  value: NumericValue;
  min: number;
  thousandSeparator?: string;
  disabled: boolean;
  className?: string;
  /** 칸 아래 안내 글자. */
  note?: string | null;
  onChange: (value: NumericValue) => void;
}) {
  const id = useId();
  return (
    <Field className={`${STEPPER} ${className}`}>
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
        className={`${FIELD_INPUT} pe-7 tabular-nums`}
        required
      />
      {note && <p className={`${HINT} mt-1 tabular-nums`}>{note}</p>}
    </Field>
  );
}

/** 상품별 한도 옆에 보이는 한 손님의 한도. 예: "한 분당 5개까지". */
function perCustomerText(item: Pick<ItemDraft, 'saleLimitQuantity'>): string | null {
  const limit = perCustomerLimit(item.saleLimitQuantity);
  return limit === null ? null : `한 분당 ${limit.toLocaleString()}개까지`;
}

/** 배송 지역과 회차 한도. 이 회차가 주문을 받는 조건이다. */
export function ConditionsSection({
  region,
  regionEnabled,
  maxDeliveryAddresses,
  maxItemQuantity,
  busy,
  onRegionChange,
  onLimitChange,
}: {
  region: SaleRoundDeliveryRegion;
  regionEnabled: boolean;
  maxDeliveryAddresses: NumericValue;
  maxItemQuantity: NumericValue;
  busy: boolean;
  onRegionChange: (enabled: boolean) => void;
  onLimitChange: (key: 'maxDeliveryAddresses' | 'maxItemQuantity', value: NumericValue) => void;
}) {
  const labelId = useId();
  return (
    <FormSection
      title="배송 지역·회차 한도"
      description="이 회차에서 주문을 받는 지역입니다. 끄면 이 지역 주문을 받지 않습니다."
    >
      <div className="flex min-h-11 items-center justify-between gap-4">
        <p className="m-0 min-w-0 font-bold break-keep [overflow-wrap:anywhere]">{region.label}</p>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: Base UI Switch가 감싼 label 안에 숨은 checkbox를 그린다(글자를 눌러도 켜고 끈다). 이름은 aria-labelledby로 준다. */}
        <label
          className={`flex min-h-11 shrink-0 items-center gap-3 [-webkit-tap-highlight-color:transparent] ${busy ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <span id={labelId} className="text-sm">
            배송 지역 활성
          </span>
          <Switch
            aria-labelledby={labelId}
            checked={regionEnabled}
            onCheckedChange={(checked) => onRegionChange(checked)}
            disabled={busy}
          />
        </label>
      </div>
      {!regionEnabled && (
        <Alert variant="warning" role="alert">
          <AlertTitle>배송 지역 비활성</AlertTitle>
          <AlertDescription>
            저장하면 이 회차에서 해당 지역 주문을 받을 수 없습니다.
          </AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label="배송지 한도"
          min={1}
          value={maxDeliveryAddresses}
          onChange={(value) => onLimitChange('maxDeliveryAddresses', value)}
          disabled={busy}
        />
        <NumberField
          label="판매 수량 한도"
          min={1}
          value={maxItemQuantity}
          onChange={(value) => onLimitChange('maxItemQuantity', value)}
          disabled={busy}
        />
      </div>
    </FormSection>
  );
}

export type MarketSummaries = Readonly<Record<string, MarketPriceSummary | null>>;

function MarketSource({ show }: { show: boolean }) {
  return show ? <p className={HINT}>경매 시세 {MARKET_PRICE_SOURCE}</p> : null;
}

/** 상세페이지에 빈 칸이 있는 상품을 알리고 채우는 화면으로 잇는다. 고치던 회차는 임시저장으로 남는다. */
function EmptyDetailNotice({ item, count }: { item: ItemDraft; count: number }) {
  if (count === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-[14px] bg-(--chip-prep) px-3.5 text-sm text-(--chip-prep-on)">
      <span className="py-2.5 font-bold tabular-nums">상세페이지 {count}칸이 비었어요</span>
      <Link
        href={`/products/${encodeURIComponent(item.productId)}/detail-page`}
        aria-label={`${item.name} 상세페이지 채우기`}
        className="inline-flex min-h-11 items-center gap-0.5 font-bold text-inherit underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-current"
      >
        채우기
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

export function ProductsSection({
  items,
  availableProducts,
  productPrices,
  busy,
  onAdd,
  onRemove,
  onMove,
  onUpdate,
  marketSummaries = {},
  emptyDetailSlots,
}: {
  items: ItemDraft[];
  availableProducts: readonly Product[];
  /** 상품 ID별 상품 기준가(스토어 상품 목록의 price). 목록에 없는 상품은 기준가를 숨긴다. */
  productPrices?: ReadonlyMap<string, number>;
  busy: boolean;
  /** 상품별 경매 시세(연결한 상품만). 회차 가격 옆에 예상 매입가를 보여 준다. */
  marketSummaries?: MarketSummaries;
  /** 상품별 상세페이지의 빈 칸 수. 막지 않고 알리기만 한다(Q97). */
  emptyDetailSlots?: ReadonlyMap<string, number>;
  onAdd: (product: Product) => void;
  onRemove: (key: string) => void;
  /** 손님에게 보이는 순서를 한 칸 위(-1)나 아래(1)로 옮긴다. */
  onMove: (key: string, step: -1 | 1) => void;
  onUpdate: (
    key: string,
    field: 'roundPrice' | 'saleLimitQuantity' | 'roundNote',
    value: NumericValue,
  ) => void;
}) {
  return (
    <FormSection
      title="회차 상품"
      description="회차 가격과 상품별 한도는 1 이상으로 적어 주세요. 손님에게는 위에 있는 상품부터 보여요."
    >
      {items.length === 0 && (
        <Alert variant="warning" role="alert">
          <AlertTitle>선택한 상품이 없습니다</AlertTitle>
          <AlertDescription>
            아래 상품 목록에서 회차에 포함할 상품을 추가해 주세요.
          </AlertDescription>
        </Alert>
      )}
      {items.map((item, index) => {
        const basePrice = productPrices?.get(item.productId);
        return (
          <div key={item.key} className={INNER_BOX}>
            <div className="flex flex-col gap-3">
              <div className="-mb-1.5 flex items-center gap-1">
                <span className="mr-auto text-sm text-muted-foreground tabular-nums">
                  {index + 1}번째
                </span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="size-11 rounded-[14px]"
                  aria-label={`${item.name} 위로`}
                  onClick={() => onMove(item.key, -1)}
                  disabled={busy || index === 0}
                >
                  <ArrowUp className="size-5" aria-hidden />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="size-11 rounded-[14px]"
                  aria-label={`${item.name} 아래로`}
                  onClick={() => onMove(item.key, 1)}
                  disabled={busy || index === items.length - 1}
                >
                  <ArrowDown className="size-5" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="subtle-destructive"
                  className="h-11 shrink-0 rounded-[14px] px-3"
                  onClick={() => onRemove(item.key)}
                  disabled={busy}
                >
                  <Trash2 className="size-4" data-icon="inline-start" />
                  제거
                </Button>
              </div>
              <div>
                <p className="m-0 text-[17px] leading-[1.4] font-bold break-keep [overflow-wrap:anywhere]">
                  {item.name}
                </p>
                {basePrice !== undefined && (
                  <p className="m-0 text-sm text-muted-foreground tabular-nums">
                    상품 기준가 {basePrice.toLocaleString()}원
                  </p>
                )}
              </div>
              <EmptyDetailNotice item={item} count={emptyDetailSlots?.get(item.productId) ?? 0} />
              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label="회차 가격"
                  min={1}
                  thousandSeparator=","
                  value={item.roundPrice}
                  onChange={(value) => onUpdate(item.key, 'roundPrice', value)}
                  disabled={busy}
                />
                <NumberField
                  label="상품별 한도"
                  min={1}
                  value={item.saleLimitQuantity}
                  note={perCustomerText(item)}
                  onChange={(value) => onUpdate(item.key, 'saleLimitQuantity', value)}
                  disabled={busy}
                />
              </div>
              <RoundPriceMarketHint
                roundPrice={item.roundPrice}
                summary={marketSummaries[item.productId]}
              />
              <RoundNoteField
                value={item.roundNote}
                busy={busy}
                onChange={(value) => onUpdate(item.key, 'roundNote', value)}
              />
            </div>
          </div>
        );
      })}
      <MarketSource show={items.some((item) => marketSummaries[item.productId])} />

      <div>
        <h3 className="m-0 text-base font-bold">추가 가능한 상품</h3>
        {availableProducts.length === 0 && (
          <p className={`${HINT} mt-1`}>
            추가할 수 있는 상품이 없습니다. 상품 관리에서 판매 중인 상품을 먼저 등록해 주세요.
          </p>
        )}
        {availableProducts.map((product) => (
          <div
            key={product.id}
            className="flex items-center justify-between gap-3 border-0 border-solid border-(--color-border) py-2.5 [&+div]:border-t"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="m-0 font-bold break-keep [overflow-wrap:anywhere]">{product.name}</p>
                {!product.isActive && <StatusChip tone="done">비활성</StatusChip>}
              </div>
              <p className="m-0 text-sm text-muted-foreground tabular-nums">
                상품 기준가 {product.price.toLocaleString()}원
              </p>
            </div>
            <Button
              type="button"
              variant="light"
              className="h-11 shrink-0 rounded-[14px] px-3.5"
              onClick={() => onAdd(product)}
              disabled={busy || !product.isActive}
            >
              <PackagePlus className="size-4" data-icon="inline-start" />
              추가
            </Button>
          </div>
        ))}
      </div>
    </FormSection>
  );
}

/**
 * 고칠 수 없는 회차(판매 시작 뒤 등)의 저장된 내용. 잠긴 입력칸 대신 읽는 글자로 보인다.
 * '주문 마감' 이름은 "주문 마감 시각"으로 쓴다: 회차 E2E가 상태 글자 '주문 마감'을 하나만 찾는다.
 */
export function SavedRoundSections({
  draft,
  images,
  region,
  productPrices,
  marketSummaries,
}: {
  draft: FormDraft;
  images: ReadonlyArray<Pick<SaleRoundItem, 'productId' | 'productImageUrlSnapshot'>>;
  region: SaleRoundDeliveryRegion;
  productPrices: ReadonlyMap<string, number>;
  marketSummaries: MarketSummaries;
}) {
  const number = (value: NumericValue) => {
    const parsed = toNumberValue(value);
    return parsed === '' ? '—' : parsed.toLocaleString();
  };
  return (
    <>
      <WorkCard
        title="회차 상품"
        aside={
          <span className="text-sm text-muted-foreground tabular-nums">{draft.items.length}개</span>
        }
      >
        <div className="mt-1.5">
          {draft.items.map((item) => {
            const image = images.find(
              ({ productId }) => productId === item.productId,
            )?.productImageUrlSnapshot;
            const basePrice = productPrices.get(item.productId);
            const perCustomer = perCustomerText(item);
            return (
              <div
                key={item.key}
                className="flex items-start gap-3 border-0 border-solid border-(--color-border) py-3 [&+div]:border-t"
              >
                {image ? (
                  <Image
                    width={56}
                    height={56}
                    src={image}
                    alt=""
                    className="size-14 shrink-0 rounded-[14px] object-cover"
                  />
                ) : (
                  <span
                    aria-hidden
                    className="flex size-14 shrink-0 items-center justify-center rounded-[14px] bg-(--color-surface-muted) text-muted-foreground"
                  >
                    <ImageOff className="size-5" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="m-0 min-w-0 font-bold break-keep [overflow-wrap:anywhere]">
                      {item.name}
                    </p>
                    <p className="m-0 ml-auto font-bold whitespace-nowrap tabular-nums">
                      {number(item.roundPrice)}원
                    </p>
                  </div>
                  <p className="m-0 text-sm break-keep text-muted-foreground tabular-nums">
                    한도 {number(item.saleLimitQuantity)}개{perCustomer && ` · ${perCustomer}`}
                    {basePrice !== undefined && (
                      <>
                        {' · '}
                        <span className="whitespace-nowrap">
                          상품 기준가 {basePrice.toLocaleString()}원
                        </span>
                      </>
                    )}
                  </p>
                  {item.roundNote && (
                    <p className="m-0 mt-1 text-sm break-keep [overflow-wrap:anywhere]">
                      한마디: {item.roundNote}
                    </p>
                  )}
                  <RoundPriceMarketHint
                    roundPrice={item.roundPrice}
                    summary={marketSummaries[item.productId]}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <MarketSource show={draft.items.some((item) => marketSummaries[item.productId])} />
      </WorkCard>
      <WorkCard title="일정·조건">
        <InfoList
          className="mt-2"
          rows={[
            ...SCHEDULE_FIELDS.map(([key, label]) => {
              const at = parseKstDateTimeInput(draft[key]);
              return {
                label: key === 'orderCloseAt' ? '주문 마감 시각' : label,
                value:
                  key === 'orderCloseAt' ? <CloseTime value={at ?? ''} /> : formatDayTime(at ?? ''),
              };
            }),
            {
              label: '배송 지역',
              value: draft.deliveryRegionEnabled ? region.label : `${region.label} (비활성)`,
            },
            { label: '배송지 한도', value: `${number(draft.maxDeliveryAddresses)}곳` },
            { label: '판매 수량 한도', value: `${number(draft.maxItemQuantity)}개` },
          ]}
        />
      </WorkCard>
    </>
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
    <div className="flex items-center justify-between gap-3 border-0 border-solid border-(--color-border) py-2.5 [&+div]:border-t">
      <div className="min-w-0 flex-1">
        <p className="m-0 font-bold break-keep [overflow-wrap:anywhere]">{label}</p>
        <p className="m-0 text-sm break-all text-muted-foreground">
          {url ?? '아직 공유 링크가 없습니다.'}
        </p>
      </div>
      <Button
        type="button"
        variant="light"
        aria-label={`${label} 복사`}
        className="h-11 shrink-0 rounded-[14px] px-3.5"
        onClick={() => url && void onCopy(url, label)}
        disabled={disabled || !url}
      >
        <Copy className="size-4" data-icon="inline-start" />
        복사
      </Button>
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
    <WorkCard title="공유 링크">
      <p className={`${HINT} mt-0.5`}>
        링크를 올릴 곳을 고르고 복사해서 쓰세요. 손님이 어디서 왔는지 주문 상세에 남습니다.
      </p>
      <div className="mt-2.5">
        <ShareChannelTabs value={channel} onChange={setChannel} />
      </div>
      <div className="mt-1.5">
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
    </WorkCard>
  );
}

/** 회차 품목 "이번 회차 한마디"(선택). 비워 두면 손님 상세페이지에 이 구역이 나오지 않는다. */
function RoundNoteField({
  value,
  busy,
  onChange,
}: {
  value: string;
  busy: boolean;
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
        className={FIELD_INPUT}
      />
      <p className="m-0 mt-1 text-right text-xs text-muted-foreground tabular-nums">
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
      className={`m-0 text-sm break-keep ${check.kind === 'below' ? 'text-(--color-danger)' : 'text-muted-foreground'}`}
    >
      경매 시세 · {text}
    </p>
  );
}
