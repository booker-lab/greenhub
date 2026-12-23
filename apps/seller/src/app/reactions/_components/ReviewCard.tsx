import { type ManagedReview, REVIEW_HIDE_REASON_MAX_LENGTH } from '@greenhub/shared';
import { RadioGroup, RadioItem } from '@greenhub/ui/components/radio';
import { Textarea } from '@greenhub/ui/components/textarea';
import { Button, LoadingButton } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import { ERROR_TEXT, INNER_BOX, SUB_BUTTON } from '../../../components/form-parts';
import { StatusChip } from '../../../components/StatusChip';
import { WorkCard } from '../../../components/WorkCard';
import { HIDE_POLICY_NOTE, HIDE_REASON_OPTIONS, hiddenReasonLabel, hiddenSummary } from '../_lib';

// 후기 한 건. 숨기기(사유 고르기·설명 선택)와 숨김 상태를 보여준다. 상태는 부모(page)가 가진다.
// 숨김 해제는 관리자 콘솔에서만 한다(판매자 화면에는 버튼이 없다).

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    timeZone: 'Asia/Seoul',
  });

export interface ReviewCardProps {
  review: ManagedReview;
  /** 이 후기의 숨김 사유를 고르는 중인지 */
  editing: boolean;
  reasonCode: string | null;
  note: string;
  busy: boolean;
  error: string | null;
  onStartHide: () => void;
  onReasonChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onCancel: () => void;
  onConfirmHide: () => void;
}

const SMALL = 'm-0 text-sm';
const MUTED = 'm-0 text-sm text-muted-foreground';
// 사유 라디오 줄은 누르는 높이를 44px로 잡는다. 동그라미(20px)는 그대로 두고 라벨이 줄 전체를 덮는다.
const RADIO_ROW =
  'items-center [&>div:first-child]:shrink-0 [&>div:last-child]:flex-1 [&_label]:flex [&_label]:min-h-11 [&_label]:items-center';

export function ReviewCard({
  review,
  editing,
  reasonCode,
  note,
  busy,
  error,
  onStartHide,
  onReasonChange,
  onNoteChange,
  onCancel,
  onConfirmHide,
}: ReviewCardProps) {
  const summary = hiddenSummary(review);
  const reasonLabel = hiddenReasonLabel(review);
  // 부모 목록 안에서 후기마다 다른 id(후기 id는 주문·상품 id라 안전한 글자만 쓴다).
  const reasonLabelId = `review-${review.id}-reason-label`;
  const reasonName = `review-${review.id}-reason`;
  const noteId = `review-${review.id}-note`;
  return (
    <WorkCard>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-2">
          {/* 별점은 정보라 초록 대신 검정이다(초록은 누르는 곳에만). 숨긴 후기는 회색이고 칩을 붙인다. */}
          <p className={`m-0 text-lg font-bold ${review.hidden ? 'text-muted-foreground' : ''}`}>
            {'★'.repeat(review.rating)}
          </p>
          {review.hidden && <StatusChip tone="done">숨김</StatusChip>}
        </div>
        <p className={MUTED}>
          {review.authorName} · {day(review.createdAt)}
        </p>
      </div>
      <p
        className={`m-0 mt-1.5 text-base whitespace-pre-wrap ${review.hidden ? 'text-muted-foreground' : ''}`}
      >
        {review.text}
      </p>
      {review.photoUrls && review.photoUrls.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {review.photoUrls.map((url, index) => (
            // biome-ignore lint/performance/noImgElement: 한 시간짜리 서명 URL이라 next/image 최적화 대상이 아니다.
            <img
              key={url}
              src={url}
              alt={`${review.authorName} 후기 사진 ${index + 1}`}
              loading="lazy"
              width={88}
              height={88}
              className="size-22 rounded-[14px] object-cover"
            />
          ))}
        </div>
      )}

      {summary && (
        <div className={`${INNER_BOX} mt-3`}>
          <p className={`${SMALL} font-bold`}>{summary} · 고객 화면과 별점에서 빠졌어요</p>
          {reasonLabel && (
            <p className={MUTED}>
              사유: {reasonLabel}
              {review.hiddenNote ? ` · ${review.hiddenNote}` : ''}
            </p>
          )}
          <p className={MUTED}>다시 보이게 하려면 관리자에게 요청해 주세요.</p>
        </div>
      )}

      {!review.hidden &&
        (editing ? (
          <div className={`${INNER_BOX} mt-3 flex flex-col gap-3`}>
            <p className={MUTED}>{HIDE_POLICY_NOTE}</p>
            <div>
              <div id={reasonLabelId} className="text-sm font-bold">
                숨기는 사유
                <span className="text-ui-red" aria-hidden>
                  {' *'}
                </span>
              </div>
              <RadioGroup
                aria-labelledby={reasonLabelId}
                name={reasonName}
                value={reasonCode}
                onValueChange={onReasonChange}
                required
              >
                <div className="mt-1 flex flex-col">
                  {HIDE_REASON_OPTIONS.map((option) => (
                    <RadioItem
                      key={option.value}
                      value={option.value}
                      label={option.label}
                      className={RADIO_ROW}
                    />
                  ))}
                </div>
              </RadioGroup>
            </div>
            <Field>
              <FieldLabel htmlFor={noteId}>설명(선택)</FieldLabel>
              <Textarea
                id={noteId}
                className="rounded-[14px] px-3.5 py-2.5 text-base"
                placeholder="관리자에게 남길 설명이 있으면 적어 주세요. 고객에게는 보이지 않아요."
                maxLength={REVIEW_HIDE_REASON_MAX_LENGTH}
                autosize
                minRows={2}
                value={note}
                onChange={(event) => onNoteChange(event.currentTarget.value)}
              />
            </Field>
            <div className="flex gap-2.5">
              <Button
                variant="outline-gray"
                className={`${SUB_BUTTON} flex-1`}
                disabled={busy}
                onClick={onCancel}
              >
                취소
              </Button>
              {/* 확정 버튼은 판매자 확인창과 같이 초록 하나다(design-standard, 2026-11-20 결정). */}
              <LoadingButton
                measured
                className={`${SUB_BUTTON} flex-1`}
                buttonHeight={48}
                loading={busy}
                disabled={!reasonCode}
                onClick={onConfirmHide}
              >
                숨기기 확인
              </LoadingButton>
            </div>
          </div>
        ) : (
          <div className="-mb-2 flex flex-row flex-wrap items-center justify-end gap-4">
            <Button
              variant="subtle-destructive"
              className="h-11 min-w-11 rounded-[14px] px-3"
              disabled={busy}
              onClick={onStartHide}
            >
              숨기기
            </Button>
          </div>
        ))}

      {error && (
        <p role="alert" className={`${ERROR_TEXT} mt-1.5`}>
          {error}
        </p>
      )}
    </WorkCard>
  );
}
