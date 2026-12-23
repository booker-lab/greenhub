'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { Textarea } from '@greenhub/ui/components/textarea';
import { useEffect, useState } from 'react';
import { ISSUE_LABELS } from '@/app/orders/[id]/operation-issues';
import { DIALOG, ERROR_TEXT, HINT, SUB_BUTTON } from '@/components/form-parts';
import { Button, LoadingButton } from '../../components/Button';
import {
  isValidManualResolveMemo,
  MANUAL_RESOLVE_MEMO_MAX_LENGTH,
  normalizeManualResolveMemo,
  type StoreOperationIssue,
} from './manual-resolve';

interface ResolveIssueModalProps {
  issue: StoreOperationIssue | null;
  onClose: () => void;
  onConfirm: (issue: StoreOperationIssue, memo: string) => Promise<void>;
}

export function ResolveIssueModal({ issue, onClose, onConfirm }: ResolveIssueModalProps) {
  const [memo, setMemo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (issue) {
      setMemo('');
      setError(null);
    }
  }, [issue]);

  const normalizedLength = normalizeManualResolveMemo(memo).length;
  const valid = isValidManualResolveMemo(memo);

  const handleConfirm = async () => {
    if (!issue || !valid) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(issue, memo);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '기록을 닫지 못했어요.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={issue !== null}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent className={DIALOG}>
        <DialogHeader>
          <DialogTitle className="leading-[1.55] font-bold">해결로 닫기</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {issue && (
              <p className="m-0 text-base font-bold break-keep">{ISSUE_LABELS[issue.type]}</p>
            )}
            <p className={HINT}>
              어떻게 처리했는지 메모로 남겨 주세요. 닫으면 홈 "운영 확인"과 아침 요약에서 빠지고,
              누가 언제 닫았는지 함께 남아요. 같은 문제가 다시 생기면 자동으로 다시 열려요.
            </p>
            <Textarea
              value={memo}
              onChange={(event) => setMemo(event.currentTarget.value)}
              placeholder="예: 고객과 통화해 배송 사진을 다시 확인했어요"
              aria-label="닫는 이유 메모"
              autosize
              minRows={3}
              maxLength={MANUAL_RESOLVE_MEMO_MAX_LENGTH}
              className="rounded-[14px] px-3.5 py-2.5 text-base"
              disabled={submitting}
            />
            <p className="m-0 text-right text-sm text-muted-foreground tabular-nums">
              {normalizedLength}/{MANUAL_RESOLVE_MEMO_MAX_LENGTH}
            </p>
            {error && (
              <p role="alert" className={ERROR_TEXT}>
                {error}
              </p>
            )}
            <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
              <LoadingButton
                measured
                onClick={() => void handleConfirm()}
                loading={submitting}
                disabled={!valid}
                className={`${SUB_BUTTON} flex-1`}
                buttonHeight={48}
              >
                해결로 닫기
              </LoadingButton>
              <Button
                onClick={onClose}
                disabled={submitting}
                variant="outline-gray"
                className={`${SUB_BUTTON} flex-1`}
              >
                취소
              </Button>
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
