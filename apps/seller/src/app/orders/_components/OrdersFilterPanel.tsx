'use client';

import type { SaleRound } from '@greenhub/shared';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { DATE_PRESETS, type DateRangePreset } from '../_constants';
import type { StatusFilterOption } from '../orders-filters';
import { RoundFilterSelect } from './RoundFilterSelect';

const CHIP =
  'inline-flex min-h-11 cursor-pointer appearance-none items-center gap-1 rounded-[14px] border-2 border-solid px-3 text-sm whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-sm font-bold text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

function FilterChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`${CHIP} ${
        selected
          ? 'border-primary bg-(--nav-on) font-bold text-(--nav-on-text)'
          : 'border-transparent bg-(--color-surface-muted) text-foreground'
      }`}
    >
      {children}
    </button>
  );
}

const DATE_INPUT =
  'min-h-11 min-w-0 flex-1 rounded-[12px] border border-solid border-(--input) bg-card px-2.5 text-base text-foreground';

/** 필터 버튼으로 여는 조건 상자: 상태·배송일(끝난 주문은 주문일)·회차. */
export function OrdersFilterPanel({
  id,
  statusOptions,
  statusKey,
  onStatusChange,
  date,
  rounds,
  roundId,
  onRoundChange,
}: {
  id: string;
  statusOptions: ReadonlyArray<StatusFilterOption & { count?: number }>;
  statusKey: string;
  onStatusChange: (key: string) => void;
  /** 공동구매는 배송일이 별도 문서라 날짜 조건을 쓰지 않는다(null). */
  date: {
    label: string;
    preset: DateRangePreset;
    from: string;
    to: string;
    invalid: boolean;
    onPreset: (preset: DateRangePreset) => void;
    onFrom: (value: string) => void;
    onTo: (value: string) => void;
  } | null;
  rounds: readonly SaleRound[];
  roundId: string | null;
  onRoundChange: (roundId: string | null) => void;
}) {
  return (
    <section
      id={id}
      aria-label="주문 필터"
      className="flex flex-col gap-4 rounded-card bg-card p-[18px]"
    >
      <FilterGroup label="상태">
        {statusOptions.map((option) => (
          <FilterChip
            key={option.key}
            selected={option.key === statusKey}
            onClick={() => onStatusChange(option.key)}
          >
            {option.label}
            {option.count !== undefined && (
              <span className="tabular-nums">{option.count.toLocaleString()}</span>
            )}
          </FilterChip>
        ))}
      </FilterGroup>

      {date && (
        <FilterGroup label={date.label}>
          {DATE_PRESETS.map((preset) => (
            <FilterChip
              key={preset.key}
              selected={date.preset === preset.key}
              onClick={() => date.onPreset(preset.key)}
            >
              {preset.label}
            </FilterChip>
          ))}
          {date.preset === 'custom' && (
            <div className="flex w-full max-w-[420px] items-center gap-2">
              <input
                type="date"
                aria-label="시작일"
                value={date.from}
                onChange={(e) => date.onFrom(e.target.value)}
                className={DATE_INPUT}
              />
              <span aria-hidden>~</span>
              <input
                type="date"
                aria-label="종료일"
                value={date.to}
                onChange={(e) => date.onTo(e.target.value)}
                className={DATE_INPUT}
              />
            </div>
          )}
          {date.invalid && (
            <p role="alert" className="m-0 w-full text-sm text-(--color-danger)">
              시작일이 종료일보다 늦습니다
            </p>
          )}
        </FilterGroup>
      )}

      {/* 받은 회차가 있거나 주소로 들어온 회차가 있을 때만 보인다. */}
      {(rounds.length > 0 || roundId) && (
        <div className="max-w-[420px]">
          <p className="m-0 mb-1.5 text-sm font-bold text-muted-foreground">회차</p>
          <RoundFilterSelect rounds={rounds} value={roundId} onChange={onRoundChange} />
        </div>
      )}
    </section>
  );
}

/** 켜진 조건. 목록이 왜 줄었는지 늘 보이고, 누르면 그 조건만 끈다. */
export function ActiveFilters({
  filters,
}: {
  filters: ReadonlyArray<{ key: string; label: string; onClear: () => void }>;
}) {
  if (filters.length === 0) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: fieldset은 기본 최소 폭이 있어 줄바꿈을 바꾼다.
    <div role="group" aria-label="켜진 조건" className="flex flex-wrap gap-2">
      {filters.map((filter) => (
        <button
          key={filter.key}
          type="button"
          aria-label={`${filter.label} 조건 끄기`}
          onClick={filter.onClear}
          className={`${CHIP} max-w-full border-transparent bg-(--nav-on) font-bold text-(--nav-on-text)`}
        >
          <span className="min-w-0 truncate">{filter.label}</span>
          <X className="size-4 shrink-0" aria-hidden />
        </button>
      ))}
    </div>
  );
}
