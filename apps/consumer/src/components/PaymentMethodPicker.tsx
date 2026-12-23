import { cn } from '@greenhub/ui/lib/utils';
import { Check } from 'lucide-react';
import { PAYMENT_METHOD_OPTIONS } from '@/lib/payment-method-options';
import type { PortonePaymentMethod } from '@/lib/portone-config';

// 결제 수단 고르기(ui-redesign-plan.md §3): 한 줄에 하나씩 놓고, 고른 줄만 초록 테두리·굵은 글자·체크로 보인다.
// 결제 화면과 주문 상세(이어서 결제·재배송비 결제)가 함께 쓴다. 무엇을 고르는 칸인지는 aria-label·aria-labelledby로 준다.
export default function PaymentMethodPicker({
  name,
  value,
  onChange,
  disabled = false,
  className,
  ...labelling
}: {
  name: string;
  value: PortonePaymentMethod;
  onChange: (method: PortonePaymentMethod) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <div role="radiogroup" {...labelling} className={cn('flex flex-col gap-2', className)}>
      {PAYMENT_METHOD_OPTIONS.map(({ method, label, dot }) => {
        const isSelected = value === method;
        return (
          <label
            key={method}
            className={cn(
              'relative flex min-h-14 items-center gap-2.5 rounded-[4px] border-2 border-solid bg-card px-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary has-focus-visible:outline-solid',
              isSelected ? 'border-primary font-bold' : 'border-border',
              disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
            )}
          >
            <input
              type="radio"
              name={name}
              value={method}
              checked={isSelected}
              disabled={disabled}
              onChange={() => onChange(method)}
              className="pointer-events-none absolute inset-0 m-0 appearance-none opacity-0"
            />
            <span
              aria-hidden
              className="size-3.5 shrink-0 rounded-full"
              style={{ background: dot }}
            />
            <span className="flex-1">{label}</span>
            {isSelected && (
              <Check size={22} strokeWidth={1.9} aria-hidden className="text-primary" />
            )}
          </label>
        );
      })}
    </div>
  );
}
