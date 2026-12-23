'use client';

import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { PackagePlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useMemo, useState } from 'react';
import { FOOTER_SPACE, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { type CreateSaleRoundInput, useSaleRounds } from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { ButtonLink } from '../../../components/Button';
import { RoundForm } from '../[id]/RoundForm';
import { RoundSalesModeNotice } from '../RoundSalesModeNotice';
import { buildNewRoundTemplate } from './new-round.logic';

const EMPTY_CARROT_LINKS = { representativeUrl: null, productLinks: [] } as const;

export default function NewSaleRoundPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const { products, loading, error, retry } = useStoreProducts(storeId);
  const { createRound, pendingOperation } = useSaleRounds();
  // 양식은 round가 바뀌면 입력을 초기화하므로 템플릿 기준 시각을 화면 진입 시점에 고정한다.
  const [openedAt] = useState(() => new Date());

  const storeProducts = useMemo(
    () => (storeId ? products.filter((product) => product.storeId === storeId) : []),
    [products, storeId],
  );
  const template = useMemo(
    () => (storeId ? buildNewRoundTemplate(storeProducts, storeId, openedAt) : null),
    [storeProducts, storeId, openedAt],
  );

  const onSave = async (input: CreateSaleRoundInput) => {
    const created = await createRound(input);
    router.replace(`/sale-rounds/${created.id}`);
  };

  return (
    <PageShell>
      <PageHeader
        title="새 회차 만들기"
        onBack={() => router.push('/sale-rounds')}
        containerSize="lg"
      />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        {!storeId || loading ? (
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
            <Alert variant="secondary" role="alert">
              <AlertTitle>기본값을 채워 두었습니다</AlertTitle>
              <AlertDescription className="break-keep">
                다음 회차 일정(일요일 밤 12시 주문 마감, 화요일 오전 9시까지 배송), 경기도 이천시,
                배송지 15곳·판매 수량 30개, 판매 중인 상품의 지금 가격을 미리 넣었습니다. 저장하면
                고객에게는 아직 보이지 않는 ‘작성 중’ 회차로 만들어집니다.
              </AlertDescription>
            </Alert>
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
            />
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
