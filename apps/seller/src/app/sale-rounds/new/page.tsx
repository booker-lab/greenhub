'use client';

import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { PackagePlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FOOTER_SPACE, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import {
  type CreateSaleRoundInput,
  type SellerSaleRound,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { Button, ButtonLink } from '../../../components/Button';
import { RoundForm } from '../[id]/RoundForm';
import { RoundSalesModeNotice } from '../RoundSalesModeNotice';
import {
  buildNewRoundTemplate,
  buildRepeatRoundTemplate,
  describeShortenedOrderPeriod,
  pickRepeatSource,
} from './new-round.logic';

const EMPTY_CARROT_LINKS = { representativeUrl: null, productLinks: [] } as const;

/**
 * 새 회차의 본보기로 쓸 지난 회차(상품까지). 화면을 연 뒤 한 번만 정한다. 다시 정하면 고치던 입력이 바뀐다.
 * 정하기 전에는 undefined, 쓸 회차가 없으면 null이다.
 */
function useRepeatSource({
  rounds,
  loading,
  error,
  refetch,
  getRound,
}: Pick<
  ReturnType<typeof useSaleRounds>,
  'rounds' | 'loading' | 'error' | 'refetch' | 'getRound'
>) {
  const [source, setSource] = useState<SellerSaleRound | null | undefined>(undefined);
  const [detailFailed, setDetailFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const settled = source !== undefined;
  const latest = useMemo(() => pickRepeatSource(rounds), [rounds]);
  const latestId = latest?.id ?? null;

  useEffect(() => {
    void attempt;
    if (settled || loading || error) return;
    if (latestId === null) {
      setSource(null);
      return;
    }
    let cancelled = false;
    setDetailFailed(false);
    getRound(latestId).then(
      (round) => {
        if (!cancelled) setSource(round);
      },
      () => {
        if (!cancelled) setDetailFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, settled, loading, error, latestId, getRound]);

  return {
    source,
    failed: !settled && !loading && (error !== null || detailFailed),
    retry: useCallback(() => {
      setDetailFailed(false);
      setAttempt((current) => current + 1);
      if (error) void refetch();
    }, [error, refetch]),
    /** 지난 회차 없이 기본값으로 만든다. */
    skip: useCallback(() => setSource(null), []),
  };
}

export default function NewSaleRoundPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const { products, loading, error, retry } = useStoreProducts(storeId);
  const saleRounds = useSaleRounds();
  const { createRound, pendingOperation } = saleRounds;
  const repeat = useRepeatSource(saleRounds);
  const [useDefaults, setUseDefaults] = useState(false);
  // 양식은 round가 바뀌면 입력을 초기화하므로 템플릿 기준 시각을 화면 진입 시점에 고정한다.
  const [openedAt] = useState(() => new Date());

  const storeProducts = useMemo(
    () => (storeId ? products.filter((product) => product.storeId === storeId) : []),
    [products, storeId],
  );
  const { source } = repeat;
  const repeated = useMemo(
    () =>
      storeId && source ? buildRepeatRoundTemplate(source, storeProducts, storeId, openedAt) : null,
    [source, storeProducts, storeId, openedAt],
  );
  const defaults = useMemo(
    () => (storeId ? buildNewRoundTemplate(storeProducts, storeId, openedAt) : null),
    [storeProducts, storeId, openedAt],
  );
  const fromLast = repeated !== null && !useDefaults;
  const template = fromLast ? repeated.round : defaults;
  const shortened =
    fromLast && source
      ? describeShortenedOrderPeriod(source.schedule, repeated.round.schedule.orderOpenAt)
      : null;

  const onSave = async (input: CreateSaleRoundInput) => {
    const created = await createRound(input);
    router.replace(`/sale-rounds/${created.id}`);
  };

  const templateNotice = (discard: () => void) => (
    <Alert variant="secondary" role="status">
      <AlertTitle>
        {fromLast ? `‘${source?.name}’에서 가져왔어요` : '기본값을 채워 두었어요'}
      </AlertTitle>
      <AlertDescription className="break-keep">
        <div className="flex flex-col items-start justify-start gap-2.5">
          <span>
            {fromLast
              ? '요일과 시각, 상품, 가격, 수량, 주문 한도를 다음 주기로 옮겼어요. ‘이번 회차 한마디’는 비워 두었어요.'
              : '다음 회차 일정(일요일 밤 12시 주문 마감, 화요일 오전 11시까지 배송), 경기도 이천시, 배송지 15곳·판매 수량 30개, 판매 중인 상품의 지금 가격이에요.'}{' '}
            저장해도 고객에게는 아직 보이지 않아요.
          </span>
          {shortened && <strong className="font-bold">{shortened}</strong>}
          {fromLast && repeated.removedNames.length > 0 && (
            <strong className="font-bold">
              지금 팔지 않는 상품은 뺐어요: {repeated.removedNames.join(', ')}
            </strong>
          )}
          {repeated && (
            <Button
              type="button"
              variant="light"
              className={SUB_BUTTON}
              onClick={() => {
                discard();
                setUseDefaults(fromLast);
              }}
              disabled={pendingOperation === 'create'}
            >
              {fromLast ? '기본값으로 되돌리기' : '지난 회차 값으로 채우기'}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );

  return (
    <PageShell>
      <PageHeader
        title="새 회차 만들기"
        onBack={() => router.push('/sale-rounds')}
        containerSize="lg"
      />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        {repeat.failed ? (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">지난 회차를 불러오지 못했어요</strong>
                다시 불러오거나, 지난 회차 없이 기본값으로 만들 수 있어요.
                <Button
                  type="button"
                  variant="light"
                  className={`${SUB_BUTTON} mt-2.5`}
                  onClick={repeat.skip}
                >
                  기본값으로 만들기
                </Button>
              </>
            }
            onRetry={repeat.retry}
          />
        ) : !storeId || loading || source === undefined ? (
          <LoadingState />
        ) : error ? (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">가게 상품을 불러오지 못했습니다</strong>
                {error}
              </>
            }
            onRetry={retry}
          />
        ) : template ? (
          <div className={`flex flex-col gap-3 ${FOOTER_SPACE}`}>
            <RoundSalesModeNotice />
            {storeProducts.length === 0 && (
              <Alert variant="warning" role="alert">
                <AlertTitle>현재 가게 상품이 없습니다</AlertTitle>
                <AlertDescription>
                  <div className="flex flex-col items-start justify-start gap-2.5">
                    <span>회차에 넣을 상품을 먼저 등록해 주세요.</span>
                    <ButtonLink
                      render={<Link href="/products/new" />}
                      variant="light"
                      className={SUB_BUTTON}
                    >
                      <PackagePlus className="size-4" data-icon="inline-start" />
                      상품 등록하기
                    </ButtonLink>
                  </div>
                </AlertDescription>
              </Alert>
            )}
            <RoundForm
              round={template}
              products={storeProducts}
              carrotLinks={EMPTY_CARROT_LINKS}
              onSave={onSave}
              disabled={pendingOperation === 'create'}
              isNew
              templateNotice={templateNotice}
            />
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
