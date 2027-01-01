'use client';

import {
  defaultNoticeOrigin,
  LIGHT_LABELS,
  LIGHT_LEVELS,
  type OptionStock,
  PLACEMENT_LABELS,
  PLACEMENTS,
  PRODUCT_NOTICE_FIELDS,
  PRODUCT_OPTION_CHOICE_MAX,
  PRODUCT_OPTION_GROUP_MAX,
  type ProductNotice,
  TAG_TEXT_MAIN_MAX_LENGTH,
  TAG_TEXT_SUB_MAX_LENGTH,
} from '@greenhub/shared';
import { Checkbox } from '@greenhub/ui/components/checkbox';
import { Chip } from '@greenhub/ui/components/chip';
import { Input } from '@greenhub/ui/components/input';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { useId } from 'react';
import { isFeatureOn } from '@/lib/features';
import { Button, ButtonLabel } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import {
  CHECK_ROW,
  ERROR_TEXT,
  FIELD_INPUT,
  HINT,
  INNER_BOX,
  SUB_BUTTON,
} from '../../../components/form-parts';
import { FieldCard } from './FormPrimitives';
import {
  nextOptionId,
  type OptionGroupForm,
  optionStockSelectData,
  type ProductExtrasForm,
} from './productExtras';

// 상품 등록·수정 마지막 단계의 추가 정보. 기능 토글이 꺼진 칸은 그리지 않는다.
// 상품정보제공고시 칸은 법정 표시라 토글과 상관없이 항상 그린다.
const UNIT = 'text-sm text-muted-foreground';
/** 고르는 칩. 누르는 높이는 44px이고, 색은 이 화면의 다른 고르기 버튼(FormPrimitives choiceClass)과 같다. */
const CHIP =
  '[&>label]:h-11 [&>label]:rounded-[14px] [&>label]:border-input [&>label]:bg-transparent [&>label]:px-4 [&>label]:text-foreground [&>label[data-checked]]:border-transparent [&>label[data-checked]]:bg-(--tab-on) [&>label[data-checked]]:font-bold [&>label[data-checked]]:text-(--tab-on-text) [&>label[data-checked]_svg]:text-(--tab-on-text)';
const CHIP_COLOR = 'var(--tab-on)';

/** 라벨 → 입력칸. */
function LabeledInput({ label, ...props }: { label: string } & React.ComponentProps<typeof Input>) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} className={FIELD_INPUT} {...props} />
    </Field>
  );
}

function numberInput(
  value: string,
  onChange: (value: string) => void,
  label: string,
  unit: string,
) {
  return (
    <LabeledInput
      label={label}
      inputMode="numeric"
      rightSection={<span className={UNIT}>{unit}</span>}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value.replace(/[^0-9]/g, ''))}
    />
  );
}

/** 고시 칸을 비웠을 때의 안내 */
function noticePlaceholder(key: keyof ProductNotice, category: string): string | undefined {
  if (key === 'itemName') return '비우면 상품 이름을 보여줘요';
  if (key !== 'origin') return undefined;
  const origin = defaultNoticeOrigin(category);
  return origin ? `비우면 "${origin}"로 보여줘요` : '원산지를 적어 주세요';
}

