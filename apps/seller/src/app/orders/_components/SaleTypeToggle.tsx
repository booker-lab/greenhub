'use client';

import type { SaleType } from '@greenhub/shared';

interface Props {
  value: SaleType;
  onChange: (next: SaleType) => void;
}

const OPTIONS: { key: SaleType; label: string }[] = [
  { key: 'normal', label: '일반 주문' },
  { key: 'group', label: '공동구매' },
];

export function SaleTypeToggle({ value, onChange }: Props) {
  return (
    <div className="flex">
      {OPTIONS.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            type="button"
            key={opt.key}
            data-testid={`sale-type-toggle-${opt.key}`}
            onClick={() => onChange(opt.key)}
            className={`min-h-11 flex-1 cursor-pointer appearance-none border-0 border-b-[3px] border-solid bg-transparent px-4 text-center text-sm outline-none focus-visible:outline-2 focus-visible:outline-primary ${
              active
                ? 'border-(--color-text) font-bold text-foreground'
                : 'border-transparent font-normal text-muted-foreground'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
