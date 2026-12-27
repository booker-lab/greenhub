import { saleRoundsErrorMessage, type UseSaleRoundsResult } from '@/hooks/useSaleRounds';

/** 화면이 기다리는 조회 하나의 상태. error는 손님에게 그대로 보일 문구다. */
export interface Load {
  loading: boolean;
  error: string | null;
  /** 다시 읽기. 다시 읽어도 같은 실패(없는 가게)면 비운다. */
  refetch?: () => void;
}

/**
 * 함께 있어야 그릴 수 있는 조회들을 하나로 본다. 하나라도 실패했으면 실패이고, 다시 읽기는 실패한 것만 부른다.
 * 실패를 먼저 보는 까닭: 앞 조회가 실패하면 그 결과를 기다리는 뒤 조회는 끝나지 않는다.
 */
export function combineLoads(...loads: Load[]): Load {
  const failed = loads.filter((load) => !load.loading && load.error);
  if (failed.length > 0) {
    const retries = failed.flatMap(({ refetch }) => refetch ?? []);
    return {
      loading: false,
      error: failed[0].error,
      refetch:
        retries.length > 0
          ? () => {
              for (const retry of retries) retry();
            }
          : undefined,
    };
  }
  return { loading: loads.some(({ loading }) => loading), error: null };
}

/** 회차 조회를 Load로 본다. 앞서 받은 회차가 남아 있으면(다시 읽는 중·이전 결과) 실패로 보지 않는다. */
export function saleRoundsLoad(
  rounds: Pick<UseSaleRoundsResult, 'status' | 'error' | 'refetch'>,
): Load {
  return {
    loading: rounds.status === 'loading',
    error: rounds.status === 'error' ? (rounds.error ?? saleRoundsErrorMessage(null)) : null,
    refetch: rounds.refetch,
  };
}
