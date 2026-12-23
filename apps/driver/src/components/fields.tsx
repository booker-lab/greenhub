'use client';

import { Input } from '@greenhub/ui/components/input';
import { Label } from '@greenhub/ui/components/label';
import { cn } from '@greenhub/ui/lib/utils';
import type * as React from 'react';
import { useId, useState } from 'react';
import { formatNumberFieldDisplay, readNumberFieldInput } from '@/lib/number-field-value';

// 기사 앱 입력 부품(ui-redesign-plan.md §5.3). 입력칸은 높이 50px·모서리 14px·테두리 --input이고,
// 글자는 16px이라 iPhone에서 입력칸을 누를 때 화면이 확대되지 않는다. 고르기 칸은 줄 전체를 44px로 누른다.

const FIELD_HEIGHT = 'h-[50px] min-h-[50px] px-[14px] text-base leading-[48px]';

// 자리표시 글자는 켜진 칸의 안내 글자라 WCAG 대비 예외가 아니다. gray-5(흰 바탕 2.1:1) 대신 packages/ui 입력칸과 같은
// 보조 글자(--muted-foreground)로 칠한다.
// 꺼진 칸·버튼의 gray-5 글자는 꺼진 컨트롤(대비 예외)이라 그대로 둔다.
const inputBase =
  'block w-full min-w-0 cursor-text appearance-none rounded-[14px] border border-solid border-input bg-background text-start text-ui-ink transition-[border-color] duration-100 ease-[ease] outline-none placeholder:text-muted-foreground placeholder:opacity-100 focus:border-brand disabled:cursor-not-allowed disabled:bg-ui-gray-2 disabled:text-ui-gray-5 disabled:opacity-60 [-webkit-tap-highlight-color:transparent]';

const labelClass =
  'inline-flex cursor-default text-sm/[1.55] font-bold break-words text-ui-ink select-auto';

function FieldLabel({
  htmlFor,
  id,
  required,
  children,
}: {
  htmlFor?: string;
  id?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Label htmlFor={htmlFor} id={id} className={cn(labelClass, 'mb-1.5 inline-block')}>
      {children}
      {required && (
        <span aria-hidden="true" className="text-ui-red">
          {' *'}
        </span>
      )}
    </Label>
  );
}

type TextFieldProps = Omit<React.ComponentProps<'input'>, 'size'> & {
  label?: string;
  /** 화면을 바꾸는 다음 커밋까지만 받는 예전 값(쓰지 않는다). */
  size?: 'sm' | 'md';
};

/** 한 줄 입력칸. */
export function TextField({ label, className, id, required, ...props }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const field = (
    <div className="relative">
      <Input
        id={inputId}
        required={required}
        className={cn(inputBase, FIELD_HEIGHT, className)}
        {...props}
      />
    </div>
  );
  if (!label) return field;
  return (
    <div>
      <FieldLabel htmlFor={inputId} required={required}>
        {label}
      </FieldLabel>
      {field}
    </div>
  );
}

