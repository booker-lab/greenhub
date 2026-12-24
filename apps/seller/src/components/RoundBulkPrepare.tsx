'use client';

import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import type { RoundBulkPrepare } from '@/hooks/useRoundBulkPrepare';
import { bulkPrepareMessage, summarizeBulkPrepare } from '@/lib/round-orders';
import { ConfirmModal } from './ConfirmModal';

/** 버튼 글자: 보내는 중이면 진행 건수, 아니면 대상 건수. */
export function bulkPrepareLabel({
  progress,
  targets,
}: Pick<RoundBulkPrepare, 'progress' | 'targets'>) {
  return progress
    ? `준비 시작 중… ${progress.done.toLocaleString()}/${progress.total.toLocaleString()}`
    : `결제 완료 ${targets.length.toLocaleString()}건 모두 준비 시작`;
}

/** 한꺼번에 준비 시작하기 전 확인창. */
export function BulkPrepareConfirm({
  bulk,
  unpacked,
}: {
  bulk: RoundBulkPrepare;
  /** 아직 포장했다고 체크하지 않은 주문 수. */
  unpacked: number;
}) {
  const count = bulk.targets.length.toLocaleString();
  return (
    <ConfirmModal
      opened={bulk.confirming}
      title="모두 준비 시작"
      message={bulkPrepareMessage(bulk.targets.length, unpacked)}
      confirmLabel={`${count}건 준비 시작`}
      confirmColor="brand"
      onConfirm={bulk.start}
      onClose={bulk.closeConfirm}
    />
  );
}

/** 한꺼번에 준비 시작한 결과. 실패한 주문은 이름과 이유를 모두 보인다. */
export function BulkPrepareResult({ bulk }: { bulk: RoundBulkPrepare }) {
  if (!bulk.outcomes) return null;
  const summary = summarizeBulkPrepare(bulk.outcomes);

  if (summary.failed.length === 0) {
    return (
      <Alert role="status">
        <AlertTitle>준비 시작을 마쳤어요</AlertTitle>
        <AlertDescription>
          {summary.succeeded.toLocaleString()}건을 준비 시작했어요. 이제 기사 화면에 보여요.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive" role="alert">
      <AlertTitle>일부 주문은 준비 시작을 못 했어요</AlertTitle>
      <AlertDescription>
        <p className="m-0">
          {summary.succeeded.toLocaleString()}건 성공, {summary.failed.length.toLocaleString()}건
          실패예요. 버튼을 다시 누르면 남은 주문만 다시 보내요.
        </p>
        <ul className="m-0 mt-1 pl-4">
          {summary.failed.map((outcome) => (
            <li key={outcome.id}>
              {outcome.label}: {outcome.error}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
