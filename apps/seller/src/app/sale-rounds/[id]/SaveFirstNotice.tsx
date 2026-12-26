import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Button } from '../../../components/Button';
import { SUB_BUTTON } from '../../../components/form-parts';

/** 저장하지 않은 입력이 있어 예약·취소를 멈췄다는 안내. 모양과 "버리기"는 임시저장 복원 안내와 같다. */
export function SaveFirstNotice({
  onDiscard,
  disabled = false,
}: {
  onDiscard: () => void;
  disabled?: boolean;
}) {
  return (
    <Alert variant="warning" role="alert">
      <AlertTitle>저장하지 않은 입력이 있어요</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start justify-start gap-2.5">
          <span className="break-keep">회차 저장을 먼저 누른 뒤 다시 진행해 주세요.</span>
          <Button
            type="button"
            variant="light"
            className={SUB_BUTTON}
            onClick={onDiscard}
            disabled={disabled}
          >
            버리기
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