export function ProductExtrasSection({
  extras,
  category,
  onChange,
  optionStocks = [],
  optionStocksError = null,
  showSize = true,
}: {
  extras: ProductExtrasForm;
  /** 상품 분류. 원산지 칸의 안내를 정한다. */
  category: string;
  onChange: (next: ProductExtrasForm) => void;
  /** 선택지에 연결할 매장 옵션 재고(직접 출력한 화분 등) */
  optionStocks?: readonly OptionStock[];
  optionStocksError?: string | null;
  /** 크기는 상세페이지 화면이 고친다. 수정 화면은 파일로 채웠을 때만 보인다. */
  showSize?: boolean;
}) {
  const on = {
    size: isFeatureOn('size-info'),
    options: isFeatureOn('option-sheet'),
    guarantee: isFeatureOn('quality-guarantee'),
    search: isFeatureOn('plant-search'),
  };

  const patch = (next: Partial<ProductExtrasForm>) => onChange({ ...extras, ...next });
  const setGroups = (options: OptionGroupForm[]) => patch({ options });
  const allChoiceIds = extras.options.flatMap((group) => group.choices.map((choice) => choice.id));

  return (
    <div className="flex flex-col gap-3">
      {on.size && showSize && (
        <FieldCard label="크기">
          <div className="grid grid-cols-2 gap-2.5">
            {numberInput(extras.heightCm, (heightCm) => patch({ heightCm }), '높이', 'cm')}
            {numberInput(extras.widthCm, (widthCm) => patch({ widthCm }), '폭', 'cm')}
            {numberInput(
              extras.potDiameterCm,
              (potDiameterCm) => patch({ potDiameterCm }),
              '화분 지름',
              'cm',
            )}
            {numberInput(
              extras.bloomCount,
              (bloomCount) => patch({ bloomCount }),
              '송이 수',
              '송이',
            )}
          </div>
        </FieldCard>
      )}

      {on.size && (
        <FieldCard label="두는 곳·빛 (상품 상세에만 보여요)">
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-row flex-wrap items-center justify-start gap-1.5">
              {PLACEMENTS.map((placement) => (
                <Chip
                  key={placement}
                  value={placement}
                  className={CHIP}
                  color={CHIP_COLOR}
                  checked={extras.placements.includes(placement)}
                  onCheckedChange={(checked) => {
                    const next = checked
                      ? [...extras.placements, placement]
                      : extras.placements.filter((p) => p !== placement);
                    patch({ placements: PLACEMENTS.filter((p) => next.includes(p)) });
                  }}
                >
                  {PLACEMENT_LABELS[placement]}
                </Chip>
              ))}
            </div>
            <div className="flex flex-row flex-wrap items-center justify-start gap-1.5">
              {LIGHT_LEVELS.map((level) => (
                <Chip
                  key={level}
                  type="radio"
                  name="product-extras-light"
                  value={level}
                  className={CHIP}
                  color={CHIP_COLOR}
                  checked={extras.light === level}
                  onCheckedChange={(checked) => checked && patch({ light: level })}
                >
                  {LIGHT_LABELS[level]}
                </Chip>
              ))}
            </div>
          </div>
        </FieldCard>
      )}

      {on.options && (
        <FieldCard
          label={`옵션 (묶음 ${PRODUCT_OPTION_GROUP_MAX}개, 선택지 ${PRODUCT_OPTION_CHOICE_MAX}개까지)`}
        >
          <div className="flex flex-col gap-3">
            {extras.options.map((group, groupIndex) => (
              <div key={group.id} className={`${INNER_BOX} flex flex-col gap-3`}>
                <div className="flex flex-row flex-nowrap items-center justify-start gap-2.5">
                  <Input
                    aria-label="옵션 묶음 이름"
                    placeholder="예: 화분"
                    maxLength={20}
                    value={group.name}
                    onChange={(event) => {
                      const next = [...extras.options];
                      next[groupIndex] = { ...group, name: event.currentTarget.value };
                      setGroups(next);
                    }}
                    rootClassName="flex-1"
                    className={`${FIELD_INPUT} flex-1`}
                  />
                  <Button
                    variant="subtle-destructive"
                    className="h-11 shrink-0 rounded-[14px] px-3"
                    onClick={() =>
                      setGroups(extras.options.filter((_, index) => index !== groupIndex))
                    }
                  >
                    <ButtonLabel>묶음 삭제</ButtonLabel>
                  </Button>
                </div>
                {group.choices.map((choice, choiceIndex) => (
                  <div key={choice.id} className="flex flex-col gap-1">
                    <div className="flex flex-row flex-nowrap items-center justify-start gap-2.5">
                      <Input
                        aria-label="선택지 이름"
                        placeholder="예: 도자기 화분"
                        maxLength={30}
                        value={choice.label}
                        onChange={(event) => {
                          const choices = [...group.choices];
                          choices[choiceIndex] = { ...choice, label: event.currentTarget.value };
                          const next = [...extras.options];
                          next[groupIndex] = { ...group, choices };
                          setGroups(next);
                        }}
                        className={`${FIELD_INPUT} flex-1`}
                      />
                      <Input
                        aria-label="추가 금액"
                        placeholder="+0"
                        inputMode="numeric"
                        rightSection={<span className={UNIT}>원</span>}
                        rootClassName="w-[110px] shrink-0"
                        className={`${FIELD_INPUT} pe-9 tabular-nums`}
                        value={choice.priceDelta}
                        onChange={(event) => {
                          const choices = [...group.choices];
                          choices[choiceIndex] = {
                            ...choice,
                            priceDelta: event.currentTarget.value.replace(/[^0-9]/g, ''),
                          };
                          const next = [...extras.options];
                          next[groupIndex] = { ...group, choices };
                          setGroups(next);
                        }}
                      />
                    </div>
                    {/* 직접 출력한 화분처럼 개수가 정해진 선택지: 주문마다 재고가 줄고 모자라면 주문을 받지 않는다 */}
                    <NativeSelect
                      label="재고 연결"
                      size="md"
                      className={FIELD_INPUT}
                      data={optionStockSelectData(optionStocks, choice.stockId)}
                      value={choice.stockId}
                      onChange={(event) => {
                        const choices = [...group.choices];
                        choices[choiceIndex] = { ...choice, stockId: event.currentTarget.value };
                        const next = [...extras.options];
                        next[groupIndex] = { ...group, choices };
                        setGroups(next);
                      }}
                    />
                    {/* 문구 택: 고르면 고객이 결제할 때 화분마다 새길 글을 적는다 */}
                    <Checkbox
                      className={CHECK_ROW}
                      color="var(--brand)"
                      label="화분마다 택 문구 받기"
                      checked={choice.asksTagText}
                      onCheckedChange={(asksTagText) => {
                        const choices = [...group.choices];
                        choices[choiceIndex] = { ...choice, asksTagText };
                        const next = [...extras.options];
                        next[groupIndex] = { ...group, choices };
                        setGroups(next);
                      }}
                    />
                    {choice.asksTagText && (
                      <p className={HINT}>
                        {`고객이 결제할 때 화분마다 큰 줄 ${TAG_TEXT_MAIN_MAX_LENGTH}자, 작은 줄 ${TAG_TEXT_SUB_MAX_LENGTH}자를 적어요.`}
                      </p>
                    )}
                  </div>
                ))}
                {group.choices.length < PRODUCT_OPTION_CHOICE_MAX && (
                  <Button
                    variant="light"
                    className="h-11 self-start rounded-[14px] px-3.5"
                    onClick={() => {
                      const next = [...extras.options];
                      next[groupIndex] = {
                        ...group,
                        choices: [
                          ...group.choices,
                          {
                            id: nextOptionId('c', allChoiceIds),
                            label: '',
                            priceDelta: '',
                            stockId: '',
                            asksTagText: false,
                          },
                        ],
                      };
                      setGroups(next);
                    }}
                  >
                    <ButtonLabel>+ 선택지</ButtonLabel>
                  </Button>
                )}
              </div>
            ))}
            {optionStocksError && (
              <p role="alert" className={ERROR_TEXT}>
                {optionStocksError}
              </p>
            )}
            {extras.options.length < PRODUCT_OPTION_GROUP_MAX && (
              <Button
                variant="outline"
                className={SUB_BUTTON}
                onClick={() =>
                  setGroups([
                    ...extras.options,
                    {
                      id: nextOptionId(
                        'g',
                        extras.options.map((group) => group.id),
                      ),
                      name: '',
                      choices: [
                        {
                          id: nextOptionId('c', allChoiceIds),
                          label: '',
                          priceDelta: '',
                          stockId: '',
                          asksTagText: false,
                        },
                      ],
                    },
                  ])
                }
              >
                <ButtonLabel>+ 옵션 묶음 추가</ButtonLabel>
              </Button>
            )}
          </div>
        </FieldCard>
      )}

      {on.guarantee && (
        <FieldCard label="품질 보장">
          <Checkbox
            className={CHECK_ROW}
            color="var(--brand)"
            label="가게의 품질 보장 대상 상품이에요"
            checked={extras.guaranteed}
            onCheckedChange={(guaranteed) => patch({ guaranteed })}
          />
        </FieldCard>
      )}

      {on.search && (
        <FieldCard label="검색용 다른 이름 (쉼표로 구분)">
          <Input
            placeholder="예: 호접란, Phalaenopsis"
            value={extras.aliases}
            onChange={(event) => patch({ aliases: event.currentTarget.value })}
            className={FIELD_INPUT}
          />
        </FieldCard>
      )}

      <FieldCard label="상품 정보 고시 (고객 상품 화면에 항상 보여요)">
        <div className="flex flex-col gap-4">
          {PRODUCT_NOTICE_FIELDS.map((field) => (
            <LabeledInput
              key={field.key}
              label={field.label}
              placeholder={noticePlaceholder(field.key, category)}
              maxLength={field.maxLength}
              value={extras.notice[field.key]}
              onChange={(event) =>
                patch({ notice: { ...extras.notice, [field.key]: event.currentTarget.value } })
              }
            />
          ))}
        </div>
      </FieldCard>
    </div>
  );
}
