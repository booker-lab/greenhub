'use client';

import { Button, ButtonLabel } from '../../../components/Button';
import { choiceClass } from './FormPrimitives';

const GROUP_DELIVERY_METHODS = [
  { value: 'direct', label: '꽃차 직배송' },
  { value: 'parcel', label: '택배' },
] as const;

// 공동구매는 꺼 둔 기능이라 배치는 그대로 두고 색과 입력칸 모양만 맞춘다(ui-redesign-plan.md §2 Q11).
const LABEL = 'm-0 mb-1 text-sm font-bold';
const INPUT =
  'h-12 w-full appearance-none rounded-[14px] border border-solid border-input bg-background px-3.5 text-base text-foreground';
const GROUP = 'flex flex-row flex-wrap items-center justify-start gap-2.5';

interface GroupConfigForm {
  minQuantity: string;
  targetQuantity: string;
  maxPerPerson: string;
  recruitDeadline: string;
  groupDeliveryDate: string;
  groupDeliveryMethod: 'direct' | 'parcel';
}

interface Props {
  visible: boolean;
  config: GroupConfigForm;
  setGroupConfig: <K extends keyof GroupConfigForm>(key: K, value: GroupConfigForm[K]) => void;
}

export default function GroupConfigSection({ visible, config, setGroupConfig }: Props) {
  return (
    <div
      style={{
        overflow: 'hidden',
        maxHeight: visible ? 700 : 0,
        transition: 'max-height 0.3s ease-in-out',
        marginTop: visible ? 16 : 0,
      }}
    >
      <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 16 }}>
        <div className={`${GROUP} mb-3`}>
          <div style={{ flex: 1 }}>
            <p className={LABEL}>최소 수량</p>
            <input
              type="number"
              placeholder="10"
              min={1}
              value={config.minQuantity}
              onChange={(e) => setGroupConfig('minQuantity', e.target.value)}
              className={INPUT}
            />
          </div>
          <div style={{ flex: 1 }}>
            <p className={LABEL}>목표 수량</p>
            <input
              type="number"
              placeholder="50"
              min={1}
              value={config.targetQuantity}
              onChange={(e) => setGroupConfig('targetQuantity', e.target.value)}
              className={INPUT}
            />
          </div>
        </div>
        <div className="mb-3">
          <p className={LABEL}>1인 최대 구매 수량</p>
          <input
            type="number"
            placeholder="5"
            min={1}
            value={config.maxPerPerson}
            onChange={(e) => setGroupConfig('maxPerPerson', e.target.value)}
            className={INPUT}
          />
        </div>

        <div className="mb-3">
          <p className={LABEL}>모집 마감일시</p>
          <input
            type="datetime-local"
            value={config.recruitDeadline}
            onChange={(e) => setGroupConfig('recruitDeadline', e.target.value)}
            className={INPUT}
          />
        </div>

        <div className="mb-3">
          <p className={LABEL}>배송 예정일</p>
          <input
            type="date"
            value={config.groupDeliveryDate}
            onChange={(e) => setGroupConfig('groupDeliveryDate', e.target.value)}
            className={INPUT}
          />
        </div>

        <div>
          <p className={LABEL}>배송 수단</p>
          <div className={GROUP}>
            {GROUP_DELIVERY_METHODS.map(({ value, label }) => (
              <Button
                key={value}
                type="button"
                onClick={() => setGroupConfig('groupDeliveryMethod', value as 'direct' | 'parcel')}
                aria-pressed={config.groupDeliveryMethod === value}
                className={`h-11 flex-1 rounded-[14px] text-base ${choiceClass(config.groupDeliveryMethod === value)}`}
                variant="outline-gray"
              >
                <ButtonLabel>{label}</ButtonLabel>
              </Button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