/** 비밀번호 입력칸. 눈 모양 버튼으로 글자를 보이거나 숨긴다. */
export function PasswordField({
  className,
  ...props
}: Omit<React.ComponentProps<'input'>, 'size' | 'type'>) {
  const [reveal, setReveal] = useState(false);
  return (
    <div className="relative">
      <div className="relative h-[50px] min-h-[50px] cursor-text overflow-hidden rounded-[14px] border border-solid border-input bg-background ps-[14px] pe-12 text-base leading-[48px] text-ui-ink transition-[border-color] duration-100 ease-[ease] focus-within:border-brand">
        <input
          type={reveal ? 'text' : 'password'}
          className={cn(
            'absolute inset-0 h-full w-full cursor-text border-0 bg-transparent ps-[14px] pe-12 text-inherit leading-[1.55] outline-0 placeholder:text-muted-foreground placeholder:opacity-100',
            className,
          )}
          {...props}
        />
      </div>
      <div className="absolute top-px right-px bottom-px z-[1] flex w-11 items-center justify-center text-ui-gray-6">
        {/* Mantine은 Tab으로 가지 않는 버튼이었지만, 키보드·읽기 도구로도 비밀번호를 볼 수 있게 초점을 받는다. */}
        <button
          type="button"
          aria-label={reveal ? '비밀번호 숨기기' : '비밀번호 보기'}
          aria-pressed={reveal}
          onClick={() => setReveal((value) => !value)}
          className="relative flex size-11 cursor-pointer appearance-none items-center justify-center overflow-hidden rounded-[14px] border border-solid border-transparent bg-transparent p-0 leading-none text-ui-gray-9 hover:bg-ui-gray-1"
        >
          <span className="flex size-[26px] items-center justify-center">
            <PasswordToggleIcon reveal={reveal} />
          </span>
        </button>
      </div>
    </div>
  );
}

function PasswordToggleIcon({ reveal }: { reveal: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      className="size-[22px]"
      aria-hidden="true"
    >
      <path fill="none" d="M0 0h256v256H0z" />
      {reveal ? (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="16"
            d="M48 40l160 176M154.91 157.6a40 40 0 01-53.82-59.2M135.53 88.71a40 40 0 0132.3 35.53"
          />
          <path
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="16"
            d="M208.61 169.1C230.41 149.58 240 128 240 128s-32-72-112-72a126 126 0 00-20.68 1.68M74 68.6C33.23 89.24 16 128 16 128s32 72 112 72a118.05 118.05 0 0054-12.6"
          />
        </>
      ) : (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="16"
            d="M128 56c-80 0-112 72-112 72s32 72 112 72 112-72 112-72-32-72-112-72z"
          />
          <circle
            cx="128"
            cy="128"
            r="40"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="16"
          />
        </>
      )}
    </svg>
  );
}

/** 여러 줄 입력칸. 줄이 늘면 칸도 늘어난다. */
export function TextareaField({
  label,
  required,
  className,
  ...props
}: React.ComponentProps<'textarea'> & { label: string }) {
  const id = useId();
  return (
    <div>
      <FieldLabel htmlFor={id} required={required}>
        {label}
      </FieldLabel>
      <div className="relative">
        <textarea
          id={id}
          required={required}
          rows={1}
          className={cn(
            inputBase,
            'm-0 h-auto min-h-[76px] resize-none overflow-hidden px-[14px] py-3 text-base/[1.55] [field-sizing:content]',
            className,
          )}
          {...props}
        />
      </div>
    </div>
  );
}

/**
 * 숫자 입력칸. 값은 숫자 또는 빈 문자열이다. 칸에는 숫자 뒤에 suffix를 붙여 보이고,
 * 오른쪽 빼기·더하기 버튼(44px)과 키보드 위·아래 화살표로 step만큼 바꾼다.
 */
export function NumberField({
  label,
  value,
  onChange,
  disabled,
  min = 0,
  step = 1,
  suffix = '',
  thousandSeparator = false,
}: {
  label: string;
  value: number | string;
  onChange: (value: number | string) => void;
  disabled?: boolean;
  min?: number;
  step?: number;
  suffix?: string;
  /** 칸에 천 단위 구분(10,000)으로 보인다. 값(onChange)은 그대로 숫자다. */
  thousandSeparator?: boolean;
}) {
  const id = useId();
  const numeric = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9]/g, ''));
  const display = formatNumberFieldDisplay(value, { suffix, thousandSeparator });
  const stepBy = (direction: 1 | -1) => {
    const current = Number.isFinite(numeric) ? numeric : 0;
    onChange(Math.max(min, current + direction * step));
  };
  const control =
    'flex h-12 w-11 cursor-pointer appearance-none items-center justify-center border-0 bg-transparent p-0 text-xl leading-none font-bold text-ui-ink disabled:cursor-not-allowed disabled:text-ui-gray-5 disabled:opacity-60';
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={display}
          onChange={(event) => {
            onChange(readNumberFieldInput(display, event.currentTarget.value, min));
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              stepBy(event.key === 'ArrowUp' ? 1 : -1);
            }
          }}
          className={cn(inputBase, FIELD_HEIGHT, 'pe-[92px]')}
        />
        <div className="absolute top-px right-px z-[1] flex">
          {/* 키보드·읽기 도구는 화살표 키로 바꾸므로 버튼은 손가락용이다. */}
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            disabled={disabled}
            onClick={() => stepBy(-1)}
            className={control}
          >
            −
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            disabled={disabled}
            onClick={() => stepBy(1)}
            className={control}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}

