'use client';

import { Input } from '@greenhub/ui/components/input';

function Chevron({ up }: { up?: boolean }) {
  return (
    <svg
      viewBox="0 0 15 15"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      style={{ width: 14, height: 14, transform: up ? 'rotate(180deg)' : undefined }}
    >
      <path
        d="M3.13523 6.15803C3.3241 5.95657 3.64052 5.94637 3.84197 6.13523L7.5 9.56464L11.158 6.13523C11.3595 5.94637 11.6759 5.95657 11.8648 6.15803C12.0536 6.35949 12.0434 6.67591 11.842 6.86477L7.84197 10.6148C7.64964 10.7951 7.35036 10.7951 7.15803 10.6148L3.15803 6.86477C2.95657 6.67591 2.94637 6.35949 3.13523 6.15803Z"
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
      />
    </svg>
  );
}

const FEE_STEP = 1000;
const CONTROL =
  'flex h-[17px] w-full flex-[0_0_50%] cursor-pointer appearance-none items-center justify-center border-0 border-s border-solid border-s-input bg-transparent p-0 text-ui-ink hover:bg-ui-gray-0 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-ui-gray-5 disabled:opacity-60';

/**
 * 재배송비 칸(위·아래 버튼 1,000원씩). 손으로 고친 글자를 숫자로 바꾸거나 쉼표를 넣어 다시 쓰지 않는다.
 * 다시 쓰면 커서가 끝으로 튀고 지우기가 먹지 않는다. 단위(원)는 입력값에 넣지 않고 옆에 보인다.
 */
export function FeeInput({
  id,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  id: string;
  value: string | number;
  disabled: boolean;
  /** 입력 안내 글의 id. */
  describedBy?: string;
  onChange: (value: string | number) => void;
}) {
  const current = value === '' ? null : Number(value);
  const step = (direction: 1 | -1) => {
    const next = Math.max(0, (current ?? 0) + direction * FEE_STEP);
    onChange(next);
  };
  return (
    <div className="relative">
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        value={String(value)}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.currentTarget.value.replace(/[^0-9]/g, ''))}
        className="pe-12 leading-[34px]"
      />
      <span
        className={`pointer-events-none absolute end-7 top-px bottom-px flex items-center text-sm ${disabled ? 'text-ui-gray-5' : 'text-ui-ink'}`}
      >
        원
      </span>
      <div
        className="absolute end-px top-px bottom-px z-[1] flex w-6 items-center justify-center rounded-e-lg text-ui-gray-6"
        style={{ pointerEvents: disabled ? 'none' : undefined }}
      >
        <div className="ms-auto flex h-[34px] w-full max-w-[23.8px] flex-col">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => step(1)}
            className={`${CONTROL} rounded-none rounded-se-[15px]`}
          >
            <Chevron up />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            // Mantine은 값이 숫자이고 최소값(0) 이하일 때만 아래 버튼을 끈다(빈 칸이면 켜 둔다).
            disabled={disabled || (current !== null && current <= 0)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => step(-1)}
            className={`${CONTROL} rounded-none rounded-ee-[15px]`}
          >
            <Chevron />
          </button>
        </div>
      </div>
    </div>
  );
}
