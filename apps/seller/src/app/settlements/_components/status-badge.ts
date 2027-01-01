import type { ChipTone } from '../../../components/StatusChip';
import type { SettlementStatus } from '../_constants';

// 정산 상태 칩(ui-redesign-plan.md §5.1): 받을 돈이 남은 상태는 파랑·노랑, 끝난 상태는 회색.
const TONE: Record<SettlementStatus, ChipTone> = {
  pending: 'paid',
  confirmed: 'prep',
  paid: 'done',
  cancelled: 'done',
};

export function settlementStatusTone(status: SettlementStatus): ChipTone {
  return TONE[status];
}