/** 하나만 고르는 세로 목록. */
export function RadioGroupField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const labelId = useId();
  const name = useId();
  return (
    <div>
      <div id={labelId} className={cn(labelClass, 'inline-block')}>
        {label}
      </div>
      <div role="radiogroup" aria-labelledby={labelId}>
        <div className="mt-1 flex flex-col">
          {options.map((option) => (
            <InlineControl
              key={option.value}
              type="radio"
              name={name}
              label={option.label}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** 켜고 끄는 칸. */
export function CheckboxField({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <InlineControl
      type="checkbox"
      label={label}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

function InlineControl({
  type,
  name,
  label,
  checked,
  disabled,
  onChange,
}: {
  type: 'radio' | 'checkbox';
  name?: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const id = useId();
  const isRadio = type === 'radio';
  return (
    <div className="flex min-h-11 items-center [-webkit-tap-highlight-color:transparent]">
      <div className="relative order-1 size-6 shrink-0">
        <input
          id={id}
          type={type}
          name={name}
          checked={checked}
          disabled={disabled}
          onChange={onChange}
          className={cn(
            'peer m-0 size-6 cursor-pointer appearance-none border border-solid border-input bg-background transition-[background-color,border-color] duration-100 ease-[ease] [-webkit-tap-highlight-color:transparent]',
            'checked:border-brand checked:bg-brand disabled:cursor-not-allowed disabled:border-ui-gray-3 disabled:bg-ui-gray-2',
            isRadio
              ? 'relative flex items-center justify-center rounded-[20px]'
              : 'block rounded-[7px] p-0',
          )}
        />
        {isRadio ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 5 5"
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-1/2 size-2.5 text-primary-foreground opacity-0 transition-[opacity,transform] duration-[100ms,200ms] ease-[ease] [transform:scale(0.2)_translateY(10px)] [translate:-50%_-50%] peer-checked:opacity-100 peer-checked:[transform:scale(1)] peer-disabled:text-ui-gray-5"
          >
            <circle cx="2.5" cy="2.5" r="2.5" fill="currentColor" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 10 7"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto w-[60%] text-primary-foreground opacity-0 transition-[transform,opacity] duration-100 ease-[ease] [transform:translateY(5px)_scale(0.5)] peer-checked:opacity-100 peer-checked:[transform:none] peer-disabled:text-ui-gray-5"
          >
            <path
              d="M4 4.586L1.707 2.293A1 1 0 1 0 .293 3.707l3 3a.997.997 0 0 0 1.414 0l5-5A1 1 0 1 0 8.293.293L4 4.586z"
              fill="currentColor"
              fillRule="evenodd"
              clipRule="evenodd"
            />
          </svg>
        )}
      </div>
      <div
        className={cn(
          'order-2 flex flex-1 flex-col text-base/[1.4] [-webkit-tap-highlight-color:transparent]',
          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        )}
      >
        <label
          htmlFor={id}
          className={cn(
            'flex min-h-11 items-center ps-3',
            disabled ? 'cursor-not-allowed text-ui-gray-5' : 'cursor-pointer text-inherit',
          )}
        >
          {label}
        </label>
      </div>
    </div>
  );
}
