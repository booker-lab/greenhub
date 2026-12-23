'use client';

import type { SaleRound } from '@greenhub/shared';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { useMemo } from 'react';
import {
  ALL_ROUNDS_VALUE,
  buildRoundFilterOptions,
  readRoundFilterSelection,
} from './round-filter-options';

interface Props {
  rounds: readonly SaleRound[];
  value: string | null;
  onChange: (roundId: string | null) => void;
}

export function RoundFilterSelect({ rounds, value, onChange }: Props) {
  const options = useMemo(() => buildRoundFilterOptions(rounds, value), [rounds, value]);
  return (
    <NativeSelect
      aria-label="회차 선택"
      data={options}
      value={value ?? ALL_ROUNDS_VALUE}
      onChange={(event) => onChange(readRoundFilterSelection(event.currentTarget.value))}
      className="h-11"
    />
  );
}
