import type { ReactNode } from 'react';
import { Button } from '@/components/Button';
import type { Load } from '@/lib/load-state';

// 불러오는 중·실패·없음을 나눠 그리는 공용 부품. 조회에 실패했거나 아직 기다리는 동안 "없어요"라고 말하지 않게 한다.

const MESSAGE = 'm-0 text-center';
const SECONDARY = { color: 'var(--color-text-secondary)' } as const;

/** 화면이 저절로 다시 부르는 동안(hooks/useAutoRetry) 실패 문구 아래에 붙이는 말. */
export const AUTO_RETRY_NOTE = '그대로 두셔도 저절로 다시 불러와요.';

/** 실패 문구와 다시 시도 버튼. 이미 role="alert"인 틀 안에서 쓴다. */
export function LoadFailureBody({
  message,
  onRetry,
  autoRetry = false,
}: {
  message: string;
  onRetry?: () => void;
  /** 화면이 저절로 다시 부르는 중인지. */
  autoRetry?: boolean;
}) {
  return (
    <>
      <p className={MESSAGE} style={SECONDARY}>
        {message}
        {autoRetry && (
          <>
            <br />
            {AUTO_RETRY_NOTE}
          </>
        )}
      </p>
      {onRetry && (
        <Button type="button" variant="light" onClick={onRetry}>
          다시 시도
        </Button>
      )}
    </>
  );
}

export function LoadFailure({
  message,
  onRetry,
  autoRetry,
  className = 'py-12',
}: {
  message: string;
  onRetry?: () => void;
  autoRetry?: boolean;
  className?: string;
}) {
  return (
    <div role="alert" className={`flex flex-col items-center justify-start gap-3 ${className}`}>
      <LoadFailureBody message={message} onRetry={onRetry} autoRetry={autoRetry} />
    </div>
  );
}

export default function LoadState({
  load,
  loading,
  isEmpty = false,
  empty = null,
  className,
  children,
}: {
  load: Load;
  /** 불러오는 동안의 자리. 없으면 글자 한 줄이다. */
  loading?: ReactNode;
  /** 조회에 성공했지만 보여 줄 것이 없는지. */
  isEmpty?: boolean;
  empty?: ReactNode;
  /** 글자 한 줄·실패 안내의 위아래 여백. */
  className?: string;
  children?: ReactNode;
}) {
  if (load.error && !load.loading) {
    return <LoadFailure message={load.error} onRetry={load.refetch} className={className} />;
  }
  if (load.loading) {
    return (
      loading ?? (
        <p role="status" className={`${MESSAGE} ${className ?? 'py-12'}`} style={SECONDARY}>
          불러오는 중...
        </p>
      )
    );
  }
  return isEmpty ? empty : children;
}
