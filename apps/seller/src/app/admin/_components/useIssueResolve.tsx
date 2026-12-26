'use client';

import { Textarea } from '@greenhub/ui/components/textarea';
import { useId, useRef, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { describeAdminCommandOutcome, useAdminIssueCommands } from '@/hooks/useAdmin';
import { Field, FieldLabel } from '../../../components/Field';
import {
  MANUAL_RESOLVE_MEMO_MAX_LENGTH,
  normalizeManualResolveMemo,
} from '../../operations/manual-resolve';
import { AdminConfirmDialog } from './AdminConfirmDialog';
import {
  buildIssueResolveRequest,
  describeIssueResolve,
  describeResolveFailure,
  type IssueResolveTarget,
  wasClosedByOther,
} from './issueResolve';

/**
 * 운영 기록 닫기 한 벌(확인창 → 처리 중 잠금 → 결과 안내 → 처리할 일 다시 읽기). 주문 환불(useOrderRefunds)과 같은 규칙이다.
 * 서버가 거절했거나 결과를 모르면 적은 메모를 잃지 않게 창을 열어 둔 채 이유를 보인다(describeResolveFailure).
 * `dialog`는 화면 끝에 한 번 그린다.
 */
export function useIssueResolve({ reload }: { reload: () => Promise<string | null> }) {
  const { resolveIssue } = useAdminIssueCommands(reload);
  const [target, setTarget] = useState<IssueResolveTarget | null>(null);
  const [memo, setMemo] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // ref는 같은 틱의 두 번 클릭을 막고, state는 버튼 표시를 다시 그린다.
  const inFlightRef = useRef(false);
  const memoId = useId();
  const view = target ? describeIssueResolve(target) : null;
  const request = target ? buildIssueResolveRequest(target, memo) : null;

  const open = (next: IssueResolveTarget) => {
    setMemo('');
    setAcknowledged(false);
    setFailure(null);
    setTarget(next);
  };

  const run = async () => {
    if (!target || !request || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setFailure(null);
    try {
      const { outcome, body } = await resolveIssue(request);
      // 확정되지 않은 결과도 다시 읽어, 이미 닫힌 기록이면 목록에서 빠지게 한다(확정이면 명령이 이미 다시 읽었다).
      if (outcome.kind !== 'confirmed') void reload();
      const failed = describeResolveFailure(outcome);
      if (failed) {
        setFailure(failed);
        return;
      }
      setTarget(null);
      if (wasClosedByOther(body, memo)) {
        notify({
          color: 'yellow',
          title: '이미 닫힌 기록입니다',
          message: '다른 사람이나 자동 처리가 먼저 닫아 이번 메모는 남지 않았습니다.',
        });
      }
      if (outcome.kind === 'confirmed' && outcome.reconciled) return;
      const presentation = describeAdminCommandOutcome(outcome, '기록 닫기');
      notify({ color: 'yellow', title: presentation.title, message: presentation.message });
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const needsCheck = view?.checkLabel != null && !acknowledged;
  const dialog = (
    <AdminConfirmDialog
      open={target !== null}
      title={view?.title ?? ''}
      lead={view?.lead}
      facts={view?.facts}
      warning={view?.stop}
      check={
        view?.checkLabel
          ? { label: view.checkLabel, checked: acknowledged, onChange: setAcknowledged }
          : undefined
      }
      closeLabel="취소"
      confirmLabel="해결로 닫기"
      confirmDisabled={request === null || needsCheck}
      disabledHint={
        request === null
          ? '무엇을 확인했는지 적으면 닫을 수 있습니다.'
          : '확인했음을 체크하면 닫을 수 있습니다.'
      }
      loading={submitting}
      initialFocus="field"
      onConfirm={run}
      onClose={() => {
        if (!submitting) setTarget(null);
      }}
    >
      {view && view.checks.length > 0 && (
        <div>
          <p className="m-0 text-sm font-bold">닫기 전에 확인하세요</p>
          <ul className="m-0 mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
            {view.checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        </div>
      )}
      <Field>
        <FieldLabel htmlFor={memoId}>무엇을 확인하고 닫나요? (필수)</FieldLabel>
        <Textarea
          id={memoId}
          value={memo}
          onChange={(event) => setMemo(event.currentTarget.value)}
          placeholder="예: PortOne에서 전액 환불된 것을 확인함"
          maxLength={MANUAL_RESOLVE_MEMO_MAX_LENGTH}
          disabled={submitting}
          autosize
          minRows={2}
          data-autofocus
        />
        <p className="m-0 text-right text-xs text-muted-foreground tabular-nums">
          {normalizeManualResolveMemo(memo).length}/{MANUAL_RESOLVE_MEMO_MAX_LENGTH}
        </p>
      </Field>
      {failure && (
        <p role="alert" className="m-0 text-sm font-bold text-(--color-danger)">
          {failure}
        </p>
      )}
    </AdminConfirmDialog>
  );

  return { openResolve: open, dialog };
}
