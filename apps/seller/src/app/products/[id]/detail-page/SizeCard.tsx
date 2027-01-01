'use client';

import type { StemType } from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { useId } from 'react';
import { FIELD_INPUT, HINT } from '@/components/form-parts';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { Field, FieldLabel } from '../../../../components/Field';
import { DETAIL_SIZE_FIELDS, type DetailPageForm } from '../../_components/detailPageForm';
import { STEM_OPTIONS } from '../../_components/TouchSelector';

const STEM_DATA = STEM_OPTIONS.map(({ value, label, desc }) => ({
  value,
  label: `${label} (${desc})`,
}));

export function SizeCard({
  size,
  stemType,
  filled,
  onSizeChange,
  onStemTypeChange,
}: Pick<DetailPageForm, 'size' | 'stemType'> & {
  filled: boolean;
  onSizeChange: (size: DetailPageForm['size']) => void;
  onStemTypeChange: (stemType: StemType) => void;
}) {
  const id = useId();
  return (
    <WorkCard
      title="크기"
      aside={<StatusChip tone={filled ? 'go' : 'prep'}>{filled ? '채움' : '남음'}</StatusChip>}
    >
      <p className={`${HINT} mt-0.5`}>
        키와 화분 지름을 대략 적으면 500ml 물병과 나란히 그림이 그려져요.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {DETAIL_SIZE_FIELDS.map(({ key, label, unit }) => (
          <Field key={key}>
            <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
            <Input
              id={`${id}-${key}`}
              inputMode="numeric"
              autoComplete="off"
              rightSection={<span className="text-sm text-muted-foreground">{unit}</span>}
              value={size[key]}
              onChange={(event) =>
                onSizeChange({ ...size, [key]: event.currentTarget.value.replace(/[^0-9]/g, '') })
              }
              className={`${FIELD_INPUT} tabular-nums`}
            />
          </Field>
        ))}
        <Field>
          <FieldLabel htmlFor={`${id}-stem`}>꽃대</FieldLabel>
          <NativeSelect
            id={`${id}-stem`}
            data={stemType ? STEM_DATA : [{ value: '', label: '고르지 않음' }, ...STEM_DATA]}
            value={stemType}
            onChange={(event) => {
              if (event.currentTarget.value)
                onStemTypeChange(event.currentTarget.value as StemType);
            }}
            size="md"
            className={FIELD_INPUT}
          />
        </Field>
      </div>
    </WorkCard>
  );
}
